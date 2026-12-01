import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

type SharpFactory = (input?: unknown, opts?: unknown) => {
  jpeg: () => { withExif: (e: unknown) => { toBuffer: () => Promise<Buffer> } };
  metadata: () => Promise<{ exif?: Buffer; width?: number; height?: number; format?: string }>;
};
const sharp = functionsModule<SharpFactory>('node_modules/sharp');
const photos = functionsModule<{
  processImage: (b: Buffer) => Promise<{ data: Buffer; width: number; height: number }>;
  handleListingUpload: (db: unknown, bucket: unknown, o: { name: string; size?: number }) => Promise<string>;
}>('trade/photos.js');
const { getStorage } = functionsModule<{ getStorage: () => { bucket: (n: string) => Bucket } }>('node_modules/firebase-admin/lib/storage/index.js');

interface Bucket {
  name: string;
  file: (p: string) => { save: (d: Buffer, o?: object) => Promise<void>; exists: () => Promise<[boolean]>; download: () => Promise<[Buffer]> };
  getFiles: (o: { prefix: string }) => Promise<[{ name: string }[]]>;
}
const bucket = getStorage().bucket('demo-dronehub.appspot.com');

/** A 3000×2000 JPEG carrying a GPS position in its EXIF. */
const photoWithGps = () =>
  (sharp as unknown as (o: object) => ReturnType<SharpFactory>)({ create: { width: 3000, height: 2000, channels: 3, background: '#3366aa' } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'TestCam', Model: 'GPS-1' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 42/1 3600/100', GPSLongitudeRef: 'E', GPSLongitude: '44/1 47/1 0/1' },
    })
    .toBuffer();

/** True if an EXIF buffer holds a GPS IFD pointer (tag 0x8825), in either byte order. */
const hasGpsTag = (exif?: Buffer) => Boolean(exif) && (exif!.includes(Buffer.from([0x88, 0x25])) || exif!.includes(Buffer.from([0x25, 0x88])));

describe('processImage', () => {
  it('removes EXIF (GPS included), resizes to ≤1600 px and writes WebP', async () => {
    const input = await photoWithGps();
    const before = await sharp(input).metadata();
    expect(hasGpsTag(before.exif)).toBe(true); // the fixture really has GPS

    const out = await photos.processImage(input);
    const after = await sharp(out.data).metadata();
    expect(after.format).toBe('webp');
    expect(after.exif).toBeUndefined();
    expect(Math.max(after.width ?? 0, after.height ?? 0)).toBe(1600);
    expect(out.data.includes(Buffer.from('TestCam'))).toBe(false);
  });

  it('rejects something that is not an image', async () => {
    await expect(photos.processImage(Buffer.from('<script>alert(1)</script>'))).rejects.toThrow();
  });
});

describe('onListingPhotoUploaded', () => {
  beforeEach(async () => {
    await clearEmulator();
    await adminDb.doc('listings/l1').set({ sellerUid: 'seller', status: 'draft', photos: [] });
  });

  const upload = async (path: string, data: Buffer) => {
    await bucket.file(path).save(data, { contentType: 'image/jpeg', resumable: false });
    return photos.handleListingUpload(adminDb, bucket, { name: path, size: data.length });
  };

  it('publishes a clean WebP, links it to the listing and deletes the original', async () => {
    const path = 'listing-uploads/seller/l1/IMG_0001.jpg';
    expect(await upload(path, await photoWithGps())).toBe('added');
    expect((await bucket.file(path).exists())[0]).toBe(false);
    const [files] = await bucket.getFiles({ prefix: 'listings/seller/l1/' });
    expect(files).toHaveLength(1);
    const [stored] = await bucket.file(files[0].name).download();
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    const l = (await adminDb.doc('listings/l1').get()).data() ?? {};
    expect(l.photos).toHaveLength(1);
    expect(l.photos[0]).toContain(encodeURIComponent(files[0].name));
  });

  it("refuses someone else's listing and still deletes the upload", async () => {
    const path = 'listing-uploads/mallory/l1/x.jpg';
    expect(await upload(path, await photoWithGps())).toBe('rejected');
    expect((await bucket.file(path).exists())[0]).toBe(false);
    expect((await adminDb.doc('listings/l1').get()).get('photos')).toEqual([]);
  });

  it('stops at 8 photos', async () => {
    await adminDb.doc('listings/l1').update({ photos: Array(8).fill('https://x/y.webp') });
    expect(await upload('listing-uploads/seller/l1/9.jpg', await photoWithGps())).toBe('full');
  });

  it('a non-image upload is dropped', async () => {
    expect(await upload('listing-uploads/seller/l1/evil.jpg', Buffer.from('<svg onload=alert(1)>'))).toBe('rejected');
  });
});
