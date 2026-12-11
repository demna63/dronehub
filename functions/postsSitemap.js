/**
 * Live sitemap of posts, served at /sitemap-posts.xml.
 *
 * `sitemap.xml` is written at build time (generate-sitemap.mjs), so a post
 * published after the last deploy — every news-agent post, most days — was
 * missing from it until the next deploy, and search engines could only find
 * it by crawling. This list is read from Firestore on request (cached an hour
 * at the CDN), so a new post is listed within the hour. robots.txt names both
 * sitemaps; a URL listed in both is fine.
 *
 * Pure string functions only — the request handler lives in index.js — so
 * this can be unit-tested without the Functions runtime.
 */

const SITE = 'https://dronehub.ge';
/** sitemaps.org limit per file; far above today's post count. */
const MAX_URLS = 50000;

const xmlEscape = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** `2026-12-11T08:00:00.000Z` from a Date or ISO string; null if none. */
const isoOrNull = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/**
 * Same rule as generate-sitemap.mjs and postMeta: a document with neither
 * title nor content is not a post (rating fields left behind by a deleted one).
 */
const isRealPost = (post) =>
  Boolean(String((post && post.title) || '').trim() || String((post && post.content) || '').trim());

/**
 * @param {Array<{ id: string, title?: string, content?: string, image?: string, updatedAt?: Date | string | null }>} posts
 * @param {RegExp} postId ids postMeta can answer; anything else would 404.
 * @returns {string} urlset XML
 */
const renderPostsSitemap = (posts, postId) => {
  const urls = (posts || [])
    .filter((post) => post && postId.test(String(post.id)) && isRealPost(post))
    .slice(0, MAX_URLS)
    .map((post) => {
      const lastmod = isoOrNull(post.updatedAt);
      const image = typeof post.image === 'string' && /^https:\/\/\S+$/.test(post.image) ? post.image : null;
      return (
        '<url>' +
        `<loc>${SITE}/post/${encodeURIComponent(post.id)}</loc>` +
        (lastmod ? `<lastmod>${lastmod}</lastmod>` : '') +
        '<changefreq>weekly</changefreq><priority>0.6</priority>' +
        (image ? `<image:image><image:loc>${xmlEscape(image)}</image:loc></image:image>` : '') +
        '</url>'
      );
    });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">' +
    urls.join('') +
    '</urlset>\n'
  );
};

module.exports = { renderPostsSitemap, xmlEscape, isRealPost, MAX_URLS };
