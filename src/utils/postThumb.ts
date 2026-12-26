/**
 * The feed thumbnail URL for a post image.
 *
 * `onPostImageUploaded` (functions/postThumbs.js) writes a 240×176 WebP for every
 * posts/{name} upload at posts/thumbs/{name}.webp. The path depends only on the
 * original's name, so it is derived here instead of being stored on the post.
 * Thumbs are public-read (storage.rules), so the URL needs no download token.
 *
 * Returns null for anything that is not a top-level post image in Firebase
 * Storage (external URLs, listing photos, data: URIs): those render as before.
 * `postThumb.test.ts` keeps THUMB_PREFIX and the naming in step with the
 * functions module.
 */
export const THUMB_PREFIX = 'posts/thumbs/';

const STORAGE_HOST = 'firebasestorage.googleapis.com';
const OBJECT_PATH = /^\/v0\/b\/([^/]+)\/o\/([^/]+)$/;
const POST_IMAGE = /^posts\/([^/]+)$/;

export const postThumbUrl = (imageUrl: string | null | undefined): string | null => {
  if (!imageUrl) return null;
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== STORAGE_HOST) return null;

  const m = OBJECT_PATH.exec(url.pathname);
  if (!m) return null;
  let objectName: string;
  try {
    objectName = decodeURIComponent(m[2]);
  } catch {
    return null;
  }
  const post = POST_IMAGE.exec(objectName);
  if (!post) return null;

  return `https://${STORAGE_HOST}/v0/b/${m[1]}/o/${encodeURIComponent(`${THUMB_PREFIX}${post[1]}.webp`)}?alt=media`;
};
