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
    durationMin: 120, status: 'scheduled', ...extra,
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
    expect((await geo('e1', 'pilot', { nowMs: START + 2 * HOUR })).status).toBe('counted');
    await makeEvent('e2');
    // ~450 m north of the spot
    expect((await geo('e2', 'pilot', { position: { lat: SPOT.lat + 0.00405, lng: SPOT.lng } })).status).toBe('counted');
  });

  it.each([
    ['2 h 1 min after the start', { nowMs: START + 2 * HOUR + 60_000 }, 'outside-window'],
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
  it("counts once per event, on the first other pilot's verified check-in", async () => {
    await adminDb.doc('users/pilot2').set(profile('pilot2'));
    expect((await userStats('host')).fly?.eventsHosted ?? 0).toBe(0);
    await geo('e1', 'pilot');
    await geo('e1', 'pilot2');
    expect((await userStats('host')).fly.eventsHosted).toBe(1);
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
