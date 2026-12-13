import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// CommonJS modules from the Cloud Functions source (no test runner there).
import postSeo from '../../functions/postSeo.js';
import newsPost from '../../functions/newsPost.js';
import reputationConfig from '../../functions/config/reputation.json';

type Ld = Record<string, unknown>;
const { postJsonLd, jsonLdScript } = postSeo as {
  postJsonLd: (post: Record<string, unknown>, id: string, headline: string) => Ld;
  jsonLdScript: (ld: Ld) => string;
};
const { isNewsPost } = newsPost as { isNewsPost: (post: Record<string, unknown> | null | undefined) => boolean };

/** The site graph every page carries; a NewsArticle's publisher must point into it. */
const template = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
const siteGraph = JSON.parse(template.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? '{}') as {
  '@graph': Array<{ '@type': string; '@id': string; name: string; url: string }>;
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const newsPostData = {
  title: 'Schiebel Demonstrates CAMCOPTER S-100 as Drone Mothership',
  content: 'ტექსტი\n\nმეორე აბზაცი',
  image: 'https://firebasestorage.googleapis.com/v0/b/x/o/news.jpg',
  author: 'DroneHub News',
  authorId: 'dronehub-news',
  source: 'news-agent',
  sourceUrl: 'https://www.uasvision.com/2026/11/19/schiebel/',
  createdAt: '2026-11-19T08:00:00.000Z',
  updatedAt: new Date('2026-11-20T09:30:00Z'),
  commentsCount: 1,
};

/**
 * Google's Article structured data guidance: no required properties, but
 * headline (≤110 chars), image, datePublished/dateModified (ISO 8601) and
 * author (with a name) are recommended; publisher names the site.
 */
const expectGoogleArticle = (ld: Ld) => {
  expect(ld['@context']).toBe('https://schema.org');
  expect(['Article', 'NewsArticle', 'BlogPosting']).toContain(ld['@type']);
  expect(typeof ld.headline).toBe('string');
  expect(Array.from(ld.headline as string).length).toBeLessThanOrEqual(110);
  expect(ld.datePublished).toMatch(ISO);
  expect(ld.dateModified).toMatch(ISO);
  expect(ld.mainEntityOfPage).toBe(ld.url);
  const image = ld.image as string[];
  expect(image.length).toBeGreaterThan(0);
  for (const url of image) expect(url).toMatch(/^https:\/\//);
  const author = ld.author as { '@type': string; name: string };
  expect(['Person', 'Organization']).toContain(author['@type']);
  expect(author.name.trim()).not.toBe('');
  const publisher = ld.publisher as { '@type': string; '@id': string; name: string };
  expect(publisher['@type']).toBe('Organization');
  expect(publisher.name.trim()).not.toBe('');
};

describe('isNewsPost', () => {
  it('recognises the news agent by author, source or type', () => {
    expect(isNewsPost({ authorId: 'dronehub-news' })).toBe(true);
    expect(isNewsPost({ authorId: 'someone', source: 'news-agent' })).toBe(true);
    expect(isNewsPost({ authorId: 'someone', type: 'news' })).toBe(true);
    expect(isNewsPost({ authorId: 'someone', category: 'news' })).toBe(false);
    expect(isNewsPost(null)).toBe(false);
  });

  it('reads the same config the reputation counters use', () => {
    for (const uid of reputationConfig.newsPosts.authorUids) expect(isNewsPost({ authorId: uid })).toBe(true);
    for (const source of reputationConfig.newsPosts.sources) expect(isNewsPost({ source })).toBe(true);
  });
});

describe('postJsonLd: news-agent post', () => {
  const ld = postJsonLd(newsPostData, 'news00acc64c0343e269b8ba', newsPostData.title);

  it('is a NewsArticle that meets Google Article guidance', () => {
    expect(ld['@type']).toBe('NewsArticle');
    expectGoogleArticle(ld);
  });

  it('carries the page, dates, body, author, publisher and source', () => {
    expect(ld).toMatchObject({
      '@id': 'https://dronehub.ge/post/news00acc64c0343e269b8ba#article',
      url: 'https://dronehub.ge/post/news00acc64c0343e269b8ba',
      headline: newsPostData.title,
      articleBody: 'ტექსტი\n\nმეორე აბზაცი',
      datePublished: '2026-11-19T08:00:00.000Z',
      dateModified: '2026-11-20T09:30:00.000Z',
      author: { '@type': 'Organization', name: 'DroneHub News', url: 'https://dronehub.ge/u/dronehub-news' },
      isBasedOn: newsPostData.sourceUrl,
      image: [newsPostData.image],
      isPartOf: { '@id': 'https://dronehub.ge/#website' },
    });
    expect(ld).not.toHaveProperty('text');
  });

  it("names the publisher by the site graph's own Organization node", () => {
    const org = siteGraph['@graph'].find((node) => node['@type'] === 'Organization');
    expect(org).toBeDefined();
    expect(ld.publisher).toEqual({ '@type': 'Organization', '@id': org?.['@id'], name: org?.name, url: org?.url });
  });

  it('drops a source or image that is not https', () => {
    const plain = postJsonLd({ ...newsPostData, sourceUrl: 'javascript:alert(1)', image: 'http://x/y.jpg' }, 'n1', 'x');
    expect(plain).not.toHaveProperty('isBasedOn');
    expect(plain).not.toHaveProperty('image');
  });

  it('falls back to the site as author when the post names none', () => {
    const anonymous = postJsonLd({ ...newsPostData, author: '' }, 'n2', 'x');
    expect(anonymous.author).toMatchObject({ '@type': 'Organization', name: 'DroneHub Georgia' });
  });

  it('caps a long headline at 110 characters', () => {
    const long = postJsonLd(newsPostData, 'n3', 'ა'.repeat(200));
    expect(Array.from(long.headline as string)).toHaveLength(110);
  });
});

describe("postJsonLd: a member's post", () => {
  const member = {
    title: 'ჩემი 5" build', content: 'x', image: 'https://example.com/b.jpg', author: 'Dimitri', authorId: 'u1',
    sourceUrl: 'https://example.com/', createdAt: '2026-03-20T20:05:26.078Z', updatedAt: '2026-03-21T10:00:00.000Z',
  };
  const ld = postJsonLd(member, 'abc', member.title);

  it('is an Article that meets Google Article guidance', () => {
    expect(ld['@type']).toBe('Article');
    expectGoogleArticle(ld);
  });

  it('names the member as a Person author and the site as publisher', () => {
    expect(ld).toMatchObject({
      '@id': 'https://dronehub.ge/post/abc#article',
      articleBody: 'x',
      author: { '@type': 'Person', name: 'Dimitri', url: 'https://dronehub.ge/u/u1' },
      publisher: { '@type': 'Organization', '@id': 'https://dronehub.ge/#organization' },
    });
    // isBasedOn is for the news agent's source report, never a member's field.
    expect(ld).not.toHaveProperty('isBasedOn');
    expect(ld).not.toHaveProperty('text');
  });

  it('no post is a DiscussionForumPosting any more', () => {
    expect(ld['@type']).not.toBe('DiscussionForumPosting');
  });
});

describe('jsonLdScript', () => {
  it('round-trips a NewsArticle and cannot close its own <script>', () => {
    const ld = postJsonLd({ ...newsPostData, content: '</script><script>alert(1)</script>' }, 'n4', 'x');
    const tag = jsonLdScript(ld);
    expect(tag).not.toContain('</script><script>');
    const parsed = JSON.parse(tag.replace(/^<script type="application\/ld\+json">/, '').replace(/<\/script>$/, ''));
    expect(parsed.articleBody).toBe('</script><script>alert(1)</script>');
  });
});
