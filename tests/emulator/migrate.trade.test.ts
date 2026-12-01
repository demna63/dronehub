import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

type SharpFactory = (input?: unknown) => {
  jpeg: () => { withExif: (e: unknown) => { toBuffer: () => Promise<Buffer> } };
  metadata: () => Promise<{ exif?: Buffer; width?: number; format?: string }>;
};
const sharp = functionsModule<SharpFactory>('node_modules/sharp');
const migrate = functionsModule<{
  planMigration: (db: unknown) => Promise<{ total: number; plans: Array<{ id: string; after: Record<string, unknown>; photoPath: string | null }>; skipped: { alreadyMigrated: number; noOwner: number } }>;
  applyMigration: (db: unknown, bucket: unknown, plan: unknown) => Promise<Array<{ id: string; created: boolean; photo: boolean }>>;
  storagePathOf: (u: unknown) => string | null;
  wholeGel: (p: unknown) => number;
}>('trade/migrate.js');
const { getStorage } = functionsModule<{ getStorage: () => { bucket: (n: string) => Bucket } }>('node_modules/firebase-admin/lib/storage/index.js');
interface Bucket {
  name: string;
  file: (p: string) => { save: (d: Buffer, o?: object) => Promise<void>; download: () => Promise<[Buffer]> };
}
const bucket = getStorage().bucket('demo-dronehub.appspot.com');

const gpsJpeg = () => (sharp as unknown as (o: object) => ReturnType<SharpFactory>)({ create: { width: 2400, height: 1600, channels: 3, background: '#aa3366' } })
  .jpeg()
  .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 42/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '44/1 47/1 0/1' } })
  .toBuffer();

const url = (path: string) => `https://firebasestorage.googleapis.com/v0/b/demo-dronehub.appspot.com/o/${encodeURIComponent(path)}?alt=media&token=t`;

beforeEach(async () => {
  await clearEmulator();
  await bucket.file('market/old1.jpg').save(await gpsJpeg(), { contentType: 'image/jpeg' });
  await Promise.all([
    adminDb.doc('posts/p1').set({ category: 'marketplace', authorId: 'bob', title: 'Mavic 3', content: 'used <b>ok</b>', price: '1499.6', condition: 'used', brand: 'DJI', image: url('market/old1.jpg') }),
    adminDb.doc('posts/p2').set({ category: 'marketplace', authorId: 'alice', title: 'Goggles', price: 'n/a', condition: 'Good', image: '' }),
    adminDb.doc('posts/p3').set({ category: 'marketplace', title: 'orphan' }),
    adminDb.doc('posts/p4').set({ category: 'fpv', authorId: 'bob', title: 'not a listing' }),
  ]);
});

describe('legacy marketplace posts → draft listings', () => {
  it('dry run plans without writing', async () => {
    const plan = await migrate.planMigration(adminDb);
    expect(plan.total).toBe(3);
    expect(plan.skipped).toEqual({ alreadyMigrated: 0, noOwner: 1 });
    expect(plan.plans.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect((await adminDb.collection('listings').get()).size).toBe(0);
  });

  it('apply: drafts with whole-GEL price, empty category, re-encoded photo; re-run is a no-op', async () => {
    const results = await migrate.applyMigration(adminDb, bucket, await migrate.planMigration(adminDb));
    expect(results).toEqual(expect.arrayContaining([{ id: 'p1', created: true, photo: true }, { id: 'p2', created: true, photo: false }]));

    const l1 = (await adminDb.doc('listings/p1').get()).data()!;
    expect(l1).toMatchObject({ sellerUid: 'bob', status: 'draft', price: 1500, category: '', condition: 'used', brand: 'DJI', legacyPostId: 'p1', region: '' });
    expect(l1.photos).toHaveLength(1);
    const [webp] = await bucket.file(l1.photoPaths[0]).download();
    const meta = await sharp(webp).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
    expect(meta.width).toBeLessThanOrEqual(1600);

    const l2 = (await adminDb.doc('listings/p2').get()).data()!;
    expect(l2).toMatchObject({ price: 0, condition: '', photos: [] });
    expect((await adminDb.doc('posts/p1').get()).get('migratedToListing')).toBe('p1');

    const again = await migrate.planMigration(adminDb);
    expect(again.plans).toHaveLength(0);
    expect(again.skipped.alreadyMigrated).toBe(2);
  });

  it('helpers', () => {
    expect(migrate.storagePathOf(url('market/a b.jpg'))).toBe('market/a b.jpg');
    expect(migrate.storagePathOf('https://example.com/x.jpg')).toBeNull();
    expect(migrate.wholeGel('12.5')).toBe(13);
    expect(migrate.wholeGel(-5)).toBe(0);
  });
});
