import { beforeEach, describe, expect, it } from 'vitest';
import { geohashForLocation } from 'geofire-common';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

interface MigrateModule {
  planMigration: (db: unknown) => Promise<{ spotPlans: unknown[]; eventPlans: unknown[] }>;
  applyMigration: (db: unknown, plan: unknown) => Promise<{ ops: number }>;
}
const { planMigration, applyMigration } = functionsModule<MigrateModule>('fly/migrate.js');
const { Timestamp } = functionsModule<{ Timestamp: { fromMillis: (ms: number) => { toMillis: () => number } } }>(
  'node_modules/firebase-admin/lib/firestore/index.js',
);

const migrate = async () => applyMigration(adminDb, await planMigration(adminDb));
const data = async (path: string) => (await adminDb.doc(path).get()).data() ?? {};

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    // The two shapes found in production: one with status, one without.
    adminDb.doc('spots/a').set({ name: 'Bando A', type: 'bando', types: ['bando'], status: 'open', lat: 41.7, lng: 44.8,
      desc: 'old text', image: 'https://x/a.jpg', author: 'Dimitri', authorId: 'u1' }),
    adminDb.doc('spots/b').set({ name: 'Bando B', type: 'bando', lat: 41.71, lng: 44.81, description: 'new text', authorId: 'u1' }),
    adminDb.doc('spots/c').set({ name: 'Racing', type: 'racing', types: ['racing', 'freestyle'], status: 'closed', lat: 42, lng: 43, authorId: 'u2' }),
  ]);
});

describe('FLY migration', () => {
  it('dry run plans every legacy pin and writes nothing', async () => {
    const plan = await planMigration(adminDb);
    expect(plan.spotPlans).toHaveLength(3);
    expect((await data('spots/a')).moderationStatus).toBeUndefined();
  });

  it('maps the old fields to the new model', async () => {
    await migrate();
    const a = await data('spots/a');
    expect(a).toMatchObject({
      type: 'bando', disciplines: [], hazards: [], permission: 'ask-owner', access: 'open', visibility: 'public',
      moderationStatus: 'approved', photos: ['https://x/a.jpg'], description: 'old text', authorId: 'u1',
      geohash: geohashForLocation([41.7, 44.8], 10),
    });
    for (const legacy of ['types', 'status', 'desc', 'image', 'author']) expect(a).not.toHaveProperty(legacy);
    expect(await data('spots/b')).toMatchObject({ description: 'new text', access: 'open', photos: [] });
    expect(await data('spots/c')).toMatchObject({ type: 'track', disciplines: ['racing', 'freestyle'], access: 'closed', permission: 'unknown' });
  });

  it('is a no-op the second time', async () => {
    await migrate();
    const plan = await planMigration(adminDb);
    expect(plan.spotPlans).toHaveLength(0);
    expect((await applyMigration(adminDb, plan)).ops).toBe(0);
  });

  it('events: durationMin → endsAt, old RSVP statuses, counters', async () => {
    const start = Date.UTC(2026, 11, 6, 6, 0);
    await adminDb.doc('events/e1').set({ hostUid: 'h', title: 'old', spotId: 'a', startsAt: Timestamp.fromMillis(start), durationMin: 90, status: 'scheduled' });
    await Promise.all([
      adminDb.doc('events/e1/rsvps/p1').set({ status: 'going' }),
      adminDb.doc('events/e1/rsvps/p2').set({ status: 'maybe' }),
      adminDb.doc('events/e1/rsvps/p3').set({ status: 'declined', checkedIn: true }),
    ]);
    await migrate();
    const e = await data('events/e1');
    expect((e.endsAt as { toMillis: () => number }).toMillis()).toBe(start + 90 * 60_000);
    expect(e).toMatchObject({ level: 'all', goingCount: 2, checkInCount: 1 });
    expect(e).not.toHaveProperty('durationMin');
    expect((await data('events/e1/rsvps/p2')).status).toBe('cancelled');
  });
});
