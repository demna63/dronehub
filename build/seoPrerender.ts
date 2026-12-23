/**
 * Build-time SEO prerender: one static HTML file per sitemap URL.
 *
 * Hosting used to answer every path with the same `index.html`, whose raw
 * `<head>` declared `https://dronehub.ge/` canonical. Google reads that before
 * rendering, so each post was reported as "Duplicate, Google chose different
 * canonical than user" and folded into the homepage.
 *
 * After `vite build` this plugin:
 *  - writes `dist/<path>/index.html` for every `<loc>` in `dist/sitemap.xml`,
 *    with that route's title, description, canonical and OpenGraph tags
 *    (resolved by the same `resolveRouteMeta` that `PageMeta` uses at runtime);
 *  - writes the same page under `dist/en/<path>/index.html` in English for
 *    every interface route, each language declaring the other through
 *    reciprocal hreflang links (posts keep one, Georgian, URL — see
 *    `hasLanguageAlternates`);
 *  - writes `dist/app-shell.html` and `dist/app-shell-en.html`, the rewrite
 *    targets for every other path, with no canonical at all — `PageMeta` adds
 *    the right one once it runs.
 *
 * `firebase.json` serves these with `trailingSlash: false`: `/post/abc` is
 * answered by `post/abc/index.html` with a 200, while `/index.html` stays a
 * 200 too (`cleanUrls` would 301 it, breaking the service worker's shell).
 *
 * The React tree is not prerendered — `createRoot` would discard it anyway —
 * only the document head, which is what the canonical decision reads.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { translations, type Language } from '../src/utils/translations';
import {
  BASE_TITLE,
  SITE_ORIGIN,
  hasLanguageAlternates,
  languageAlternates,
  resolveRouteMeta,
  type LanguageAlternate,
  type RouteMeta,
} from '../src/utils/routeMeta';
import { postCategoryLabel } from '../src/utils/postCategory';
import {
  DEFAULT_LANGUAGE,
  OG_LOCALE,
  languageFromPathname,
  localizePath,
  otherLanguage,
  stripLocale,
} from '../src/utils/locale';
// CommonJS, shared with the postMeta Cloud Function so a post's raw HTML is
// identical whether the prerender or the function served it.
import postSeo from '../functions/postSeo.js';

const { postJsonLd, jsonLdScript, bodyHtml, postNav, postPath, postLinkText, neighbours, NAV_LABELS, fillRoot, addToHead } = postSeo;

type NavGroup = { label: string; links: Array<{ href: string; text: string }> };

/**
 * Interface sections every prerendered page links to, so a crawler reading raw
 * HTML can reach the whole site from any page. Paths are Georgian; English
 * pages get them through `localizePath`.
 */
export const SECTION_PATHS = ['/', '/tools', '/map', '/events', '/builds', '/questions', '/market', '/vlogs', '/regulations'] as const;
/** Latest posts the home page links to. */
export const HOME_POSTS_LINKED = 30;

export const APP_SHELL_FILE = 'app-shell.html';
/** Rewrite target for /en/* paths with no prerendered file. */
export const APP_SHELL_EN_FILE = 'app-shell-en.html';
/** Hosting serves this, with a 404 status, for any path no rewrite claims. */
export const NOT_FOUND_FILE = '404.html';

const FIRESTORE_POSTS =
  'https://firestore.googleapis.com/v1/projects/dronehubgeorgia-a7bd5/databases/(default)/documents/posts';
const FETCH_TIMEOUT_MS = 20_000;

interface PostSeo {
  title: string;
  content: string;
  category: string;
  subCategory: string;
  image: string | null;
  author: string;
  authorId: string;
  /** `news-agent` on news posts; with authorId, what makes a post a NewsArticle. */
  source?: string;
  type?: string;
  /** The report a news post is based on (https only). */
  sourceUrl?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  commentsCount: number | undefined;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  timestampValue?: string;
}

interface FirestoreListResponse {
  documents?: Array<{ name: string; updateTime?: string; fields?: Record<string, FirestoreValue | undefined> }>;
  nextPageToken?: string;
}

const translatorFor = (language: Language) => {
  const table: Readonly<Record<string, string>> = translations[language];
  return (key: string): string => table[key] ?? key;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Replace exactly one tag. A template edit that removes or duplicates a tag
 * fails the build here instead of shipping pages with a stale canonical.
 */
const replaceOne = (html: string, pattern: RegExp, replacement: string, label: string): string => {
  const count = html.match(new RegExp(pattern.source, 'g'))?.length ?? 0;
  if (count !== 1) {
    throw new Error(`[seo-prerender] expected exactly one ${label} in index.html, found ${count}`);
  }
  // A replacer function: `$&`-style sequences in post titles stay literal.
  return html.replace(pattern, () => replacement);
};

const metaTag = (attr: 'name' | 'property', key: string) =>
  new RegExp(`<meta\\s+${attr}="${key.replace(/[.:]/g, '\\$&')}"\\s+content="[^"]*"\\s*/?>`);

const CANONICAL_TAG = /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/;
const HTML_LANG = /<html\s+lang="[^"]*">/;

/**
 * The document's language: `<html lang>` and the og:locale pair. index.html
 * is written for Georgian; an English page must not tell crawlers and screen
 * readers otherwise in its raw HTML.
 */
const setDocumentLanguage = (html: string, language: Language): string => {
  let out = replaceOne(html, HTML_LANG, `<html lang="${language}">`, '<html lang>');
  out = replaceOne(out, metaTag('property', 'og:locale'), `<meta property="og:locale" content="${OG_LOCALE[language]}" />`, 'og:locale');
  return replaceOne(
    out,
    metaTag('property', 'og:locale:alternate'),
    `<meta property="og:locale:alternate" content="${OG_LOCALE[otherLanguage(language)]}" />`,
    'og:locale:alternate',
  );
};

const alternateLinks = (alternates: readonly LanguageAlternate[]): string =>
  alternates
    .map((alt) => `\n    <link rel="alternate" hreflang="${alt.hreflang}" href="${escapeHtml(alt.href)}" />`)
    .join('');

interface PageHead extends RouteMeta {
  type: 'website' | 'article';
  image: string | null;
  /** Visible heading for the crawler-readable body. */
  heading: string;
  /** Present on post pages only. */
  post?: { id: string; data: PostSeo };
  /** Georgian when omitted. */
  language?: Language;
  /** Crawlable link lists for the static body. None when omitted. */
  nav?: NavGroup[];
  /** hreflang set, written right after the canonical. None when omitted. */
  alternates?: readonly LanguageAlternate[];
}

export const renderHead = (template: string, head: PageHead): string => {
  const title = escapeHtml(head.title);
  const description = escapeHtml(head.description);
  const canonical = escapeHtml(head.canonical);

  let html = replaceOne(template, /<title>[^<]*<\/title>/, `<title>${title}</title>`, '<title>');
  html = replaceOne(html, metaTag('name', 'description'), `<meta name="description" content="${description}" />`, 'meta description');
  html = replaceOne(html, metaTag('property', 'og:title'), `<meta property="og:title" content="${title}" />`, 'og:title');
  html = replaceOne(html, metaTag('property', 'og:description'), `<meta property="og:description" content="${description}" />`, 'og:description');
  html = replaceOne(html, metaTag('property', 'og:url'), `<meta property="og:url" content="${canonical}" />`, 'og:url');
  html = replaceOne(html, metaTag('property', 'og:type'), `<meta property="og:type" content="${head.type}" />`, 'og:type');
  html = replaceOne(html, metaTag('name', 'twitter:title'), `<meta name="twitter:title" content="${title}" />`, 'twitter:title');
  html = replaceOne(html, metaTag('name', 'twitter:description'), `<meta name="twitter:description" content="${description}" />`, 'twitter:description');
  html = replaceOne(
    html,
    CANONICAL_TAG,
    `<link rel="canonical" href="${canonical}" />${alternateLinks(head.alternates ?? [])}`,
    'canonical link',
  );
  html = setDocumentLanguage(html, head.language ?? DEFAULT_LANGUAGE);

  if (head.image) {
    const image = escapeHtml(head.image);
    html = replaceOne(html, metaTag('property', 'og:image'), `<meta property="og:image" content="${image}" />`, 'og:image');
    html = replaceOne(html, metaTag('name', 'twitter:image'), `<meta name="twitter:image" content="${image}" />`, 'twitter:image');
    // The template's 1200×630 dimensions describe the default card, not this image.
    html = html.replace(/\s*<meta\s+property="og:image:(?:width|height)"\s+content="[^"]*"\s*\/?>/g, '');
  }

  if (head.post) {
    const { id, data } = head.post;
    html = addToHead(html, jsonLdScript(postJsonLd(data, id, head.heading)));
    const lead = [data.author, data.createdAt?.slice(0, 10)].filter(Boolean).join(' · ');
    return fillRoot(html, bodyHtml({ heading: head.heading, lead, body: data.content, nav: head.nav }));
  }
  return fillRoot(html, bodyHtml({ heading: head.heading, lead: head.description, nav: head.nav }));
};

/** The rewrite target for every non-prerendered path: no canonical claim at all. */
export const renderAppShell = (template: string, language: Language = DEFAULT_LANGUAGE): string =>
  setDocumentLanguage(
    replaceOne(template, new RegExp(`\\s*${CANONICAL_TAG.source}`), '', 'canonical link'),
    language,
  );

/**
 * The page Hosting returns for paths outside the SPA's route table: the same
 * shell (so the app boots and renders NotFound), but with a real 404 status
 * and `noindex` in the raw HTML. Before this, every unknown URL was the app
 * shell with a 200 and `index, follow` until JavaScript ran — a soft 404.
 */
export const renderNotFound = (template: string): string =>
  replaceOne(
    renderAppShell(template),
    metaTag('name', 'robots'),
    '<meta name="robots" content="noindex, follow" />',
    'meta robots',
  );

export const sitemapPaths = (sitemapXml: string): string[] => {
  const paths = new Set<string>();
  for (const [, loc] of sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const url = new URL(loc);
    if (url.origin === SITE_ORIGIN) paths.add(url.pathname);
  }
  return [...paths];
};

const fetchPosts = async (): Promise<Map<string, PostSeo>> => {
  const posts = new Map<string, PostSeo>();
  let pageToken = '';
  do {
    const params = new URLSearchParams({ pageSize: '300' });
    for (const field of ['title', 'content', 'image', 'author', 'authorId', 'source', 'type', 'sourceUrl', 'createdAt', 'commentsCount', 'category', 'subCategory']) {
      params.append('mask.fieldPaths', field);
    }
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`${FIRESTORE_POSTS}?${params}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const data = (await res.json()) as FirestoreListResponse;

    for (const doc of data.documents ?? []) {
      const id = doc.name.split('/').pop();
      if (!id) continue;
      const f = doc.fields ?? {};
      const image = f.image?.stringValue ?? '';
      const sourceUrl = f.sourceUrl?.stringValue ?? '';
      const comments = Number(f.commentsCount?.integerValue);
      posts.set(id, {
        title: f.title?.stringValue?.trim() ?? '',
        content: f.content?.stringValue ?? '',
        category: f.category?.stringValue?.trim() ?? '',
        subCategory: f.subCategory?.stringValue?.trim() ?? '',
        image: image.startsWith('https://') ? image : null,
        author: f.author?.stringValue ?? '',
        authorId: f.authorId?.stringValue ?? '',
        source: f.source?.stringValue ?? '',
        type: f.type?.stringValue ?? '',
        sourceUrl: sourceUrl.startsWith('https://') ? sourceUrl : null,
        createdAt: f.createdAt?.timestampValue ?? null,
        updatedAt: doc.updateTime ?? null,
        commentsCount: Number.isFinite(comments) ? comments : undefined,
      });
    }
    pageToken = data.nextPageToken ?? '';
  } while (pageToken);
  return posts;
};

/** A real post: one with a title or a body (an empty document is leftover rating fields). */
const isRealPost = (post: PostSeo | undefined): post is PostSeo => Boolean(post && (post.title || post.content.trim()));

/** A post as the link lists need it. */
export interface OrderedPost {
  id: string;
  title: string;
  content: string;
  /** The most specific category id (sub-category first), as `/category/:id` uses it. */
  category: string;
  author: string;
  authorId: string;
}

/** The category id a post is filed under: the same rule as PostCard's link. */
export const categoryIdOf = (post: Pick<PostSeo, 'category' | 'subCategory'>): string =>
  (post.subCategory || post.category || '').trim();

/**
 * Real posts, newest first. The order every post's neighbour links follow,
 * the home page's "latest" list and the category and author lists.
 */
export const orderPosts = (posts: Map<string, PostSeo> | null): OrderedPost[] =>
  [...(posts ?? new Map<string, PostSeo>())]
    .filter(([, post]) => isRealPost(post))
    .sort(([idA, a], [idB, b]) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || idA.localeCompare(idB))
    .map(([id, post]) => ({
      id,
      title: post.title,
      content: post.content,
      category: categoryIdOf(post),
      author: post.author.trim(),
      authorId: post.authorId.trim(),
    }));

const postLinks = (list: readonly OrderedPost[]) => list.map((post) => ({ href: postPath(post.id), text: postLinkText(post) }));

/** Links to the interface sections, titled as each page titles itself. */
export const sectionNav = (language: Language): NavGroup => {
  const t = translatorFor(language);
  return {
    label: NAV_LABELS[language].sections,
    links: SECTION_PATHS.map((path) => ({
      href: localizePath(path, language),
      text: path === '/' ? NAV_LABELS[language].home : resolveRouteMeta(path, t, {}, language).title.replace(` | ${BASE_TITLE}`, ''),
    })),
  };
};

interface LinkContext {
  ordered: OrderedPost[];
  /** Post id -> its index in `ordered`. */
  index: Map<string, number>;
}

/** A path segment as the SPA's router sees it; a malformed escape stays as written. */
const safeDecode = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * A category page (`/category/:id`): the feed filtered to one category.
 * Without a prerendered file Hosting served the empty app shell, which
 * crawlers read as a page with no <h1> and no content. Its body is a list of
 * posts in their authors' language, so it is Georgian only, like a profile:
 * `/en/category/:id` is left to the app shell, whose canonical points here.
 */
const categoryHead = (route: string, id: string, language: Language, links: LinkContext): PageHead | null => {
  if (language !== DEFAULT_LANGUAGE) return null;
  const t = translatorFor(language);
  const heading = postCategoryLabel({ category: id }, t) ?? id;
  const meta = resolveRouteMeta(route, t, { title: heading, description: `${heading} — ${NAV_LABELS[language].inCategory}` }, language);
  return {
    ...meta,
    type: 'website',
    image: null,
    heading,
    language,
    alternates: languageAlternates(route),
    nav: [
      sectionNav(language),
      { label: NAV_LABELS[language].inCategory, links: postLinks(links.ordered.filter((post) => post.category === id)) },
    ],
  };
};

/**
 * An author's profile (`/u/:id`): user content, so Georgian only, like a post.
 * Headed by the name on the author's newest post; an id with no posts is left
 * to the app shell, which knows whether the account exists.
 */
const profileHead = (route: string, id: string, language: Language, links: LinkContext): PageHead | null => {
  if (language !== DEFAULT_LANGUAGE) return null;
  const own = links.ordered.filter((post) => post.authorId === id);
  if (own.length === 0) return null;
  const t = translatorFor(language);
  const heading = own.find((post) => post.author)?.author || t('route_user');
  const meta = resolveRouteMeta(route, t, { title: heading, description: `${heading} — ${NAV_LABELS[language].byAuthor}` }, language);
  return {
    ...meta,
    type: 'website',
    image: null,
    heading,
    language,
    nav: [sectionNav(language), { label: NAV_LABELS[language].byAuthor, links: postLinks(own) }],
  };
};

export const headFor = (path: string, posts: Map<string, PostSeo> | null, links: LinkContext): PageHead | null => {
  const language = languageFromPathname(path);
  const route = stripLocale(path);
  const t = translatorFor(language);
  const postMatch = /^\/post\/([^/]+)$/.exec(route);
  const categoryMatch = /^\/category\/([^/]+)$/.exec(route);
  if (categoryMatch) return categoryHead(route, safeDecode(categoryMatch[1]), language, links);
  const profileMatch = /^\/u\/([^/]+)$/.exec(route);
  if (profileMatch) return profileHead(route, safeDecode(profileMatch[1]), language, links);
  if (!postMatch) {
    const meta = resolveRouteMeta(route, t, {}, language);
    // The home title is a tagline ("DroneHub Georgia | …"); its heading is the feed's.
    const heading = route === '/' ? t('feed_home_title') : meta.title.replace(` | ${BASE_TITLE}`, '');
    const nav: NavGroup[] = [sectionNav(language)];
    if (route === '/') {
      // The home page is where most crawls start: it links every recent post,
      // and each post links on to its neighbours from there.
      nav.push({
        label: NAV_LABELS[language].recent,
        links: postLinks(links.ordered.slice(0, HOME_POSTS_LINKED)),
      });
    }
    return { ...meta, type: 'website', image: null, heading, language, alternates: languageAlternates(route), nav };
  }
  // A post has one URL, the Georgian one (hasLanguageAlternates). An /en post
  // path never comes from our sitemap; postMeta answers it at request time.
  if (language !== DEFAULT_LANGUAGE) return null;
  const post = posts?.get(postMatch[1]);
  // Unknown post, or an empty document that is not a real post: leave it to
  // postMeta, which answers it with a 404.
  if (!isRealPost(post)) return null;
  const meta = resolveRouteMeta(route, t, { title: post.title || undefined, description: post.content || undefined });
  const others = neighbours(links.ordered, links.index.get(postMatch[1]) ?? -1);
  return {
    ...meta,
    type: 'article',
    image: post.image,
    heading: post.title || meta.title.replace(` | ${BASE_TITLE}`, ''),
    post: { id: postMatch[1], data: post },
    language,
    nav: postNav(post, others, language),
  };
};

/**
 * Every sitemap path plus, for interface routes, its counterpart in every
 * language. Derived here rather than trusted from the sitemap: an offline
 * build keeps an older sitemap.xml, and the English pages must not vanish
 * from a deploy because of that.
 */
export const prerenderPaths = (sitemapPathList: readonly string[]): string[] => {
  const all = new Set<string>();
  for (const path of sitemapPathList) {
    all.add(path);
    if (hasLanguageAlternates(path)) {
      all.add(localizePath(path, 'ka'));
      all.add(localizePath(path, 'en'));
    }
  }
  return [...all];
};

export const seoPrerender = (): Plugin => {
  let config: ResolvedConfig;

  return {
    name: 'dronehub-seo-prerender',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved;
    },
    async closeBundle() {
      const outDir = config.build.outDir;
      const template = await readFile(join(outDir, 'index.html'), 'utf8');
      const paths = prerenderPaths(sitemapPaths(await readFile(join(outDir, 'sitemap.xml'), 'utf8')));

      let posts: Map<string, PostSeo> | null = null;
      // Posts feed the post pages and the category and author lists.
      if (paths.some((path) => /^\/(?:en\/)?(?:post|category|u)\//.test(path))) {
        try {
          posts = await fetchPosts();
        } catch (error) {
          config.logger.warn(
            `[seo-prerender] posts unavailable (${(error as Error).message}); ` +
              'post URLs will be served by the app shell without a static canonical.',
          );
        }
      }

      const ordered = orderPosts(posts);
      const links: LinkContext = { ordered, index: new Map(ordered.map((post, i) => [post.id, i])) };

      await writeFile(join(outDir, APP_SHELL_FILE), renderAppShell(template));
      await writeFile(join(outDir, APP_SHELL_EN_FILE), renderAppShell(template, 'en'));
      await writeFile(join(outDir, NOT_FOUND_FILE), renderNotFound(template));

      let written = 0;
      let skipped = 0;
      await Promise.all(
        paths.map(async (path) => {
          const head = headFor(path, posts, links);
          if (!head) {
            skipped += 1;
            return;
          }
          const dir = path === '/' ? outDir : join(outDir, path);
          // Paths come from the sitemap, which comes from Firestore document
          // ids; never let one resolve outside the output directory.
          if (!dir.startsWith(outDir)) throw new Error(`[seo-prerender] path escapes outDir: ${path}`);
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, 'index.html'), renderHead(template, head));
          written += 1;
        }),
      );

      config.logger.info(
        `[seo-prerender] ${written} pages written${skipped ? `, ${skipped} pages left to the app shell` : ''}`,
      );
    },
  };
};
