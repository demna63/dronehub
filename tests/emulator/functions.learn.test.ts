import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

interface LearnModule {
  syncBuild: (db: unknown, buildId: string) => Promise<string>;
  nextPostScore: (learn: object, prev: object | null, next: object | null) => Record<string, number | null>;
}
interface RatingModule {
  applyRating: (db: unknown, uid: string, postId: string, axes: Record<string, number>) => Promise<unknown>;
}

const learn = functionsModule<LearnModule>('reputation/learn.js');
const { applyRating } = functionsModule<RatingModule>('rating.js');

const profile = (uid: string, trustLevel?: number) => ({
  id: uid, name: uid, role: 'pilot', isAdmin: false, reputation: 0,
  ...(trustLevel === undefined ? {} : { trustLevel }),
});

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/author').set(profile('author', 1)),
    adminDb.doc('users/newbie').set(profile('newbie')), // no trustLevel → 0
    adminDb.doc('users/trusted').set(profile('trusted', 1)),
  ]);
});

// =============================================================================
describe('builds counter (published + public + ≥3 parts + ≥1 photo)', () => {
  const part = (category: string) => ({ category, brand: 'Brand', model: 'Model' });
  const qualifying = (extra: Record<string, unknown> = {}) => ({
    ownerUid: 'author', title: '5" freestyle', status: 'published', visibility: 'public',
    photos: ['https://x/1.jpg'], parts: [part('frame'), part('motors'), part('fc')], ...extra,
  });
  const builds = async () => (await userStats('author')).learn?.builds ?? 0;
  const put = async (data: Record<string, unknown>) => { await adminDb.doc('builds/b1').set(data); return learn.syncBuild(adminDb, 'b1'); };

  it('a qualifying build counts once, even when the trigger fires twice', async () => {
    expect(await put(qualifying())).toBe('counted');
    expect(await learn.syncBuild(adminDb, 'b1')).toBe('unchanged');
    expect(await builds()).toBe(1);
  });

  it('five concurrent deliveries still count once', async () => {
    await adminDb.doc('builds/b1').set(qualifying());
    await Promise.all(Array.from({ length: 5 }, () => learn.syncBuild(adminDb, 'b1')));
    expect(await builds()).toBe(1);
  });

  it.each([
    ['unlisted', { visibility: 'unlisted' }],
    ['a draft', { status: 'draft' }],
    ['only 2 parts', { parts: [part('frame'), part('motors')] }],
    ['3 parts but one has no model', { parts: [part('frame'), part('motors'), { category: 'fc', brand: 'x', model: ' ' }] }],
    ['a part in an unknown category', { parts: [part('frame'), part('motors'), part('wings')] }],
    ['no photo', { photos: [] }],
    ['a non-https photo', { photos: ['javascript:alert(1)'] }],
  ])('%s does not count', async (_l, patch) => {
    expect(await put(qualifying(patch))).toBe('unchanged');
    expect(await builds()).toBe(0);
  });

  it('public → unlisted −1, back to public +1', async () => {
    await put(qualifying());
    expect(await put(qualifying({ visibility: 'unlisted' }))).toBe('uncounted');
    expect(await builds()).toBe(0);
    expect(await put(qualifying())).toBe('counted');
    expect(await builds()).toBe(1);
  });

  it('removing parts below 3 uncounts it', async () => {
    await put(qualifying());
    expect(await put(qualifying({ parts: [part('frame')] }))).toBe('uncounted');
    expect(await builds()).toBe(0);
  });

  it('a delete delivered twice decrements once', async () => {
    await put(qualifying());
    await adminDb.doc('builds/b1').delete();
    expect(await learn.syncBuild(adminDb, 'b1')).toBe('uncounted');
    expect(await learn.syncBuild(adminDb, 'b1')).toBe('unchanged');
    expect(await builds()).toBe(0);
  });

  it('does not create a stub profile for a user without one', async () => {
    await adminDb.doc('builds/b2').set(qualifying({ ownerUid: 'ghost' }));
    expect(await learn.syncBuild(adminDb, 'b2')).toBe('skipped');
    expect((await adminDb.doc('users/ghost').get()).exists).toBe(false);
  });
});

// =============================================================================
describe('weighted post score', () => {
  const stars = (s: number) => s * 20;
  const rate = (uid: string, s: number) =>
    applyRating(adminDb, uid, 'p1', { utility: stars(s), skill: stars(s), vision: stars(s) });

  beforeEach(async () => {
    await adminDb.doc('posts/p1').set({
      authorId: 'author', title: 't', telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50,
    });
  });

  it('a trust-0 rater counts half, a trust-1 rater counts fully', async () => {
    await rate('newbie', 1);   // 20 × 0.5
    await rate('trusted', 5);  // 100 × 1.0
    const learnStats = (await userStats('author')).learn;
    expect(learnStats.postScoreCount).toBe(2);
    expect(learnStats.postScoreWeight).toBe(1.5);
    // (0.5·20 + 1·100) / 1.5 = 73.3 → 3.7 stars
    expect(learnStats.postScoreAvg).toBe(3.7);
  });

  it('re-rating replaces the earlier vote instead of adding one', async () => {
    await rate('trusted', 1);
    await rate('trusted', 5);
    const learnStats = (await userStats('author')).learn;
    expect(learnStats.postScoreCount).toBe(1);
    expect(learnStats.postScoreAvg).toBe(5);
  });

  it('the same vote sent three times at once counts once', async () => {
    await Promise.all([rate('trusted', 4), rate('trusted', 4), rate('trusted', 4)]);
    const learnStats = (await userStats('author')).learn;
    expect(learnStats.postScoreCount).toBe(1);
    expect(learnStats.postScoreWeight).toBe(1);
    expect((await adminDb.doc('posts/p1').get()).get('telemetry.count')).toBe(1);
  });

  it('rating your own post is refused and records nothing', async () => {
    let reason: string | undefined;
    try { await rate('author', 5); } catch (e) { reason = (e as { details?: { reason?: string } }).details?.reason; }
    expect(reason).toBe('own-content');
    expect((await userStats('author')).learn?.postScoreCount ?? 0).toBe(0);
    expect((await adminDb.doc('posts/p1').get()).get('telemetry.count')).toBe(0);
    expect((await adminDb.doc('posts/p1/votes/author').get()).exists).toBe(false);
  });

  it.each([
    ['by the agent account', { authorId: 'dronehub-news' }],
    ['by source: news-agent', { authorId: 'author', source: 'news-agent' }],
    ['by type: news', { authorId: 'author', type: 'news' }],
  ])('a news post (%s) keeps its rating but moves nobody\'s stats', async (_l, fields) => {
    await adminDb.doc('posts/n1').set({ title: 'n', telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50, ...fields });
    await applyRating(adminDb, 'trusted', 'n1', { utility: 100, skill: 100, vision: 100 });
    await applyRating(adminDb, 'trusted', 'n1', { utility: 100, skill: 100, vision: 100 }); // delivered twice
    expect((await adminDb.doc('posts/n1').get()).get('telemetry.count')).toBe(1);
    expect((await userStats('author')).learn?.postScoreCount ?? 0).toBe(0);
    expect((await adminDb.doc('users/dronehub-news').get()).exists).toBe(false);
  });

  it('the weight is fixed at vote time: a later trust change cannot skew a re-rate', async () => {
    await rate('newbie', 5);                                  // +0.5 weight
    await adminDb.doc('users/newbie').update({ trustLevel: 2 });
    await rate('newbie', 5);                                  // −0.5, +1.0
    const learnStats = (await userStats('author')).learn;
    expect(learnStats.postScoreWeight).toBe(1);
    expect(learnStats.postScoreCount).toBe(1);
  });

  it('a legacy vote (written before reputation) is added once on re-rate, never subtracted', async () => {
    await adminDb.doc('posts/p1/votes/trusted').set({ userId: 'trusted', utility: 100, skill: 100, vision: 100 });
    await adminDb.doc('posts/p1').update({ telemetry: { utility: 100, skill: 100, vision: 100, count: 1 } });
    await rate('trusted', 3);
    const learnStats = (await userStats('author')).learn;
    expect(learnStats.postScoreCount).toBe(1);
    expect(learnStats.postScoreAvg).toBe(3);
  });
});

describe('nextPostScore (pure)', () => {
  it('reports no score, not zero, when nothing counts', () => {
    expect(learn.nextPostScore({}, null, { counted: false, weight: 1, mean: 80 }).postScoreAvg).toBeNull();
  });
});
