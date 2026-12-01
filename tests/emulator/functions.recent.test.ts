import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, recentOf, userStats } from './adminEnv';

interface RecentModule {
  recomputeRecent: (db: unknown, nowMs?: number) => Promise<{ updated: number; zeroed: number; entries: number }>;
}
interface LearnModule { syncBuild: (db: unknown, id: string) => Promise<string> }
interface RatingModule { applyRating: (db: unknown, uid: string, postId: string, axes: Record<string, number>) => Promise<unknown> }
interface FlyModule {
  checkIn: (db: unknown, input: Record<string, unknown>) => Promise<unknown>;
  completeEvent: (db: unknown, input: Record<string, unknown>) => Promise<unknown>;
}
interface TradeModule { completeDeal: (db: unknown, id: string) => Promise<string>; countReview: (db: unknown, id: string) => Promise<string> }

const { recomputeRecent } = functionsModule<RecentModule>('reputation/recent.js');
const learn = functionsModule<LearnModule>('reputation/learn.js');
const { applyRating } = functionsModule<RatingModule>('rating.js');
const fly = functionsModule<FlyModule>('reputation/fly.js');
const trade = functionsModule<TradeModule>('reputation/trade.js');
const { Timestamp } = functionsModule<{ Timestamp: { fromMillis: (ms: number) => unknown; now: () => { toMillis: () => number } } }>(
  'node_modules/firebase-admin/lib/firestore/index.js',
);

const DAY = 86_400_000;
const profile = (uid: string, extra: Record<string, unknown> = {}) => ({ id: uid, name: uid, role: 'pilot', ...extra });

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/alice').set(profile('alice', { trustLevel: 1 })),
    adminDb.doc('users/bob').set(profile('bob', { trustLevel: 1 })),
    adminDb.doc('users/carol').set(profile('carol')),
  ]);
});

describe('every counting transaction leaves a dated ledger entry', () => {
  it('build, vote, check-in, hosted, deal and review', async () => {
    await adminDb.doc('builds/b1').set({ ownerUid: 'alice', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'], parts: [{ category: 'frame', brand: 'a', model: 'b' }, { category: 'motors', brand: 'a', model: 'b' }, { category: 'fc', brand: 'a', model: 'b' }], title: 'x' });
    await learn.syncBuild(adminDb, 'b1');

    await adminDb.doc('posts/p1').set({ authorId: 'alice', telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50 });
    await applyRating(adminDb, 'bob', 'p1', { utility: 80, skill: 80, vision: 80 });

    await adminDb.doc('spots/s1').set({ name: 's', lat: 41.7, lng: 44.8 });
    const now = Timestamp.now().toMillis();
    await adminDb.doc('events/e1').set({ hostUid: 'bob', spotId: 's1', startsAt: Timestamp.fromMillis(now), status: 'scheduled' });
    for (const uid of ['alice', 'carol']) {
      await fly.checkIn(adminDb, { eventId: 'e1', attendeeUid: uid, callerUid: uid, method: 'geo', position: { lat: 41.7, lng: 44.8 }, nowMs: now });
    }
    await fly.completeEvent(adminDb, { eventId: 'e1', callerUid: 'bob', nowMs: now });

    await adminDb.doc('deals/l1_bob').set({
      listingId: 'l1', buyerUid: 'bob', sellerUid: 'alice', participants: ['bob', 'alice'],
      status: 'completed', confirmedBy: { buyer: true, seller: true },
    });
    await trade.completeDeal(adminDb, 'l1_bob');
    await adminDb.doc('reviews/l1_bob_bob').set({ dealId: 'l1_bob', authorUid: 'bob', subjectUid: 'alice', rating: 4, body: '' });
    await trade.countReview(adminDb, 'l1_bob_bob');

    const kinds = (await adminDb.collection('reputationLedger').get()).docs.map((d) => `${d.get('kind')}:${d.get('uid')}`).sort();
    expect(kinds).toEqual([
      'build:alice', 'checkin:alice', 'checkin:carol', 'deal:alice', 'deal:bob', 'hosted:bob', 'review:alice', 'vote:alice',
    ]);

    await recomputeRecent(adminDb);
    expect(await recentOf('alice', 'fly')).toEqual({ checkIns: 1, eventsHosted: 0 });
    expect(await recentOf('alice', 'learn')).toEqual({ builds: 1, postScoreCount: 1, postScoreAvg: 4, acceptedAnswers: 0 });
    expect(await recentOf('alice', 'trade')).toEqual({ dealsConfirmed: 1, reviewCount: 1, reviewAvg: 4 });
    expect((await recentOf('bob', 'fly')).eventsHosted).toBe(1);
  });

  it('a re-rate replaces the vote entry; a refused self-rating leaves none', async () => {
    await adminDb.doc('posts/p1').set({ authorId: 'alice', telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50 });
    await applyRating(adminDb, 'bob', 'p1', { utility: 20, skill: 20, vision: 20 });
    await applyRating(adminDb, 'bob', 'p1', { utility: 100, skill: 100, vision: 100 });
    await expect(applyRating(adminDb, 'alice', 'p1', { utility: 100, skill: 100, vision: 100 })).rejects.toThrow('own-content');
    const votes = (await adminDb.collection('reputationLedger').where('kind', '==', 'vote').get()).docs;
    expect(votes).toHaveLength(1);
    expect(votes[0].get('mean')).toBe(100);
  });
});

describe('recomputeRecent', () => {
  const ledger = (id: string, uid: string, kind: string, daysAgo: number, extra: Record<string, unknown> = {}) =>
    adminDb.doc(`reputationLedger/${id}`).set({ uid, kind, at: Timestamp.fromMillis(Date.now() - daysAgo * DAY), ...extra });

  it('counts only the last 365 days', async () => {
    await ledger('c1', 'alice', 'checkin', 10);
    await ledger('c2', 'alice', 'checkin', 364);
    await ledger('c3', 'alice', 'checkin', 366);
    await recomputeRecent(adminDb);
    expect((await recentOf('alice', 'fly')).checkIns).toBe(2);
  });

  it('weights recent reviews like the totals do', async () => {
    await ledger('r1', 'alice', 'review', 5, { weight: 0.5, rating: 1 });
    await ledger('r2', 'alice', 'review', 5, { weight: 1, rating: 5 });
    await recomputeRecent(adminDb);
    expect(await recentOf('alice', 'trade')).toMatchObject({ reviewCount: 2, reviewAvg: 3.7 });
  });

  it('is deterministic: a second run writes the same values', async () => {
    await ledger('c1', 'alice', 'checkin', 10);
    await recomputeRecent(adminDb);
    const first = await recentOf('alice', 'fly');
    await recomputeRecent(adminDb);
    expect(await recentOf('alice', 'fly')).toEqual(first);
  });

  it('drops a pilot whose activity aged out back to zero', async () => {
    await ledger('c1', 'alice', 'checkin', 10);
    await recomputeRecent(adminDb);
    await adminDb.doc('reputationLedger/c1').update({ at: Timestamp.fromMillis(Date.now() - 400 * DAY) });
    const result = await recomputeRecent(adminDb);
    expect(result.zeroed).toBe(1);
    expect((await recentOf('alice', 'fly')).checkIns).toBe(0);
  });

  it('never creates a profile for a uid without one', async () => {
    await ledger('c1', 'ghost', 'checkin', 1);
    await recomputeRecent(adminDb);
    expect((await adminDb.doc('users/ghost').get()).exists).toBe(false);
  });

  it('leaves the all-time totals alone', async () => {
    await adminDb.doc('users/alice').set({ stats: { fly: { checkIns: 9 } } }, { merge: true });
    await ledger('c1', 'alice', 'checkin', 1);
    await recomputeRecent(adminDb);
    expect((await userStats('alice')).fly.checkIns).toBe(9);
    expect((await recentOf('alice', 'fly')).checkIns).toBe(1);
  });
});
