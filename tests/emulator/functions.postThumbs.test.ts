import { beforeEach, describe, expect, it } from 'vitest';
import { clearEmulator, functionsModule } from './adminEnv';

type SharpInstance = {
  jpeg: () => { toBuffer: () => Promise<Buffer> };
  metadata: () => Promise<{ width?: number; height?: number; format?: string }>;
};
const sharp = functionsModule<(input: unknown) => SharpInstance>('node_modules/sharp');
const postThumbs = functionsModule<{
  THUMB: { width: number; height: number };
  handlePostImage: (bucket: unknown, o: { name: string; contentType?: string; size?: number }) => Promise<string>;
}>('postThumbs.js');
const { getStorage } = functionsModule<{ getStorage: () => { bucket: (n: string) => Bucket } }>('node_modules/firebase-admin/lib/storage/index.js');

interface Bucket {
  file: (p: string) => {
    save: (d: Buffer, o?: object) => Promise<void>;
    exists: () => Promise<[boolean]>;
    download: () => Promise<[Buffer]>;
    getMetadata: () => Promise<[{ contentType?: string; cacheControl?: string }]>;
  };
}
const bucket = getStorage().bucket('demo-dronehub.appspot.com');

/** A 2240×1709 JPEG, the size of a typical news photo in the feed. */
const newsPhoto = () =>
  sharp({ create: { width: 2240, height: 1709, channels: 3, background: '#335577' } }).jpeg().toBuffer();

const upload = async (name: string, data: Buffer, contentType = 'image/jpeg') => {
  await bucket.file(name).save(data, { contentType, resumable: false });
  return postThumbs.handlePostImage(bucket, { name, contentType, size: data.length });
};

describe('onPostImageUploaded', () => {
  beforeEach(async () => {
    await clearEmulator();
  });

  it('writes a 240×176 WebP beside the original and keeps the original', async () => {
    const original = await newsPhoto();
    expect(await upload('posts/1798093870175_bvlos.jpg', original)).toBe('written');

    const thumbFile = bucket.file('posts/thumbs/1798093870175_bvlos.jpg.webp');
    const [thumb] = await thumbFile.download();
    const meta = await sharp(thumb).metadata();
    expect(meta.format).toBe('webp');
    expect([meta.width, meta.height]).toEqual([postThumbs.THUMB.width, postThumbs.THUMB.height]);
    expect(thumb.length).toBeLessThan(original.length / 10);

    const [stored] = await thumbFile.getMetadata();
    expect(stored.contentType).toBe('image/webp');
    expect(stored.cacheControl).toContain('immutable');
    expect((await bucket.file('posts/1798093870175_bvlos.jpg').exists())[0]).toBe(true);
  });

  it('never thumbnails a thumbnail or anything outside posts/', async () => {
    const photo = await newsPhoto();
    expect(await upload('posts/thumbs/a.jpg.webp', photo, 'image/webp')).toBe('ignored');
    expect(await upload('market/a.jpg', photo)).toBe('ignored');
    expect((await bucket.file('posts/thumbs/a.jpg.webp.webp').exists())[0]).toBe(false);
  });

  it('skips a non-image object', async () => {
    expect(await upload('posts/notes.txt', Buffer.from('hello'), 'text/plain')).toBe('skipped');
    expect((await bucket.file('posts/thumbs/notes.txt.webp').exists())[0]).toBe(false);
  });

  it('rejects bytes that only claim to be an image', async () => {
    await expect(upload('posts/evil.jpg', Buffer.from('<svg onload=alert(1)>'))).rejects.toThrow();
    expect((await bucket.file('posts/thumbs/evil.jpg.webp').exists())[0]).toBe(false);
  });
});
