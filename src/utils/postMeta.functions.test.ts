import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// CommonJS module from the Cloud Functions source; tested here because the
// functions package has no test runner of its own.
import postMeta from '../../functions/postMeta.js';
import { summarize as routeSummarize, pageTitle as routePageTitle } from './routeMeta';

const { POST_ID, NEIGHBOURS_EACH_SIDE, LATEST_LINKED, linkedPosts, renderPostShell, templateHost, summarize, pageTitle, parsePostPath, shellPath } = postMeta as {
  NEIGHBOURS_EACH_SIDE: number;
  LATEST_LINKED: number;
  linkedPosts: (
    lists: { newer?: Array<{ id: string }>; older?: Array<{ id: string }>; latest?: Array<{ id: string }> },
    postId: string,
  ) => Array<{ id: string }>;
  pageTitle: (title: string) => string;
  parsePostPath: (path: string) => { language: 'ka' | 'en'; postId: string };
  shellPath: (language: 'ka' | 'en') => string;
  POST_ID: RegExp;
  renderPostShell: (
    template: string,
    postId: string,
    post: Record<string, unknown> | null,
    options?: { others?: Array<{ id: string; title?: string; content?: string }>; language?: 'ka' | 'en' },
  ) => string;
  templateHost: (forwardedHost: string | undefined) => string;
  summarize: (content: string) => string;
};

/** The real shell, so a change to index.html that breaks a pattern fails here. */
const template = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');

const meta = (html: string, key: string): string | null => {
  const match = html.match(new RegExp(`<meta\\s+(?:name|property)="${key}"\\s+content="([^"]*)"`));
  return match ? match[1] : null;
};

describe('renderPostShell', () => {
  const post = {
    title: 'ჩემი 5" freestyle build',
    content: 'Frame: 5" <b>bold</b>\n\nMotors: 2306 1950KV',
    image: 'https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg?alt=media',
    imageWidth: 1600,
    imageHeight: 900,
  };

  it('writes the post into title, og, twitter and canonical', () => {
    const html = renderPostShell(template, 'abc123', post);

    expect(html).toContain('<title>ჩემი 5&quot; freestyle build | DroneHub Georgia</title>');
    expect(meta(html, 'og:title')).toBe('ჩემი 5&quot; freestyle build | DroneHub Georgia');
    expect(meta(html, 'twitter:title')).toBe('ჩემი 5&quot; freestyle build | DroneHub Georgia');
    expect(meta(html, 'og:type')).toBe('article');
    expect(meta(html, 'og:url')).toBe('https://dronehub.ge/post/abc123');
    expect(html).toContain('<link rel="canonical" href="https://dronehub.ge/post/abc123"');
    expect(meta(html, 'og:image')).toBe(post.image);
    expect(meta(html, 'og:image:width')).toBe('1600');
  });

  it('escapes post text so it cannot break out of an attribute', () => {
    const html = renderPostShell(template, 'abc123', {
      title: '"><script>alert(1)</script>',
      content: 'x',
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(meta(html, 'og:title')).toBe('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; | DroneHub Georgia');
  });

  it('keeps the default card image for a post without an https image', () => {
    const html = renderPostShell(template, 'abc123', { title: 'T', content: 'c', image: 'data:image/png;base64,AAAA' });
    expect(meta(html, 'og:image')).toBe(meta(template, 'og:image'));
    expect(meta(html, 'og:image:width')).toBe('1200');
  });

  it('drops the default dimensions when the post image has none', () => {
    const html = renderPostShell(template, 'abc123', { title: 'T', content: 'c', image: 'https://x.test/a.jpg' });
    expect(meta(html, 'og:image:width')).toBeNull();
    expect(meta(html, 'og:image:height')).toBeNull();
  });

  it('marks a missing post noindex, drops the canonical, leaves the rest alone', () => {
    const html = renderPostShell(template, 'gone', null);
    expect(meta(html, 'robots')).toBe('noindex, follow');
    expect(html).not.toContain('rel="canonical"');
    expect(meta(html, 'og:title')).toBe(meta(template, 'og:title'));
  });

  it('changes <body> only inside #root', () => {
    const html = renderPostShell(template, 'abc123', post);
    const outsideRoot = (s: string) => s.slice(s.indexOf('<body')).replace(/<div id="root">(?:(?!<div)[\s\S])*?<\/div>/, '');
    expect(outsideRoot(html)).toBe(outsideRoot(template));
  });

  it('puts the post into #root for crawlers that do not run JS', () => {
    const html = renderPostShell(template, 'abc123', { ...post, author: 'Dimitri', createdAt: new Date('2026-03-20T20:05:26Z') });
    const root = html.match(/<div id="root">([\s\S]*?)<\/main><\/div>/)?.[1] ?? '';
    expect(root).toContain('<h1');
    expect(root).toContain('ჩემი 5&quot; freestyle build');
    expect(root).toContain('Dimitri · 2026-03-20');
    expect(root).toContain('&lt;b&gt;bold&lt;/b&gt;');
  });

  it('adds Article structured data', () => {
    const html = renderPostShell(template, 'abc123', {
      ...post, author: 'Dimitri', authorId: 'u1', createdAt: new Date('2026-03-20T20:05:26Z'), commentsCount: 3,
    });
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const posting = blocks.find((b) => b['@type'] === 'Article');
    expect(posting).toMatchObject({
      publisher: { '@id': 'https://dronehub.ge/#organization' },
      headline: 'ჩემი 5" freestyle build',
      url: 'https://dronehub.ge/post/abc123',
      datePublished: '2026-03-20T20:05:26.000Z',
      author: { '@type': 'Person', name: 'Dimitri', url: 'https://dronehub.ge/u/u1' },
      image: [post.image],
      interactionStatistic: { userInteractionCount: 3 },
    });
  });

  it('adds NewsArticle structured data to a news-agent post created since the deploy', () => {
    const html = renderPostShell(template, 'news1', {
      ...post, author: 'DroneHub News', authorId: 'dronehub-news', source: 'news-agent',
      sourceUrl: 'https://example.com/report', createdAt: new Date('2026-12-01T08:00:00Z'),
      updatedAt: new Date('2026-12-01T09:00:00Z'),
    });
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const article = blocks.find((b) => b['@type'] === 'NewsArticle');
    expect(article).toMatchObject({
      url: 'https://dronehub.ge/post/news1',
      datePublished: '2026-12-01T08:00:00.000Z',
      dateModified: '2026-12-01T09:00:00.000Z',
      author: { '@type': 'Organization', name: 'DroneHub News' },
      publisher: { '@type': 'Organization', '@id': 'https://dronehub.ge/#organization' },
      isBasedOn: 'https://example.com/report',
    });
  });

  it('cannot be broken out of by a post containing </script>', () => {
    const html = renderPostShell(template, 'abc123', { title: 'x', content: '</script><script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('clears the home page body from a 404', () => {
    const withHome = template.replace('<div id="root"></div>', '<div id="root"><main><h1>Home</h1></main></div>');
    expect(renderPostShell(withHome, 'gone', null)).toContain('<div id="root"></div>');
  });
});

describe('summarize', () => {
  it('agrees with routeMeta.summarize, so prerendered and function-served posts match', () => {
    const text = 'ქართული ტექსტი '.repeat(30);
    expect(summarize(text)).toBe(routeSummarize(text));
  });

  it('flattens whitespace and caps at 160 characters', () => {
    expect(summarize('a\n\n  b')).toBe('a b');
    const long = summarize('x'.repeat(400));
    expect(long).toHaveLength(160);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('templateHost', () => {
  it('accepts production and this project’s preview channels', () => {
    expect(templateHost('dronehub.ge')).toBe('dronehub.ge');
    expect(templateHost('www.dronehub.ge')).toBe('www.dronehub.ge');
    expect(templateHost('dronehubgeorgia-a7bd5--pr3-claude-x-f4jw.web.app')).toBe('dronehubgeorgia-a7bd5--pr3-claude-x-f4jw.web.app');
  });

  it('falls back to production for any other host', () => {
    expect(templateHost('evil.example')).toBe('dronehub.ge');
    expect(templateHost('dronehub.ge.evil.example')).toBe('dronehub.ge');
    expect(templateHost('other-project--pr1.web.app')).toBe('dronehub.ge');
    expect(templateHost(undefined)).toBe('dronehub.ge');
  });
});

describe('POST_ID', () => {
  it('accepts Firestore auto-ids only', () => {
    expect(POST_ID.test('XdBQWreoF1mWa7HvPjH9')).toBe(true);
    expect(POST_ID.test('../users')).toBe(false);
    expect(POST_ID.test('')).toBe(false);
  });
});

describe('pageTitle mirror', () => {
  it.each(['მოკლე', 'x'.repeat(41), 'x'.repeat(42), 'დრონების ინჟინერიის ყოველდღიური ტექნიკური დაიჯესტი'])(
    'matches routeMeta for %s',
    (title) => expect(pageTitle(title)).toBe(routePageTitle(title)),
  );

  it('names an untitled post after its body', () => {
    const html = renderPostShell(template, 'abc123', { title: '', content: 'FPV  დრონის აწყობა' });
    expect(html).toContain('<title>FPV დრონის აწყობა | DroneHub Georgia</title>');
  });
});

describe('English post paths', () => {
  it('parses the language and id from either form', () => {
    expect(parsePostPath('/post/abc123')).toEqual({ language: 'ka', postId: 'abc123' });
    expect(parsePostPath('/en/post/abc123')).toEqual({ language: 'en', postId: 'abc123' });
    expect(parsePostPath('/en/post/abc123/extra')).toEqual({ language: 'en', postId: 'abc123' });
    expect(parsePostPath('/en/post/%E0%A4%A')).toEqual({ language: 'en', postId: '' });
    expect(parsePostPath('')).toEqual({ language: 'ka', postId: '' });
  });

  it('fills the shell of the request language', () => {
    expect(shellPath('en')).toBe('/en/index.html');
    expect(shellPath('ka')).toBe('/index.html');
  });

  it('drops the home page hreflang set and keeps the Georgian canonical', () => {
    const home = template.replace(
      /(<link rel="canonical" href="[^"]*" \/>)/,
      '$1\n    <link rel="alternate" hreflang="ka" href="https://dronehub.ge/" />\n    <link rel="alternate" hreflang="en" href="https://dronehub.ge/en" />',
    );
    expect(home).toContain('hreflang="en"');
    const html = renderPostShell(home, 'abc123', { title: 'T', content: 'c' });
    expect(html).not.toContain('hreflang=');
    expect(html).toContain('<link rel="canonical" href="https://dronehub.ge/post/abc123"');
    expect(renderPostShell(home, 'gone', null)).not.toContain('hreflang=');
  });
});

describe('renderPostShell links', () => {
  const post = { title: 'T', content: 'Body', authorId: 'u1', category: 'news' };

  it('links home, category, author and recent posts in the raw body, never the post itself', () => {
    const html = renderPostShell(template, 'abc123', post, {
      others: [{ id: 'abc123', title: 'Itself' }, { id: 'xyz', title: 'Other post' }],
    });
    const root = html.slice(html.indexOf('<div id="root">'));
    expect(root).toContain('<a href="/" ');
    expect(root).toContain('<a href="/category/news" ');
    expect(root).toContain('<a href="/u/u1" ');
    expect(root).toContain('<a href="/post/xyz" style="color:#7dd3fc">Other post</a>');
    expect(root).not.toContain('/post/abc123"');
  });

  it('links the Georgian category page from an English post', () => {
    const html = renderPostShell(template, 'abc123', post, { language: 'en' });
    const root = html.slice(html.indexOf('<div id="root">'));
    expect(root).toContain('<a href="/category/news" ');
    expect(root).not.toContain('/en/category/');
  });

  it('still links home when there are no recent posts', () => {
    const html = renderPostShell(template, 'abc123', { title: 'T', content: 'Body' });
    expect(html.slice(html.indexOf('<div id="root">'))).toContain('<a href="/" ');
  });

  it('adds no links to a 404', () => {
    const html = renderPostShell(template, 'gone', null, { others: [{ id: 'xyz', title: 'Other' }] });
    expect(html).toContain('<div id="root"></div>');
  });
});

describe('linkedPosts', () => {
  const ids = (list: Array<{ id: string }>) => list.map((post) => post.id);
  const p = (id: string) => ({ id });

  it('lists newer neighbours newest first, then older, then latest, never the post itself or twice', () => {
    const result = linkedPosts(
      {
        newer: [p('n1'), p('n2'), p('n3')],
        older: [p('o1'), p('o2')],
        latest: [p('n3'), p('self'), p('l1'), p('l2')],
      },
      'self',
    );
    expect(ids(result)).toEqual(['n3', 'n2', 'n1', 'o1', 'o2', 'l1', 'l2']);
  });

  it('caps the latest posts at LATEST_LINKED', () => {
    const latest = Array.from({ length: LATEST_LINKED + 3 }, (_, i) => p(`l${i}`));
    expect(linkedPosts({ latest }, 'self')).toHaveLength(LATEST_LINKED);
  });

  it('falls back to the latest posts when there are no neighbours', () => {
    expect(ids(linkedPosts({ latest: [p('a'), p('b')] }, 'a'))).toEqual(['b']);
  });

  it('leaves no post since the deploy without an incoming link (Ahrefs orphans, 2026-12-17)', () => {
    // 30 posts newest first; the first 20 were published after the deploy, so
    // only the function renders them and only its links can reach them.
    const all = Array.from({ length: 30 }, (_, i) => p(`post${String(i).padStart(2, '0')}`));
    const sinceDeploy = all.slice(0, 20);
    const incoming = new Map(all.map((post) => [post.id, 0]));
    sinceDeploy.forEach((post, index) => {
      const newer = all.slice(Math.max(0, index - NEIGHBOURS_EACH_SIDE), index).reverse();
      const older = all.slice(index + 1, index + 1 + NEIGHBOURS_EACH_SIDE);
      const latest = all.slice(0, LATEST_LINKED + 1);
      for (const linked of linkedPosts({ newer, older, latest }, post.id)) {
        incoming.set(linked.id, (incoming.get(linked.id) ?? 0) + 1);
      }
    });
    const orphans = sinceDeploy.filter((post) => (incoming.get(post.id) ?? 0) === 0);
    expect(ids(orphans)).toEqual([]);
  });
});
