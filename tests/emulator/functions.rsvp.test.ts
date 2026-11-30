import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

interface RsvpModule {
  setRsvp: (db: unknown, input: { eventId: string; uid: string; going: boolean; nowMs?: number }) =>
    Promise<{ status: string; changed: boolean; promotedUid?: string }>;
}
const { setRsvp } = functionsModule<RsvpModule>('fly/rsvp.js');
const { Timestamp } = functionsModule<{ Timestamp: { fromMillis: (ms: number) => unknown } }>(
  'node_modules/firebase-admin/lib/firestore/index.js',
);

const H = 3_600_000;
const makeEvent = (capacity: number | null, extra: Record<string, unknown> = {}) =>
  adminDb.doc('events/e1').set({
    hostUid: 'host', title: 'e1', spotId: 's1', status: 'scheduled', level: 'all',
    startsAt: Timestamp.fromMillis(Date.now() + H), endsAt: Timestamp.fromMillis(Date.now() + 3 * H),
    ...(capacity === null ? {} : { capacity }), ...extra,
  });
const go = (uid: string) => setRsvp(adminDb, { eventId: 'e1', uid, going: true });
const cancel = (uid: string) => setRsvp(adminDb, { eventId: 'e1', uid, going: false });
const event = async () => (await adminDb.doc('events/e1').get()).data() ?? {};
const statusOf = async (uid: string) => (await adminDb.doc(`events/e1/rsvps/${uid}`).get()).get('status');
const reasonOf = async (p: Promise<unknown>) => {
  try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; }
};
const statuses = async () => {
  const snap = await adminDb.collection('events/e1/rsvps').get();
  const out: Record<string, number> = {};
  snap.docs.forEach((d: { get: (f: string) => string }) => { out[d.get('status')] = (out[d.get('status')] ?? 0) + 1; });
  return out;
};

beforeEach(async () => { await clearEmulator(); });

describe('rsvpToEvent: capacity', () => {
  it('N+5 simultaneous RSVPs → exactly N going and 5 waitlisted', async () => {
    const N = 6;
    await makeEvent(N);
    const pilots = Array.from({ length: N + 5 }, (_, i) => `p${i}`);
    const results = await Promise.all(pilots.map(go));
    expect(results.filter((r) => r.status === 'going')).toHaveLength(N);
    expect(results.filter((r) => r.status === 'waitlist')).toHaveLength(5);
    expect(await statuses()).toEqual({ going: N, waitlist: 5 });
    expect(await event()).toMatchObject({ goingCount: N, waitlistCount: 5 });
  });

  it('no capacity means everyone goes', async () => {
    await makeEvent(null);
    await Promise.all(['a', 'b', 'c'].map(go));
    expect(await event()).toMatchObject({ goingCount: 3 });
    expect((await event()).waitlistCount).toBeUndefined();
  });

  it('a repeated tap is a no-op', async () => {
    await makeEvent(2);
    await go('a');
    expect(await go('a')).toEqual({ status: 'going', changed: false });
    expect(await cancel('z')).toEqual({ status: 'cancelled', changed: false });
    expect(await event()).toMatchObject({ goingCount: 1 });
  });
});

describe('rsvpToEvent: waitlist promotion', () => {
  it('a freed seat goes to the earliest waitlisted pilot', async () => {
    await makeEvent(1);
    await go('a');
    await go('b');
    await go('c');
    const result = await cancel('a');
    expect(result.promotedUid).toBe('b');
    expect(await statusOf('a')).toBe('cancelled');
    expect(await statusOf('b')).toBe('going');
    expect(await statusOf('c')).toBe('waitlist');
    expect(await event()).toMatchObject({ goingCount: 1, waitlistCount: 1 });
  });

  it('leaving the waitlist frees nobody a seat', async () => {
    await makeEvent(1);
    await go('a');
    await go('b');
    await cancel('b');
    expect(await event()).toMatchObject({ goingCount: 1, waitlistCount: 0 });
    expect(await statusOf('a')).toBe('going');
  });

  it('a cancelled pilot who comes back joins the end of the queue', async () => {
    await makeEvent(1);
    await go('a');
    await go('b');
    await go('c');
    await cancel('b');
    expect((await go('b')).status).toBe('waitlist');
    expect((await cancel('a')).promotedUid).toBe('c');
  });

  it('concurrent cancellations promote each waitlisted pilot once', async () => {
    await makeEvent(3);
    await Promise.all(['a', 'b', 'c'].map(go));
    for (const uid of ['w1', 'w2', 'w3', 'w4']) await go(uid);
    await Promise.all(['a', 'b', 'c'].map(cancel));
    expect(await statuses()).toEqual({ cancelled: 3, going: 3, waitlist: 1 });
    expect(await event()).toMatchObject({ goingCount: 3, waitlistCount: 1 });
    expect(await statusOf('w4')).toBe('waitlist');
  });
});

describe('rsvpToEvent: refusals', () => {
  it.each([
    ['cancelled', { status: 'cancelled' }],
    ['completed', { status: 'completed' }],
  ])('a %s event', async (_l, patch) => {
    await makeEvent(5, patch);
    expect(await reasonOf(go('a'))).toBe('event-closed');
  });

  it('an event that has ended', async () => {
    await makeEvent(5, { endsAt: Timestamp.fromMillis(Date.now() - 1000) });
    expect(await reasonOf(go('a'))).toBe('event-closed');
  });

  it('the host, the news bot, and a missing event', async () => {
    await makeEvent(5);
    expect(await reasonOf(go('host'))).toBe('own-event');
    expect(await reasonOf(go('dronehub-news'))).toBe('not-a-pilot');
    expect(await reasonOf(setRsvp(adminDb, { eventId: 'nope', uid: 'a', going: true }))).toBe('event-not-found');
  });

  it('a checked-in pilot cannot cancel', async () => {
    await makeEvent(5);
    await go('a');
    await adminDb.doc('events/e1/rsvps/a').update({ checkedIn: true });
    expect(await reasonOf(cancel('a'))).toBe('already-checked-in');
  });
});
