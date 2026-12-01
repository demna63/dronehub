import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

const BOT = 'dronehub-news';

interface RatingModule { applyRating: (db: unknown, uid: string, postId: string, axes: Record<string, number>) => Promise<unknown> }
interface LearnModule { syncBuild: (db: unknown, id: string) => Promise<string> }
interface TradeModule { countReview: (db: unknown, id: string) => Promise<string>; completeDeal: (db: unknown, id: string) => Promise<string> }
interface RecentModule { recomputeRecent: (db: unknown) => Promise<unknown> }
interface BackfillModule {
  planBackfill: (db: unknown) => Promise<{ excludedResets: Array<{ uid: string; ledgerIds: string[] }> }>;
  applyBackfill: (db: unknown, plan: unknown) => Promise<unknown>;
}

const { applyRating } = functionsModule<RatingModule>('rating.js');
const learn = functionsModule<LearnModule>('reputation/learn.js');
const trade = functionsModule<TradeModule>('reputation/trade.js');
const recent = functionsModule<RecentModule>('reputation/recent.js');
const backfill = functionsModule<BackfillModule>('reputation/backfill.js');

const stars5 = { utility: 100, skill: 100, vision: 100 };

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc(`users/${BOT}`).set({ id: BOT, name: 'DroneHub News' }),
    adminDb.doc('users/pilot').set({ id: 'pilot', name: 'pilot', trustLevel: 1 }),
    adminDb.doc('posts/news1').set({ authorId: BOT, telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50 }),
  ]);
});

describe('the news bot earns no reputation', () => {
  it('ratings of its posts still rank the feed but give the bot nothing', async () => {
    await applyRating(adminDb, 'pilot', 'news1', stars5);
    expect((await adminDb.doc('posts/news1').get()).get('telemetry.count')).toBe(1);
    expect((await userStats(BOT)).learn).toBeUndefined();
    expect((await adminDb.collection('reputationLedger').get()).size).toBe(0);
  });

  it('a re-rate of a vote counted before the exclusion does not recreate its stats', async () => {
    await adminDb.doc('posts/news1/votes/pilot').set({ userId: 'pilot', ...stars5, rep: { counted: true, weight: 1, mean: 100 } });
    await applyRating(adminDb, 'pilot', 'news1', { utility: 40, skill: 40, vision: 40 });
    expect((await adminDb.doc(`users/${BOT}`).get()).get('stats')).toBeUndefined();
  });

  it('builds and reviews are not counted', async () => {
    await adminDb.doc('builds/b1').set({ ...{ ownerUid: 'x', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'], parts: [{ category: 'frame', brand: 'a', model: 'b' }, { category: 'motors', brand: 'a', model: 'b' }, { category: 'fc', brand: 'a', model: 'b' }], title: 'x' }, ownerUid: BOT });
    expect(await learn.syncBuild(adminDb, 'b1')).toBe('unchanged');
    await adminDb.doc('reviews/d_pilot').set({ dealId: 'd', authorUid: 'pilot', subjectUid: BOT, rating: 5, body: '' });
    expect(await trade.countReview(adminDb, 'd_pilot')).toBe('skipped');
  });

  it('the daily recompute never writes it, even when it was in the previous run', async () => {
    await adminDb.doc('reputationMeta/recent').set({ uids: [BOT] });
    await adminDb.doc('reputationLedger/vote_x').set({ kind: 'vote', uid: BOT, weight: 1, mean: 100, at: new Date() });
    await recent.recomputeRecent(adminDb);
    expect((await adminDb.doc(`users/${BOT}`).get()).get('stats')).toBeUndefined();
  });

  it('the backfill removes reputation it already holds, ledger included', async () => {
    await adminDb.doc(`users/${BOT}`).update({ stats: { learn: { postScoreCount: 3, postScoreAvg: 5 } } });
    await adminDb.doc('reputationLedger/vote_news1_pilot').set({ kind: 'vote', uid: BOT, at: new Date() });
    await adminDb.doc('posts/news1/votes/pilot').set({ userId: 'pilot', ...stars5, rep: { counted: true, weight: 1, mean: 100 } });

    const plan = await backfill.planBackfill(adminDb);
    expect(plan.excludedResets).toEqual([{ uid: BOT, ledgerIds: ['vote_news1_pilot'] }]);
    await backfill.applyBackfill(adminDb, plan);

    expect((await adminDb.doc(`users/${BOT}`).get()).get('stats')).toBeUndefined();
    expect((await adminDb.doc('reputationLedger/vote_news1_pilot').get()).exists).toBe(false);
    expect((await adminDb.doc('posts/news1/votes/pilot').get()).get('rep.counted')).toBe(false);
    expect((await backfill.planBackfill(adminDb)).excludedResets).toEqual([]);
  });

  it('pilots are unaffected', async () => {
    await adminDb.doc('posts/p1').set({ authorId: 'pilot', telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50 });
    await adminDb.doc('users/other').set({ id: 'other', trustLevel: 1 });
    await applyRating(adminDb, 'other', 'p1', stars5);
    expect((await userStats('pilot')).learn.postScoreCount).toBe(1);
  });
});
