import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

interface MigrateModule {
  planMigration: (db: unknown) => Promise<{ plans: { id: string; counts: boolean }[]; skipped: Record<string, number> }>;
  applyMigration: (db: unknown, plan: unknown) => Promise<{ id: string; counter: string }[]>;
}
const { planMigration, applyMigration } = functionsModule<MigrateModule>('learn/migrate.js');
const migrate = async () => applyMigration(adminDb, await planMigration(adminDb));
const data = async (path: string) => (await adminDb.doc(path).get()).data() ?? {};

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/alice').set({ id: 'alice' }),
    adminDb.doc('users/bob').set({ id: 'bob', stats: { learn: { builds: 1 } } }),
    // Full old build, written with authorId (never counted by the old trigger).
    adminDb.doc('droneBuilds/full').set({ authorId: 'alice', name: ' Apex  5 ', frame: 'ImpulseRC Apex', motors: 'T-Motor F60', fc_esc: 'SpeedyBee F405', vtx: 'Rush', camera: '', image: 'https://x/1.jpg', status: 'flying' }),
    // Counted by the old trigger, but only two parts: the migration releases it.
    adminDb.doc('droneBuilds/thin').set({ userId: 'bob', name: 'Whoop', frame: 'Mobula', motors: '0802', image: 'https://x/2.jpg' }),
    adminDb.doc('reputationLedger/build_thin').set({ kind: 'build', uid: 'bob', pillar: 'learn', sourceId: 'thin' }),
    adminDb.doc('droneBuilds/orphan').set({ name: 'no owner' }),
  ]);
});

describe('LEARN migration', () => {
  it('dry run plans without writing', async () => {
    const plan = await planMigration(adminDb);
    expect(plan.plans.map((p) => [p.id, p.counts])).toEqual([['full', true], ['thin', false]]);
    expect(plan.skipped).toEqual({ alreadyMigrated: 0, noOwner: 1 });
    expect((await adminDb.doc('builds/full').get()).exists).toBe(false);
  });

  it('maps the old fields and keeps the id', async () => {
    await migrate();
    expect(await data('builds/full')).toMatchObject({
      ownerUid: 'alice', title: 'Apex 5', lang: 'ka', status: 'published', visibility: 'public', photos: ['https://x/1.jpg'],
      parts: [
        { category: 'frame', brand: '', model: 'ImpulseRC Apex' }, { category: 'motors', brand: '', model: 'T-Motor F60' },
        { category: 'fc', brand: '', model: 'SpeedyBee F405' }, { category: 'vtx', brand: '', model: 'Rush' },
      ],
    });
    expect((await adminDb.doc('droneBuilds/full').get()).exists).toBe(true); // left for rollback
  });

  it('reconciles the counter with the new rule', async () => {
    const results = await migrate();
    expect(results).toEqual([{ id: 'full', counter: 'counted' }, { id: 'thin', counter: 'uncounted' }]);
    expect((await userStats('alice')).learn.builds).toBe(1);
    expect((await userStats('bob')).learn.builds).toBe(0);
  });

  it('is a no-op the second time', async () => {
    await migrate();
    const plan = await planMigration(adminDb);
    expect(plan.plans).toHaveLength(0);
    expect(plan.skipped.alreadyMigrated).toBe(2);
    expect(await applyMigration(adminDb, plan)).toEqual([]);
  });
});
