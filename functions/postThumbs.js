/**
 * Feed thumbnails for post images.
 *
 * The feed shows a post's image at 120×88 CSS px (84×64 on phones), but used to
 * load the original upload — 1–2 MB of 2000 px photos on every home page view.
 * When an image lands at posts/{name}, this writes a small WebP beside it at
 * posts/thumbs/{name}.webp. The path is derived from the original's name alone,
 * so the browser can compute it without a Firestore field and without waiting for
 * this trigger (src/utils/postThumb.ts mirrors THUMB_PREFIX/thumbPathFor; a test
 * keeps them in step). Until a thumb exists the browser falls back to the original.
 *
 * Thumbs are public-read and server-written only (storage.rules); the original is
 * left untouched, since posts, og:image and the sitemap all link to it.
 */

/** Only top-level post images: the feed's source files, never a thumb itself. */
const POST_IMAGE = /^posts\/([^/]+)$/;
const THUMB_PREFIX = 'posts/thumbs/';

/**
 * 2× the largest CSS box the feed draws (sm:w-[120px] sm:h-[88px]); `cover`
 * crops from the centre exactly like the img's `object-cover`.
 */
const THUMB = Object.freeze({ width: 240, height: 176, quality: 72 });

/** Originals above this are skipped: storage.rules caps uploads at 10 MB. */
const MAX_SOURCE_BYTES = 15 * 1024 * 1024;

/** posts/{name} → posts/thumbs/{name}.webp, or null for any other path. */
const thumbPathFor = (objectName) => {
  const m = POST_IMAGE.exec(objectName || '');
  return m ? `${THUMB_PREFIX}${m[1]}.webp` : null;
};

/** Any image buffer → a metadata-free WebP thumbnail. */
const makeThumb = async (input) => {
  // Required lazily: the SPA's test run imports this module's path helpers
  // without installing the functions package (where sharp lives).
  const sharp = require('sharp');
  return sharp(input, { failOn: 'error', limitInputPixels: 80_000_000 })
    .rotate()
    .resize({ width: THUMB.width, height: THUMB.height, fit: 'cover', position: 'centre' })
    .webp({ quality: THUMB.quality })
    .toBuffer();
};

/**
 * Writes the thumbnail for one finalized object. Idempotent: a re-delivered
 * event or a backfill run simply overwrites the same path with the same bytes.
 *
 * @returns {Promise<'ignored' | 'skipped' | 'written'>}
 */
const handlePostImage = async (bucket, object) => {
  const target = thumbPathFor(object.name);
  if (!target) return 'ignored';
  if (!String(object.contentType || '').startsWith('image/')) return 'skipped';
  if (Number(object.size || 0) > MAX_SOURCE_BYTES) return 'skipped';

  const [source] = await bucket.file(object.name).download();
  const thumb = await makeThumb(source);
  await bucket.file(target).save(thumb, {
    resumable: false,
    contentType: 'image/webp',
    metadata: {
      // The name is unique per upload (create-only `${Date.now()}_name` paths),
      // so the bytes behind a thumb URL never change.
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });
  return 'written';
};

module.exports = { POST_IMAGE, THUMB_PREFIX, THUMB, MAX_SOURCE_BYTES, thumbPathFor, makeThumb, handlePostImage };
