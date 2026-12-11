import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// CommonJS modules from the Cloud Functions source; tested here because the
// functions package has no test runner of its own.
import postsSitemap from '../../functions/postsSitemap.js';
import postMeta from '../../functions/postMeta.js';

const { renderPostsSitemap } = postsSitemap as {
  renderPostsSitemap: (
    posts: Array<{ id: string; title?: string; content?: string; image?: string; updatedAt?: Date | string | null }>,
    postId: RegExp,
  ) => string;
};
const { POST_ID } = postMeta as { POST_ID: RegExp };

const root = resolve(__dirname, '../..');

describe('renderPostsSitemap', () => {
  it('lists real posts with lastmod and image, escaped', () => {
    const xml = renderPostsSitemap(
      [
        {
          id: 'news00acc64c0343e269b8ba',
          title: 'T',
          image: 'https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg?alt=media&token=1',
          updatedAt: new Date('2026-12-11T08:00:00Z'),
        },
        { id: 'abc', content: 'body only' },
      ],
      POST_ID,
    );
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<loc>https://dronehub.ge/post/news00acc64c0343e269b8ba</loc><lastmod>2026-12-11T08:00:00.000Z</lastmod>');
    expect(xml).toContain('<image:loc>https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg?alt=media&amp;token=1</image:loc>');
    expect(xml).toContain('<loc>https://dronehub.ge/post/abc</loc><changefreq>');
  });

  it('leaves out empty documents, ids postMeta would 404 and non-https images', () => {
    const xml = renderPostsSitemap(
      [
        { id: 'empty', title: ' ', content: '' },
        { id: 'bad-id', title: 'T' },
        { id: 'ok', title: 'T', image: 'data:image/png;base64,AAAA', updatedAt: 'not a date' },
      ],
      POST_ID,
    );
    expect(xml).not.toContain('/post/empty');
    expect(xml).not.toContain('/post/bad-id');
    expect(xml).toContain('<loc>https://dronehub.ge/post/ok</loc><changefreq>');
    expect(xml).not.toContain('image:image>');
  });

  it('is a valid empty urlset with no posts', () => {
    expect(renderPostsSitemap([], POST_ID)).toMatch(/<urlset [^>]+><\/urlset>\n$/);
  });
});

describe('live posts sitemap wiring', () => {
  it('is rewritten to the postsSitemap function and named in robots.txt', () => {
    const firebase = JSON.parse(readFileSync(resolve(root, 'firebase.json'), 'utf8')) as {
      hosting: { rewrites: Array<{ source?: string; function?: { functionId?: string } }> };
    };
    const rewrite = firebase.hosting.rewrites.find((r) => r.source === '/sitemap-posts.xml');
    expect(rewrite?.function?.functionId).toBe('postsSitemap');
    expect(readFileSync(resolve(root, 'functions/index.js'), 'utf8')).toContain('exports.postsSitemap =');
    expect(readFileSync(resolve(root, 'public/robots.txt'), 'utf8')).toContain('Sitemap: https://dronehub.ge/sitemap-posts.xml');
  });
});
