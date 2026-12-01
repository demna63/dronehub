import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, recentOf, userStats } from './adminEnv';

interface BackfillModule {
  planBackfill: (db: unknown) => Promise<{
    statChanges: unknown[]; voteUpdates: unknown[]; ledger: unknown[];
    phoneMoves: Array<{ copyToContact: boolean }>; regions: unknown[]; unmappedLocations: unknown[];
    skipped: Record<string, number>;
  }>;
  applyBackfill: (db: unknown, plan: unknown) => Promise<{ writes: number }>;
  regionForLocation: (location: string) => string | null;
}
interface RatingModule { applyRating: (db: unknown, uid: string, postId: string, axes: Record<string, number>) => Promise<unknown> }

const backfill = functionsModule<BackfillModule>('reputation/backfill.js');
const { applyRating } = functionsModule<RatingModule>('rating.js');
const recent = functionsModule<{ recomputeRecent: (db: unknown) => Promise<unknown> }>('reputation/recent.js');

const seed = async () => {
  await Promise.all([
    adminDb.doc('users/alice').set({ id: 'alice', name: 'alice', location: 'თბილისი' }),
    adminDb.doc('users/bob').set({ id: 'bob', name: 'bob', location: 'Rustaveli Ave 12' }),
    adminDb.doc('users/carol').set({ id: 'carol', name: 'carol', trustLevel: 2 }),
    adminDb.doc('builds/b1').set({ ownerUid: 'alice', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'], parts: [{ category: 'frame', brand: 'a', model: 'b' }, { category: 'motors', brand: 'a', model: 'b' }, { category: 'fc', brand: 'a', model: 'b' }], title: 'x' }),
    adminDb.doc('builds/b2').set({ ownerUid: 'alice', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'], parts: [{ category: 'frame', brand: 'a', model: 'b' }, { category: 'motors', brand: 'a', model: 'b' }, { category: 'fc', brand: 'a', model: 'b' }], title: 'x' }),
    adminDb.doc('builds/b3').set({ ownerUid: 'ghost', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'], parts: [{ category: 'frame', brand: 'a', model: 'b' }, { category: 'motors', brand: 'a', model: 'b' }, { category: 'fc', brand: 'a', model: 'b' }], title: 'x' }),
    adminDb.doc('builds/b4').set({ ...{ ownerUid: 'alice', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'], parts: [{ category: 'frame', brand: 'a', model: 'b' }, { category: 'motors', brand: 'a', model: 'b' }, { category: 'fc', brand: 'a', model: 'b' }], title: 'x' }, visibility: 'unlisted' }), // never counted
    adminDb.doc('posts/p1').set({ authorId: 'alice', title: 't', telemetry: { utility: 160, skill: 160, vision: 160, count: 2 }, telemetryScore: 60 }),
    adminDb.doc('posts/p1/votes/bob').set({ userId: 'bob', utility: 60, skill: 60, vision: 60 }),     // trust 0 → 0.5
    adminDb.doc('posts/p1/votes/carol').set({ userId: 'carol', utility: 100, skill: 100, vision: 100 }), // trust 2 → 1
    adminDb.doc('posts/p1/votes/alice').set({ userId: 'alice', utility: 100, skill: 100, vision: 100 }), // self
    adminDb.doc('posts/p1/votes/old').set({ category: 'utility', value: 1 }),                          // legacy shape
    adminDb.doc('posts/l1').set({ authorId: 'bob', category: 'marketplace', title: 'Mavic', phone: '+995555123456' }),
    adminDb.doc('posts/l2').set({ authorId: 'alice', category: 'marketplace', title: 'Goggles', phone: '+995599000000' }),
    adminDb.doc('users/alice/private/contact').set({ phone: '+995511111111' }),
  ]);
};

beforeEach(async () => { await clearEmulator(); await seed(); });

describe('planBackfill (dry run)', () => {
  it('writes nothing', async () => {
    const before = (await adminDb.doc('users/alice').get()).data();
    await backfill.planBackfill(adminDb);
    expect((await adminDb.doc('users/alice').get()).data()).toEqual(before);
    expect((await adminDb.collection('reputationLedger').get()).size).toBe(0);
    expect((await adminDb.doc('posts/l1').get()).get('phone')).toBe('+995555123456');
  });

  it('reports what it would change and what it skips', async () => {
    const plan = await backfill.planBackfill(adminDb);
    expect(plan.skipped).toMatchObject({ buildsWithoutProfile: 1, legacyVotesWithoutAxes: 1, selfRatings: 1 });
    expect(plan.regions).toEqual([{ uid: 'alice', location: 'თბილისი', region: 'tbilisi' }]);
    expect(plan.unmappedLocations).toEqual([{ uid: 'bob', location: 'Rustaveli Ave 12' }]);
    expect(plan.phoneMoves.map((m) => m.copyToContact)).toEqual([true, false]);
  });
});

describe('applyBackfill', () => {
  const run = async () => backfill.applyBackfill(adminDb, await backfill.planBackfill(adminDb));

  it('fills in totals, weighted and without self-ratings', async () => {
    await run();
    const learn = (await userStats('alice')).learn;
    expect(learn.builds).toBe(2);
    expect(learn.postScoreCount).toBe(2);
    expect(learn.postScoreWeight).toBe(1.5);
    expect(learn.postScoreAvg).toBe(4.3); // (0.5·60 + 1·100) / 1.5 = 86.7 → 4.3
  });

  it('moves the public phone to the seller’s private contact, never overwriting one', async () => {
    await run();
    expect((await adminDb.doc('posts/l1').get()).get('phone')).toBeUndefined();
    expect((await adminDb.doc('users/bob/private/contact').get()).get('phone')).toBe('+995555123456');
    expect((await adminDb.doc('posts/l2').get()).get('phone')).toBeUndefined();
    expect((await adminDb.doc('users/alice/private/contact').get()).get('phone')).toBe('+995511111111');
  });

  it('maps only exact place names to a region', async () => {
    await run();
    expect((await adminDb.doc('users/alice').get()).get('region')).toBe('tbilisi');
    expect((await adminDb.doc('users/bob').get()).get('region')).toBeUndefined();
  });

  it('is idempotent: a second run plans and changes nothing', async () => {
    await run();
    const second = await backfill.planBackfill(adminDb);
    expect(second.statChanges).toEqual([]);
    expect(second.phoneMoves).toEqual([]);
    expect(second.regions).toEqual([]);
    await backfill.applyBackfill(adminDb, second);
    expect((await userStats('alice')).learn.postScoreCount).toBe(2);
  });

  it('leaves votes ready for the live function: a re-rate after the backfill replaces, not adds', async () => {
    await run();
    await applyRating(adminDb, 'carol', 'p1', { utility: 20, skill: 20, vision: 20 });
    const learn = (await userStats('alice')).learn;
    expect(learn.postScoreCount).toBe(2);
    expect(learn.postScoreWeight).toBe(1.5);
  });

  it('feeds the last-12-months recompute', async () => {
    await run();
    await recent.recomputeRecent(adminDb);
    expect(await recentOf('alice', 'learn')).toMatchObject({ builds: 2, postScoreCount: 2 });
  });
});

describe('the CLI', () => {
  it('dry-run prints the diff and writes nothing', () => {
    const out = execFileSync('node', [resolve(__dirname, '../../scripts/backfill-reputation.mjs')], {
      env: { ...process.env, GCLOUD_PROJECT: 'demo-dronehub' },
      encoding: 'utf8',
    });
    expect(out).toContain('DRY RUN (nothing is written)');
    expect(out).toMatch(/alice: builds 0|alice: builds ∅ → 2/);
    expect(out).toContain('••••••••3456'); // phones are masked in the output
    expect(out).not.toContain('+995555123456');
  });
});

describe('regionForLocation', () => {
  it.each([['Tbilisi', 'tbilisi'], [' ბათუმი ', 'adjara'], ['Kutaisi.', 'imereti'], ['near Tbilisi', null], ['', null]])(
    '%s → %s', (input, expected) => expect(backfill.regionForLocation(input)).toBe(expected),
  );
});
