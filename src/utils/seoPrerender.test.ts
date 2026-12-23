import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECTION_PATHS, categoryIdOf, headFor, orderPosts, prerenderPaths, renderAppShell, renderHead, renderNotFound, sectionNav, sitemapPaths } from '../../build/seoPrerender';
import { languageAlternates } from './routeMeta';

/**
 * Runs against the real `index.html`: if a head tag the prerender rewrites is
 * removed or duplicated there, this fails before a deploy ships pages that all
 * claim the homepage as canonical again.
 */
const template = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');

const head = {
  title: 'A "quoted" <title> & $& | DroneHub Georgia',
  description: 'Line <b>one</b>',
  canonical: 'https://dronehub.ge/post/abc',
  type: 'article' as const,
  image: null,
  heading: 'A "quoted" <title>',
};

describe('renderHead', () => {
  const html = renderHead(template, head);

  it('rewrites the canonical and og:url to the page', () => {
    expect(html).toContain('<link rel="canonical" href="https://dronehub.ge/post/abc" />');
    expect(html).toContain('<meta property="og:url" content="https://dronehub.ge/post/abc" />');
    expect(html).not.toContain('href="https://dronehub.ge/"');
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
  });

  it('escapes text and keeps replacement patterns literal', () => {
    expect(html).toContain('<title>A &quot;quoted&quot; &lt;title&gt; &amp; $&amp; | DroneHub Georgia</title>');
    expect(html).toContain('content="Line &lt;b&gt;one&lt;/b&gt;"');
  });

  it('marks posts as articles', () => {
    expect(html).toContain('<meta property="og:type" content="article" />');
  });

  it('swaps the share image and drops the default card dimensions', () => {
    const withImage = renderHead(template, { ...head, image: 'https://img.example/p.webp' });
    expect(withImage).toContain('<meta property="og:image" content="https://img.example/p.webp" />');
    expect(withImage).toContain('<meta name="twitter:image" content="https://img.example/p.webp" />');
    expect(withImage).not.toContain('og:image:width');
    expect(html).toContain('og:image:width');
  });
});

describe('renderAppShell', () => {
  it('removes the canonical and nothing else', () => {
    const shell = renderAppShell(template);
    expect(shell).not.toContain('rel="canonical"');
    expect(shell).toContain('<meta name="robots" content="index, follow" />');
    expect(template.length - shell.length).toBeLessThan(80);
  });
});

describe('sitemapPaths', () => {
  it('extracts unique same-origin paths', () => {
    const xml =
      '<urlset><url><loc>https://dronehub.ge/</loc></url><url><loc>https://dronehub.ge/post/a</loc></url>' +
      '<url><loc>https://dronehub.ge/post/a</loc></url><url><loc>https://other.example/x</loc></url></urlset>';
    expect(sitemapPaths(xml)).toEqual(['/', '/post/a']);
  });
});

describe('renderNotFound', () => {
  const page = renderNotFound(template);

  it('is the app shell with noindex in the raw HTML', () => {
    expect(page).toContain('<meta name="robots" content="noindex, follow" />');
    expect(page).not.toContain('content="index, follow"');
    expect(page).not.toMatch(/rel="canonical"/);
    expect(page).toContain('<div id="root">');
  });
});

describe('renderHead body', () => {
  it('puts the heading and description into #root for a static page', () => {
    const html = renderHead(template, { ...head, type: 'website', post: undefined });
    expect(html).toMatch(/<div id="root"><main[^>]*><h1[^>]*>A &quot;quoted&quot; &lt;title&gt;<\/h1><p[^>]*>Line &lt;b&gt;one&lt;\/b&gt;<\/p><\/main><\/div>/);
  });

  it('adds structured data and the post body for a post', () => {
    const html = renderHead(template, {
      ...head,
      post: {
        id: 'abc',
        data: {
          title: 'T', content: 'Body text', image: null, author: 'Dimitri', authorId: 'u1',
          createdAt: '2026-03-20T20:05:26.078Z', updatedAt: null, commentsCount: 0,
        },
      },
    });
    expect(html).toContain('"@type":"Article"');
    expect(html).not.toContain('DiscussionForumPosting');
    expect(html).toContain('Dimitri · 2026-03-20');
    expect(html).toContain('<p>Body text</p>');
  });

  it('marks a news-agent post as a NewsArticle with a publisher', () => {
    const html = renderHead(template, {
      ...head,
      post: {
        id: 'news1',
        data: {
          title: 'T', content: 'Body text', image: 'https://example.com/a.jpg', author: 'DroneHub News',
          authorId: 'dronehub-news', source: 'news-agent', sourceUrl: 'https://example.com/report',
          createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z', commentsCount: 0,
        },
      },
    });
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const article = blocks.find((b) => b['@type'] === 'NewsArticle');
    expect(article).toMatchObject({
      headline: 'A "quoted" <title>',
      datePublished: '2026-12-01T08:00:00.000Z',
      dateModified: '2026-12-02T08:00:00.000Z',
      mainEntityOfPage: 'https://dronehub.ge/post/news1',
      image: ['https://example.com/a.jpg'],
      author: { '@type': 'Organization', name: 'DroneHub News' },
      publisher: { '@id': 'https://dronehub.ge/#organization' },
      isBasedOn: 'https://example.com/report',
    });
    expect(blocks.some((b) => b['@type'] === 'Article' || b['@type'] === 'DiscussionForumPosting')).toBe(false);
  });
});

describe('English pages', () => {
  const english = renderHead(template, {
    title: 'Tools | DroneHub Georgia',
    description: 'Pilot tools',
    canonical: 'https://dronehub.ge/en/tools',
    type: 'website',
    image: null,
    heading: 'Tools',
    language: 'en',
    alternates: languageAlternates('/en/tools'),
  });

  it('declares English in the raw HTML', () => {
    expect(english).toContain('<html lang="en">');
    expect(english).toContain('<meta property="og:locale" content="en_US" />');
    expect(english).toContain('<meta property="og:locale:alternate" content="ka_GE" />');
  });

  it('writes the hreflang set right after the canonical', () => {
    expect(english).toMatch(
      /<link rel="canonical" href="https:\/\/dronehub\.ge\/en\/tools" \/>\s*<link rel="alternate" hreflang="ka" href="https:\/\/dronehub\.ge\/tools" \/>\s*<link rel="alternate" hreflang="en" href="https:\/\/dronehub\.ge\/en\/tools" \/>\s*<link rel="alternate" hreflang="x-default" href="https:\/\/dronehub\.ge\/tools" \/>/,
    );
  });

  it('leaves Georgian pages Georgian and posts without alternates', () => {
    const html = renderHead(template, head);
    expect(html).toContain('<html lang="ka">');
    expect(html).not.toContain('hreflang=');
  });

  it('has an English app shell with no canonical', () => {
    const shell = renderAppShell(template, 'en');
    expect(shell).toContain('<html lang="en">');
    expect(shell).not.toContain('rel="canonical"');
  });

  it('prerenders both languages of every interface page, posts once', () => {
    expect(prerenderPaths(['/', '/tools', '/post/abc']).sort()).toEqual(
      ['/', '/en', '/en/tools', '/post/abc', '/tools'].sort(),
    );
    expect(prerenderPaths(['/tools', '/en/tools'])).toHaveLength(2);
  });
});

describe('crawlable links', () => {
  const postData = (title: string, createdAt: string | null) => ({
    title, content: `${title} body`, category: '', subCategory: '', image: null, author: '', authorId: '',
    createdAt, updatedAt: null, commentsCount: undefined,
  });

  it('orders real posts newest first and drops empty documents', () => {
    const posts = new Map([
      ['old', postData('Old', '2026-01-01T00:00:00Z')],
      ['new', postData('New', '2026-12-01T00:00:00Z')],
      ['empty', { ...postData('', '2026-12-05T00:00:00Z'), content: ' ' }],
      ['undated', postData('Undated', null)],
    ]);
    expect(orderPosts(posts).map((post) => post.id)).toEqual(['new', 'old', 'undated']);
    expect(orderPosts(null)).toEqual([]);
  });

  it('links every section in the page language', () => {
    const ka = sectionNav('ka');
    const en = sectionNav('en');
    expect(ka.links.map((link) => link.href)).toEqual([...SECTION_PATHS]);
    expect(en.links[0].href).toBe('/en');
    expect(en.links.every((link) => link.href.startsWith('/en'))).toBe(true);
    expect(ka.links.every((link) => link.text.trim() !== '')).toBe(true);
  });

  it('writes the links into #root as plain anchors', () => {
    const html = renderHead(template, {
      ...head,
      type: 'website',
      nav: [{ label: 'More', links: [{ href: '/post/x', text: 'Post X' }, { href: '', text: 'dropped' }] }],
    });
    expect(html).toContain('<nav aria-label="More"');
    expect(html).toContain('<a href="/post/x" style="color:#7dd3fc">Post X</a>');
    expect(html).not.toContain('dropped');
  });
});

describe('category and author pages', () => {
  const post = (title: string, createdAt: string, extra: Record<string, string>) => ({
    title, content: `${title} body`, category: '', subCategory: '', image: null, author: '', authorId: '',
    createdAt, updatedAt: null, commentsCount: undefined, ...extra,
  });
  const posts = new Map([
    ['n1', post('News one', '2026-12-02T00:00:00Z', { category: 'news', author: 'DroneHub News', authorId: 'bot' })],
    ['n2', post('News two', '2026-12-01T00:00:00Z', { category: 'news', author: 'DroneHub News', authorId: 'bot' })],
    ['f1', post('Freestyle', '2026-11-30T00:00:00Z', { category: 'fpv', subCategory: 'freestyle', author: 'Demna', authorId: 'u1' })],
  ]);
  const ordered = orderPosts(posts);
  const links = { ordered, index: new Map(ordered.map((p, i) => [p.id, i])) };
  const render = (path: string) => {
    const head = headFor(path, posts, links);
    return head ? renderHead(template, head) : null;
  };
  const root = (html: string | null) => (html ?? '').slice((html ?? '').indexOf('<div id="root">'));

  it('files a post under its most specific category', () => {
    expect(categoryIdOf({ category: 'fpv', subCategory: 'freestyle' })).toBe('freestyle');
    expect(categoryIdOf({ category: ' news ', subCategory: '' })).toBe('news');
    expect(ordered.map((p) => p.category)).toEqual(['news', 'news', 'freestyle']);
  });

  it('gives a category page an <h1>, its own canonical and links to its posts only', () => {
    const html = render('/category/news');
    expect(root(html)).toMatch(/<h1[^>]*>სიახლე<\/h1>/);
    expect(html).toContain('<link rel="canonical" href="https://dronehub.ge/category/news" />');
    expect(root(html)).toContain('<a href="/post/n1"');
    expect(root(html)).toContain('<a href="/post/n2"');
    expect(root(html)).not.toContain('/post/f1"');
  });

  it('keeps a category page Georgian only: no hreflang, no English copy', () => {
    // The English copy listed the same Georgian posts, and Google reported it
    // as "Duplicate, Google chose different canonical than user".
    expect(render('/category/news')).not.toContain('hreflang=');
    expect(headFor('/en/category/news', posts, links)).toBeNull();
    expect(prerenderPaths(['/category/news'])).toEqual(['/category/news']);
  });

  it('keeps an unknown category id as its heading', () => {
    expect(root(render('/category/drones'))).toMatch(/<h1[^>]*>drones<\/h1>/);
  });

  it("heads an author's page with their name and links their posts, Georgian only", () => {
    const html = render('/u/bot');
    expect(root(html)).toMatch(/<h1[^>]*>DroneHub News<\/h1>/);
    expect(html).toContain('<link rel="canonical" href="https://dronehub.ge/u/bot" />');
    expect(html).not.toContain('hreflang=');
    expect(root(html)).toContain('<a href="/post/n1"');
    expect(root(html)).not.toContain('/post/f1"');
    expect(headFor('/en/u/bot', posts, links)).toBeNull();
  });

  it('leaves an author with no posts to the app shell', () => {
    expect(headFor('/u/nobody', posts, links)).toBeNull();
  });
});
