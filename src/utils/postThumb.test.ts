import { describe, expect, it } from 'vitest';
// CommonJS module from the Cloud Functions source; the functions package has no
// test runner of its own. Only the pure path helpers are used, so sharp is not loaded.
import postThumbs from '../../functions/postThumbs.js';
import { THUMB_PREFIX, postThumbUrl } from './postThumb';

const functionsSide = postThumbs as { THUMB_PREFIX: string; thumbPathFor: (name: string) => string | null };

const BUCKET = 'dronehubgeorgia-a7bd5.firebasestorage.app';
const original = (name: string) =>
  `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(name)}?alt=media&token=0663cde1`;

describe('postThumbUrl', () => {
  it('points a post image at its WebP thumb, without a token', () => {
    expect(postThumbUrl(original('posts/1798093870175_bvlos.jpg'))).toBe(
      `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/posts%2Fthumbs%2F1798093870175_bvlos.jpg.webp?alt=media`,
    );
  });

  it('keeps spaces and unicode in the name encoded once', () => {
    const url = postThumbUrl(original('posts/1798_დრონი 1.webp'));
    expect(url).not.toBeNull();
    expect(decodeURIComponent(new URL(url as string).pathname.split('/o/')[1])).toBe('posts/thumbs/1798_დრონი 1.webp.webp');
  });

  it('leaves everything that is not a top-level post image alone', () => {
    expect(postThumbUrl(undefined)).toBeNull();
    expect(postThumbUrl('')).toBeNull();
    expect(postThumbUrl('not a url')).toBeNull();
    expect(postThumbUrl('https://example.com/posts%2Fa.jpg')).toBeNull();
    expect(postThumbUrl('http://firebasestorage.googleapis.com/v0/b/x/o/posts%2Fa.jpg')).toBeNull();
    expect(postThumbUrl(original('market/a.jpg'))).toBeNull();
    expect(postThumbUrl(original('posts/thumbs/a.jpg.webp'))).toBeNull();
    expect(postThumbUrl('data:image/png;base64,AAAA')).toBeNull();
  });

  it('matches the path the thumbnail function writes', () => {
    expect(THUMB_PREFIX).toBe(functionsSide.THUMB_PREFIX);
    for (const name of ['posts/1798093870175_bvlos.jpg', 'posts/1798_დრონი 1.webp']) {
      const url = new URL(postThumbUrl(original(name)) as string);
      expect(decodeURIComponent(url.pathname.split('/o/')[1])).toBe(functionsSide.thumbPathFor(name));
    }
    expect(functionsSide.thumbPathFor('posts/thumbs/a.jpg.webp')).toBeNull();
  });
});
