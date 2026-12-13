/**
 * What a crawler sees of a post before any JavaScript runs.
 *
 * Shared by build/seoPrerender.ts (posts that exist at build time) and
 * postMeta (posts created since): one implementation, so a post's raw HTML
 * is the same whichever path served it.
 *
 * - `postJsonLd`: a member's post is a schema.org DiscussionForumPosting —
 *   headline, body, author, dates, image, comment count — which Google uses
 *   for forum/community result features. A news-agent post (see newsPost.js)
 *   is a NewsArticle instead: it is the site's own reporting, not a member's
 *   discussion, so it names DroneHub Georgia as publisher and the original
 *   report as `isBasedOn`. Before that split, Ahrefs' 2026-12-12 crawl listed
 *   350 article pages "missing Article schema", 239 of them news posts.
 * - `bodyHtml`: an <h1> and the opening text, placed inside #root. The SPA
 *   mounts with createRoot (not hydrate), which replaces it on first render;
 *   until then crawlers that don't execute JS (Bing's first pass, AI crawlers,
 *   link unfurlers) read the page instead of an empty <div>.
 * - `navHtml` / `postNav`: plain `<a href>` lists in that body. Without them
 *   every prerendered page was a dead end in raw HTML: Ahrefs' 2026-12-10 crawl
 *   found 369 of 372 pages with no outgoing links and 329 orphans, reachable
 *   only through the sitemap, which reads as low-value to search engines.
 *   Each post now links to the home page, its category, its author and its
 *   neighbours in time, so every post has incoming links from two sides.
 */

const { isNewsPost } = require('./newsPost');

const SITE = 'https://dronehub.ge';
/**
 * The site's Organization, by the `@id` index.html's graph declares on every
 * page (which also carries its logo and address); name and url are repeated
 * so the node reads on its own.
 */
const ORGANIZATION = { '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'DroneHub Georgia', url: SITE };
/** Labels for the crawlable link lists. Functions cannot import the SPA's translations. */
const NAV_LABELS = {
  ka: { home: 'მთავარი', more: 'სხვა პოსტები', recent: 'ბოლო პოსტები', sections: 'განყოფილებები', author: 'ავტორის პროფილი', category: 'კატეგორია', inCategory: 'პოსტები ამ კატეგორიაში', byAuthor: 'ავტორის პოსტები' },
  en: { home: 'Home', more: 'More posts', recent: 'Latest posts', sections: 'Sections', author: 'Author profile', category: 'Category', inCategory: 'Posts in this category', byAuthor: 'Posts by this author' },
};
/** Neighbouring posts each post links to (half newer, half older). */
const NEIGHBOURS = 6;
/** Hard cap per list, so a body stays a summary and not a site index. */
const LINKS_MAX = 40;
const LINK_TEXT_MAX = 90;

/** Google truncates headlines past this. */
const HEADLINE_MAX = 110;
/** Enough body for a crawler to understand the post; not a full mirror. */
const BODY_PREVIEW_MAX = 1200;

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const cut = (text, max) => {
  const chars = Array.from(String(text || '').trim());
  if (chars.length <= max) return chars.join('');
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`;
};

const isoOrNull = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const httpsOrNull = (value) => (typeof value === 'string' && /^https:\/\/\S+$/.test(value) ? value : null);

/**
 * @param {object} post normalised post: { title, content, image, author, authorId,
 *   source, type, sourceUrl, createdAt, updatedAt, commentsCount } — dates as
 *   Date or ISO strings.
 * @param {string} id
 * @param {string} headline the title the page shows (already derived for untitled posts)
 * @returns {object} JSON-LD object: NewsArticle for a news-agent post,
 *   DiscussionForumPosting for a member's.
 */
const postJsonLd = (post, id, headline) => {
  const url = `${SITE}/post/${encodeURIComponent(id)}`;
  const published = isoOrNull(post.createdAt);
  const modified = isoOrNull(post.updatedAt);
  const news = isNewsPost(post);
  const body = String(post.content || '').trim();
  const ld = {
    '@context': 'https://schema.org',
    '@type': news ? 'NewsArticle' : 'DiscussionForumPosting',
    '@id': `${url}${news ? '#article' : '#posting'}`,
    url,
    mainEntityOfPage: url,
    headline: cut(headline, HEADLINE_MAX),
    isPartOf: { '@id': `${SITE}/#website` },
  };
  if (news) ld.articleBody = body;
  else ld.text = body;
  if (published) ld.datePublished = published;
  if (modified) ld.dateModified = modified;
  if (post.author || news) {
    // The news desk is an organisation, not a person; its byline still names it.
    ld.author = { '@type': news ? 'Organization' : 'Person', name: String(post.author || ORGANIZATION.name) };
    if (post.authorId) ld.author.url = `${SITE}/u/${encodeURIComponent(post.authorId)}`;
  }
  if (news) {
    ld.publisher = { ...ORGANIZATION };
    const basedOn = httpsOrNull(post.sourceUrl);
    if (basedOn) ld.isBasedOn = basedOn;
  }
  const image = httpsOrNull(post.image);
  if (image) ld.image = [image];
  if (Number.isFinite(post.commentsCount)) {
    ld.interactionStatistic = {
      '@type': 'InteractionCounter',
      interactionType: 'https://schema.org/CommentAction',
      userInteractionCount: post.commentsCount,
    };
  }
  return ld;
};

/** A <script> tag for `ld`, safe inside HTML: `<` can never close the script. */
const jsonLdScript = (ld) =>
  `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;

/**
 * @typedef {{ href: string, text: string }} NavLink
 * @typedef {{ label: string, links: NavLink[] }} NavGroup
 */

/**
 * Crawlable link lists: one <nav> per non-empty group. Links without an href
 * or text are dropped; each group is capped at LINKS_MAX.
 * @param {NavGroup[] | undefined} groups
 * @returns {string}
 */
const navHtml = (groups) =>
  (groups || [])
    .map((group) => ({
      label: group.label,
      links: (group.links || [])
        .filter((link) => link && link.href && String(link.text || '').trim())
        .slice(0, LINKS_MAX),
    }))
    .filter((group) => group.links.length > 0)
    .map(
      (group) =>
        `<nav aria-label="${escapeHtml(group.label)}" style="margin-top:24px">` +
        `<h2 style="color:#f8fafc;font-size:18px">${escapeHtml(group.label)}</h2>` +
        '<ul style="padding-left:20px">' +
        group.links
          .map(
            (link) =>
              `<li><a href="${escapeHtml(link.href)}" style="color:#7dd3fc">${escapeHtml(cut(String(link.text).replace(/\s+/g, ' '), LINK_TEXT_MAX))}</a></li>`,
          )
          .join('') +
        '</ul></nav>',
    )
    .join('');

/** What a link to a post says: its title, or the start of an untitled body. */
const postLinkText = (post) => {
  const title = String((post && post.title) || '').trim();
  return title || cut(String((post && post.content) || '').replace(/\s+/g, ' '), 60);
};

/** Root-relative path of a post; posts have one, Georgian, URL. */
const postPath = (id) => `/post/${encodeURIComponent(id)}`;

/**
 * Up to `count` posts around `index` in `list` (half before, half after,
 * topped up from the other side near either end), never the post itself.
 * Linking each post to its neighbours chains the whole list together.
 * @template T
 * @param {T[]} list
 * @param {number} index
 * @param {number} [count]
 * @returns {T[]}
 */
const neighbours = (list, index, count = NEIGHBOURS) => {
  if (index < 0 || index >= list.length) return list.slice(0, count);
  const half = Math.floor(count / 2);
  let start = Math.max(0, index - half);
  const end = Math.min(list.length, start + count + 1);
  start = Math.max(0, end - count - 1);
  return list.slice(start, end).filter((_, i) => start + i !== index).slice(0, count);
};

/**
 * Link groups for one post's body: where it sits on the site, then other posts.
 * @param {{ category?: string, subCategory?: string, authorId?: string }} post
 * @param {Array<{ id: string, title?: string, content?: string }>} others
 * @param {'ka' | 'en'} [language]
 * @returns {NavGroup[]}
 */
const postNav = (post, others, language = 'ka') => {
  const labels = NAV_LABELS[language] || NAV_LABELS.ka;
  const prefix = language === 'en' ? '/en' : '';
  const category = String((post && (post.subCategory || post.category)) || '').trim();
  const authorId = String((post && post.authorId) || '').trim();
  const site = [{ href: prefix || '/', text: labels.home }];
  if (category) site.push({ href: `${prefix}/category/${encodeURIComponent(category)}`, text: `${labels.category}: ${category}` });
  if (authorId) site.push({ href: `/u/${encodeURIComponent(authorId)}`, text: labels.author });
  return [
    { label: labels.sections, links: site },
    { label: labels.more, links: (others || []).map((other) => ({ href: postPath(other.id), text: postLinkText(other) })) },
  ];
};

/**
 * Static content for #root. Inline styles only: no stylesheet has loaded yet,
 * and the block is replaced as soon as React mounts.
 * @param {{ heading: string, lead?: string, body?: string, nav?: NavGroup[] }} content
 */
const bodyHtml = ({ heading, lead, body, nav }) => {
  const paragraphs = cut(body, BODY_PREVIEW_MAX)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  return (
    '<main style="max-width:720px;margin:0 auto;padding:24px 16px;color:#cbd5e1;font:16px/1.6 system-ui,sans-serif">' +
    `<h1 style="color:#f8fafc;font-size:26px;line-height:1.25">${escapeHtml(heading)}</h1>` +
    (lead ? `<p style="color:#94a3b8">${escapeHtml(lead)}</p>` : '') +
    paragraphs +
    navHtml(nav) +
    '</main>'
  );
};

/**
 * Sets the content of `<div id="root">`. postMeta's template is the
 * prerendered home page, whose root already holds the home page's content,
 * so this replaces rather than fills. bodyHtml never emits a <div>, so the
 * first </div> after the opening tag is the root's own.
 */
const ROOT = /<div id="root">(?:(?!<div)[\s\S])*?<\/div>/;
const fillRoot = (html, inner) => html.replace(ROOT, () => `<div id="root">${inner}</div>`);

/** Adds `<script>` before </head>. */
const addToHead = (html, tag) => html.replace('</head>', () => `${tag}\n  </head>`);

module.exports = {
  postJsonLd,
  jsonLdScript,
  bodyHtml,
  navHtml,
  postNav,
  postLinkText,
  postPath,
  neighbours,
  NAV_LABELS,
  fillRoot,
  addToHead,
  escapeHtml,
};
