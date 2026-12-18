/**
 * Per-post link previews for an SPA.
 *
 * Facebook, Telegram, Slack and X do not run JavaScript, so every
 * `/post/:id` link used to unfurl with the site-wide <title> and og:* tags
 * baked into index.html. Hosting rewrites `/post/**` to the `postMeta`
 * function, which serves that same shell with the post's own title,
 * description, image and canonical URL written into <head>. The SPA then
 * boots exactly as before; PageMeta keeps the tags in sync client-side.
 *
 * Posts that existed at build time never reach this function: build/seoPrerender.ts
 * writes them as static post/<id>/index.html, and Hosting serves a static file
 * before any rewrite. This covers posts created since the last deploy and
 * unknown ids, which get a real 404 instead of the app shell's 200.
 *
 * Pure string functions only — the request handler lives in index.js — so
 * this can be unit-tested without the Functions runtime.
 */

const { postJsonLd, jsonLdScript, bodyHtml, postNav, fillRoot, addToHead } = require('./postSeo');

const SITE = 'https://dronehub.ge';

/** `2026-03-20` from a Date, Timestamp-converted Date or ISO string; '' if none. */
const isoDate = (value) => {
  const date = value instanceof Date ? value : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : '';
};
const BASE_TITLE = 'DroneHub Georgia';
const DESCRIPTION_MAX = 160;
const TITLE_MAX = 60;
const UNTITLED_POST_MAX = 60;

/** `<link rel="alternate" hreflang>` — the template home page's language set. */
const ALTERNATE_LINKS = /\s*<link\s+rel="alternate"\s+hreflang="[^"]*"\s+href="[^"]*"\s*\/?>/g;

/**
 * Language and post id of a `/post/<id>` or `/en/post/<id>` request path.
 * A malformed %-escape is simply not a post id.
 * @param {string} path
 * @returns {{ language: 'ka' | 'en', postId: string }}
 */
const parsePostPath = (path) => {
  const segments = String(path || '').split('/');
  const language = segments[1] === 'en' ? 'en' : 'ka';
  const raw = segments[language === 'en' ? 3 : 2] || '';
  try {
    return { language, postId: decodeURIComponent(raw) };
  } catch {
    return { language, postId: '' };
  }
};

/**
 * The shell to fill for `language`: the prerendered home page of that
 * language, so `<html lang>`, og:locale and the boot language are right
 * before any script runs.
 */
const shellPath = (language) => (language === 'en' ? '/en/index.html' : '/index.html');

/** Firestore auto-ids; anything else cannot be a post and skips the lookup. */
const POST_ID = /^[A-Za-z0-9]{1,128}$/;

/**
 * Hosts whose own index.html may be used as the template. The shell must come
 * from the host being served: a preview channel's asset hashes differ from
 * production's, so a production shell would load nothing there. Anything not
 * listed falls back to production, which also keeps the fetch off arbitrary
 * hosts named in a forged X-Forwarded-Host.
 */
const ALLOWED_HOST = /^(?:www\.)?dronehub\.ge$|^dronehubgeorgia-a7bd5(?:--[a-z0-9-]+)?\.(?:web\.app|firebaseapp\.com)$/;

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const templateHost = (forwardedHost) => {
  const host = String(forwardedHost || '').split(',')[0].trim().toLowerCase();
  return ALLOWED_HOST.test(host) ? host : 'dronehub.ge';
};

/** Same rule as `summarize` in src/utils/routeMeta.ts, counted in code points. */
const summarize = (content, max = DESCRIPTION_MAX) => {
  const chars = Array.from(String(content || '').replace(/\s+/g, ' ').trim());
  if (chars.length <= max) return chars.join('');
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`;
};

const pageTitle = (title) => {
  if (title === BASE_TITLE) return title;
  const full = `${title} | ${BASE_TITLE}`;
  return Array.from(full).length <= TITLE_MAX ? full : title;
};

/** Only absolute https images: crawlers resolve nothing else reliably. */
const httpsUrl = (value) => (typeof value === 'string' && /^https:\/\/\S+$/.test(value) ? value : null);

/**
 * Replaces the `content` of one `<meta name|property="key">` tag. A tag the
 * template does not carry is left absent rather than invented, so a change to
 * index.html can never produce duplicate tags.
 */
const setMeta = (html, key, value) => {
  const pattern = new RegExp(`(<meta\\s+(?:name|property)="${key.replace(/[.:]/g, '\\$&')}"\\s+content=")[^"]*(")`);
  return html.replace(pattern, (_, head, tail) => `${head}${escapeHtml(value)}${tail}`);
};

const removeMeta = (html, key) => {
  const pattern = new RegExp(`\\s*<meta\\s+(?:name|property)="${key.replace(/[.:]/g, '\\$&')}"[^>]*>`);
  return html.replace(pattern, '');
};

/** Posts on each side of a function-rendered post that it links to. */
const NEIGHBOURS_EACH_SIDE = 3;
/** Latest posts every function-rendered post also links to. */
const LATEST_LINKED = 6;

/**
 * The "more posts" list of a post created since the last deploy.
 *
 * Its neighbours in time come first. Prerendered pages are frozen at build
 * time, so they never link to a post published after the deploy; when such
 * posts linked only to the few latest ones, every post older than those had
 * no incoming internal link at all (Ahrefs' 2026-12-17 crawl: 7 orphan
 * pages, all news posts from the two days after the Dec 14 deploy, a number
 * that grows each day until the next deploy). Linking each post to the posts
 * just before and after it chains every post since the deploy together, so
 * each one is linked from its neighbours; the latest posts follow, so a
 * crawler that lands on an old post still reaches the newest.
 *
 * @param {{ newer?: Array<{ id: string }>, older?: Array<{ id: string }>, latest?: Array<{ id: string }> }} lists
 *   `newer` oldest first (as queried, ascending), `older` and `latest` newest first.
 * @param {string} postId the post being rendered; never linked to itself.
 * @returns {Array<{ id: string }>} newer neighbours, older neighbours (each newest first), then up to
 *   LATEST_LINKED latest posts not already listed.
 */
const linkedPosts = ({ newer = [], older = [], latest = [] } = {}, postId = '') => {
  const seen = new Set([postId]);
  const take = (list) =>
    list.filter((post) => {
      if (!post || !post.id || seen.has(post.id)) return false;
      seen.add(post.id);
      return true;
    });
  const around = [...take([...newer].reverse()), ...take(older)];
  return [...around, ...take(latest).slice(0, LATEST_LINKED)];
};

/**
 * @param {string} template index.html as served by Hosting.
 * @param {string} postId
 * @param {{ title?: string, content?: string, image?: string, imageWidth?: number, imageHeight?: number } | null} post
 *   null when the post does not exist.
 * @param {{ others?: Array<{ id: string, title?: string, content?: string }>, language?: 'ka' | 'en' }} [options]
 *   `others`: recent posts to link to from the body, so a post created since
 *   the last deploy is not a dead end in raw HTML either.
 * @returns {string}
 */
const renderPostShell = (template, postId, post, { others = [], language = 'ka' } = {}) => {
  // One URL per post, the Georgian one, from either language: a post is its
  // author's text, not a translation (hasLanguageAlternates in routeMeta.ts).
  const url = `${SITE}/post/${encodeURIComponent(postId)}`;
  // The template is a prerendered home page; its hreflang set describes the
  // home page, and a post has none.
  let html = template.replace(ALTERNATE_LINKS, '');

  if (!post) {
    // Real 404 status is set by the caller; noindex matches what NotFound sets
    // client-side. The template is the prerendered homepage, so its canonical
    // is dropped too — the same as app-shell.html, which claims none.
    html = html.replace(/\s*<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/, '');
    // Nor may it keep the home page's prerendered body.
    html = fillRoot(html, '');
    return setMeta(html, 'robots', 'noindex, follow');
  }

  // Same rules as resolveRouteMeta/pageTitle in src/utils/routeMeta.ts (a
  // test pins them together): an untitled post is named after its body, and
  // the site suffix is dropped when the pair would exceed TITLE_MAX.
  const rawTitle = String(post.title || '').trim();
  const title = rawTitle || summarize(post.content, UNTITLED_POST_MAX) || BASE_TITLE;
  const fullTitle = pageTitle(title);
  const description = summarize(post.content);
  const image = httpsUrl(post.image);

  html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(fullTitle)}</title>`);
  html = html.replace(/(<link\s+rel="canonical"\s+href=")[^"]*(")/, `$1${escapeHtml(url)}$2`);

  // Full title everywhere, matching build/seoPrerender.ts for prerendered posts.
  html = setMeta(html, 'og:title', fullTitle);
  html = setMeta(html, 'twitter:title', fullTitle);
  html = setMeta(html, 'og:type', 'article');
  html = setMeta(html, 'og:url', url);
  if (description) {
    html = setMeta(html, 'description', description);
    html = setMeta(html, 'og:description', description);
    html = setMeta(html, 'twitter:description', description);
  }

  if (image) {
    html = setMeta(html, 'og:image', image);
    html = setMeta(html, 'twitter:image', image);
    // The template's 1200×630 describes the default card, not this image.
    if (Number.isFinite(post.imageWidth) && Number.isFinite(post.imageHeight)) {
      html = setMeta(html, 'og:image:width', String(post.imageWidth));
      html = setMeta(html, 'og:image:height', String(post.imageHeight));
    } else {
      html = removeMeta(html, 'og:image:width');
      html = removeMeta(html, 'og:image:height');
    }
  }

  // Structured data and crawler-readable body, shared with the prerender.
  html = addToHead(html, jsonLdScript(postJsonLd(post, postId, title)));
  html = fillRoot(
    html,
    bodyHtml({
      heading: title,
      lead: [post.author, isoDate(post.createdAt)].filter(Boolean).join(' · '),
      body: post.content,
      nav: postNav(post, others.filter((other) => other && other.id !== postId), language),
    }),
  );

  return html;
};

module.exports = { POST_ID, NEIGHBOURS_EACH_SIDE, LATEST_LINKED, linkedPosts, renderPostShell, templateHost, escapeHtml, summarize, pageTitle, parsePostPath, shellPath };
