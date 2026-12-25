import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

interface CheckInInput {
  eventId: string;
  attendeeUid: string;
  callerUid: string;
  method: 'geo' | 'host';
  position?: { lat: number; lng: number };
  nowMs?: number;
}
interface FlyModule {
  checkIn: (db: unknown, input: CheckInInput) => Promise<{ status: string; checkIns: number; trustLevel: number }>;
  completeEvent: (db: unknown, input: { eventId: string; callerUid: string | null; nowMs?: number }) =>
    Promise<{ status: string; hostCounted: boolean }>;
  completeFinishedEvents: (db: unknown, nowMs?: number) => Promise<{ completed: number; failed: number }>;
  distanceMeters: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number;
}

const fly = functionsModule<FlyModule>('reputation/fly.js');
const { Timestamp } = functionsModule<{ Timestamp: { fromMillis: (ms: number) => unknown } }>(
  'node_modules/firebase-admin/lib/firestore/index.js',
);

const SPOT = { lat: 41.7151, lng: 44.8271 };
const START = Date.UTC(2026, 11, 6, 10, 0); // a fixed "event time"; nowMs is injected
const HOUR = 3_600_000;

const profile = (uid: string, extra: Record<string, unknown> = {}) => ({
  id: uid, name: uid, role: 'pilot', isAdmin: false, reputation: 0, ...extra,
});

const makeEvent = (id: string, extra: Record<string, unknown> = {}) =>
  adminDb.doc(`events/${id}`).set({
    hostUid: 'host', title: id, spotId: 'spot1', startsAt: Timestamp.fromMillis(START),
    endsAt: Timestamp.fromMillis(START + 2 * HOUR), level: 'all', status: 'scheduled', ...extra,
  });

const geo = (eventId: string, uid: string, extra: Partial<CheckInInput> = {}) =>
  fly.checkIn(adminDb, {
    eventId, attendeeUid: uid, callerUid: uid, method: 'geo', position: SPOT, nowMs: START, ...extra,
  });

const reasonOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return (error as { details?: { reason?: string } }).details?.reason ?? String(error);
  }
};

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/host').set(profile('host', { trustLevel: 1 })),
    adminDb.doc('users/pilot').set(profile('pilot')),
    adminDb.doc('spots/spot1').set({ name: 'Bando', ...SPOT, authorId: 'host' }),
    makeEvent('e1'),
  ]);
});

describe('geo check-in', () => {
  it('counts a pilot at the spot, at the start time', async () => {
    expect((await geo('e1', 'pilot')).status).toBe('counted');
    expect((await userStats('pilot')).fly.checkIns).toBe(1);
    const rsvp = (await adminDb.doc('events/e1/rsvps/pilot').get()).data();
    expect(rsvp).toMatchObject({ checkedIn: true, checkInMethod: 'geo', counted: true });
  });

  it('accepts the edges of the window and the radius', async () => {
    expect((await geo('e1', 'pilot', { nowMs: START + 4 * HOUR })).status).toBe('counted');
    await makeEvent('e2');
    // ~450 m north of the spot
    expect((await geo('e2', 'pilot', { position: { lat: SPOT.lat + 0.00405, lng: SPOT.lng } })).status).toBe('counted');
  });

  it.each([
    ['2 h 1 min after the end', { nowMs: START + 4 * HOUR + 60_000 }, 'outside-window'],
    ['2 h 1 min before the start', { nowMs: START - 2 * HOUR - 60_000 }, 'outside-window'],
    ['~600 m from the spot', { position: { lat: SPOT.lat + 0.0054, lng: SPOT.lng } }, 'too-far'],
    ['with no position', { position: undefined }, 'bad-position'],
    ['for somebody else', { callerUid: 'host' }, 'not-attendee'],
  ])('refuses a check-in %s', async (_label, extra, reason) => {
    expect(await reasonOf(geo('e1', 'pilot', extra as Partial<CheckInInput>))).toBe(reason);
    expect((await userStats('pilot')).fly?.checkIns ?? 0).toBe(0);
  });

  it('refuses the host checking in to their own event', async () => {
    expect(await reasonOf(geo('e1', 'host'))).toBe('own-event');
  });

  it('refuses a cancelled event', async () => {
    await adminDb.doc('events/e1').update({ status: 'cancelled' });
    expect(await reasonOf(geo('e1', 'pilot'))).toBe('event-cancelled');
  });
});

describe('organiser confirmation', () => {
  const confirm = (eventId: string, attendee: string, caller = 'host', nowMs = START + HOUR) =>
    fly.checkIn(adminDb, { eventId, attendeeUid: attendee, callerUid: caller, method: 'host', nowMs });

  it('counts a pilot the host confirms, wherever they are', async () => {
    expect((await confirm('e1', 'pilot')).status).toBe('counted');
    const rsvp = (await adminDb.doc('events/e1/rsvps/pilot').get()).data();
    expect(rsvp).toMatchObject({ checkInMethod: 'host', confirmedBy: 'host' });
  });

  it('refuses anyone but the host', async () => {
    expect(await reasonOf(confirm('e1', 'pilot', 'pilot'))).toBe('not-host');
  });

  it('refuses confirming days before the flight', async () => {
    expect(await reasonOf(confirm('e1', 'pilot', 'host', START - 3 * HOUR))).toBe('too-early');
  });
});

describe('idempotency', () => {
  it('a check-in sent twice counts once', async () => {
    await geo('e1', 'pilot');
    expect((await geo('e1', 'pilot')).status).toBe('already-counted');
    expect((await userStats('pilot')).fly.checkIns).toBe(1);
  });

  it('a geo check-in and a host confirmation for the same pilot count once', async () => {
    await geo('e1', 'pilot');
    await fly.checkIn(adminDb, { eventId: 'e1', attendeeUid: 'pilot', callerUid: 'host', method: 'host', nowMs: START });
    expect((await userStats('pilot')).fly.checkIns).toBe(1);
  });

  it('five concurrent taps count once (transaction retry)', async () => {
    await Promise.all(Array.from({ length: 5 }, () => geo('e1', 'pilot')));
    expect((await userStats('pilot')).fly.checkIns).toBe(1);
  });
});

describe('events hosted', () => {
  const hosted = async () => (await userStats('host')).fly?.eventsHosted ?? 0;
  const complete = (nowMs = START + HOUR, callerUid: string | null = 'host') =>
    fly.completeEvent(adminDb, { eventId: 'e1', callerUid, nowMs });

  beforeEach(async () => {
    await Promise.all(['pilot2', 'pilot3'].map((uid) => adminDb.doc(`users/${uid}`).set(profile(uid))));
  });

  it('check-ins alone never count a flight that is not completed', async () => {
    await geo('e1', 'pilot');
    await geo('e1', 'pilot2');
    expect(await hosted()).toBe(0);
  });

  it('completed with two verified check-ins (host excluded) counts once', async () => {
    await geo('e1', 'pilot');
    await geo('e1', 'pilot2');
    expect((await complete()).hostCounted).toBe(true);
    expect(await hosted()).toBe(1);
    expect((await adminDb.doc('reputationLedger/hosted_e1').get()).exists).toBe(true);
  });

  it('completed with one check-in does not count', async () => {
    await geo('e1', 'pilot');
    expect((await complete()).hostCounted).toBe(false);
    expect(await hosted()).toBe(0);
  });

  it('a second check-in after completion makes it count, once', async () => {
    await geo('e1', 'pilot');
    await complete();
    await geo('e1', 'pilot2', { nowMs: START + 3 * HOUR });
    await geo('e1', 'pilot3', { nowMs: START + 3 * HOUR });
    expect(await hosted()).toBe(1);
  });

  it('double delivery: completing twice, and the scheduler racing the host, count once', async () => {
    await geo('e1', 'pilot');
    await geo('e1', 'pilot2');
    const late = START + 5 * HOUR;
    await Promise.all([complete(late), complete(late), complete(late, null), fly.completeFinishedEvents(adminDb, late)]);
    expect((await complete(late)).status).toBe('already-completed');
    expect(await hosted()).toBe(1);
  });

  it("a co-host confirms attendance; the co-host's own check-in counts toward the two", async () => {
    await adminDb.doc('events/e1').update({ coHostUids: ['pilot3'] });
    const confirm = (attendee: string, caller: string) =>
      fly.checkIn(adminDb, { eventId: 'e1', attendeeUid: attendee, callerUid: caller, method: 'host', nowMs: START });
    expect((await confirm('pilot', 'pilot3')).status).toBe('counted');
    expect(await reasonOf(confirm('pilot3', 'pilot3'))).toBe('not-host');
    expect((await confirm('pilot3', 'host')).status).toBe('counted');
    await complete();
    expect(await hosted()).toBe(1);
  });

  it('only the host completes; not before the start; never a cancelled flight', async () => {
    expect(await reasonOf(complete(START + HOUR, 'pilot'))).toBe('not-host');
    expect(await reasonOf(complete(START - 1))).toBe('not-started');
    await adminDb.doc('events/e1').update({ status: 'cancelled' });
    expect(await reasonOf(complete())).toBe('event-cancelled');
  });

  it('the scheduler waits for the check-in window to close', async () => {
    expect(await reasonOf(complete(START + 3 * HOUR, null))).toBe('window-open');
    expect(await fly.completeFinishedEvents(adminDb, START + 3 * HOUR)).toEqual({ completed: 0, failed: 0 });
    expect(await fly.completeFinishedEvents(adminDb, START + 5 * HOUR)).toEqual({ completed: 1, failed: 0 });
    expect((await adminDb.doc('events/e1').get()).get('status')).toBe('completed');
  });
});

describe('check-in moves the RSVP counters', () => {
  it('a walk-in and a waitlisted pilot become going', async () => {
    await adminDb.doc('users/pilot2').set(profile('pilot2'));
    await adminDb.doc('events/e1').update({ capacity: 2, goingCount: 2, waitlistCount: 1 });
    await adminDb.doc('events/e1/rsvps/pilot2').set({ status: 'waitlist' });
    await geo('e1', 'pilot');
    await geo('e1', 'pilot2');
    const event = (await adminDb.doc('events/e1').get()).data();
    expect(event).toMatchObject({ goingCount: 4, waitlistCount: 0, checkInCount: 2 });
    expect((await adminDb.doc('events/e1/rsvps/pilot2').get()).get('status')).toBe('going');
  });

  it('never stores the reported coordinates', async () => {
    await geo('e1', 'pilot');
    const doc = JSON.stringify((await adminDb.doc('events/e1/rsvps/pilot').get()).data());
    expect(doc).not.toContain(String(SPOT.lat));
    expect(doc).not.toContain('position');
  });
});

describe('trust level 2', () => {
  beforeEach(async () => { await makeEvent('e2'); });

  it('two verified check-ins at different events promote 0 → 2', async () => {
    expect((await geo('e1', 'pilot')).trustLevel).toBe(0);
    expect((await geo('e2', 'pilot')).trustLevel).toBe(2);
    expect((await adminDb.doc('users/pilot').get()).get('trustLevel')).toBe(2);
  });

  it('the same event twice does not', async () => {
    await geo('e1', 'pilot');
    await geo('e1', 'pilot');
    expect((await adminDb.doc('users/pilot').get()).get('trustLevel')).toBeUndefined();
  });

  it('host confirmations alone do not lift a phone-less pilot to 2', async () => {
    const confirm = (eventId: string) =>
      fly.checkIn(adminDb, { eventId, attendeeUid: 'pilot', callerUid: 'host', method: 'host', nowMs: START });
    expect((await confirm('e1')).trustLevel).toBe(0);
    expect((await confirm('e2')).trustLevel).toBe(0);
    expect((await adminDb.doc('users/pilot').get()).get('trustLevel')).toBeUndefined();
    expect((await userStats('pilot')).fly.checkIns).toBe(2);
    // A later geo check-in, the pilot's own presence, promotes as usual.
    await makeEvent('e3');
    expect((await geo('e3', 'pilot')).trustLevel).toBe(2);
  });

  it('host confirmations promote a phone-verified pilot (trust 1) to 2', async () => {
    await adminDb.doc('users/pilot').update({ trustLevel: 1, phoneVerified: true });
    const confirm = (eventId: string) =>
      fly.checkIn(adminDb, { eventId, attendeeUid: 'pilot', callerUid: 'host', method: 'host', nowMs: START });
    await confirm('e1');
    expect((await confirm('e2')).trustLevel).toBe(2);
  });

  it('never lowers a moderator-set level 3', async () => {
    await adminDb.doc('users/pilot').update({ trustLevel: 3 });
    await geo('e1', 'pilot');
    await geo('e2', 'pilot');
    expect((await adminDb.doc('users/pilot').get()).get('trustLevel')).toBe(3);
  });
});

describe('distanceMeters', () => {
  it('is about 111 km per degree of latitude', () => {
    expect(Math.round(fly.distanceMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }) / 1000)).toBe(111);
  });
});
