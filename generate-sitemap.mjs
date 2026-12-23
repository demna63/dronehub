import { SitemapStream, streamToPromise } from 'sitemap';
import { createWriteStream, existsSync } from 'fs';
import { resolve } from 'path';

const BASE_URL = 'https://dronehub.ge';
// Generated on every build and gitignored: a tracked copy changed on every
// build and blocked `git pull`. The local copy doubles as the offline fallback.
const OUTPUT = resolve('./public/sitemap.xml');

// 1. სტატიკური გვერდები
const staticPages = [
  { url: '/', changefreq: 'daily', priority: 1.0 },
  { url: '/market', changefreq: 'daily', priority: 0.9 },
  { url: '/marketplace/rules', changefreq: 'monthly', priority: 0.5 },
  { url: '/vlogs', changefreq: 'daily', priority: 0.8 },
  { url: '/tools', changefreq: 'weekly', priority: 0.8 },
  { url: '/tools/fpv-range', changefreq: 'monthly', priority: 0.8 },
  { url: '/tools/stl', changefreq: 'weekly', priority: 0.8 },
  { url: '/tools/battery-calc', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/channel-tuner', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/antenna-tuner', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/fresnel', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/unlocker', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/harmonics', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/zone-check', changefreq: 'monthly', priority: 0.7 },
  { url: '/tools/converter', changefreq: 'monthly', priority: 0.7 },
  { url: '/map', changefreq: 'weekly', priority: 0.8 },
  { url: '/events', changefreq: 'daily', priority: 0.6 },
  { url: '/builds', changefreq: 'daily', priority: 0.6 },
  { url: '/questions', changefreq: 'daily', priority: 0.6 },
  { url: '/regulations', changefreq: 'monthly', priority: 0.7 },
];

/**
 * Interface pages exist in Georgian (root) and English (/en). Each gets one
 * <url> per language, both listing the full reciprocal hreflang set, which is
 * what Google requires before it trusts either side. Must agree with
 * localizePath / languageAlternates in src/utils (the prerender writes the
 * same alternates into each page's <head>).
 */
const localized = (page) => {
  const enUrl = page.url === '/' ? '/en' : `/en${page.url}`;
  const links = [
    { lang: 'ka', url: `${BASE_URL}${page.url}` },
    { lang: 'en', url: `${BASE_URL}${enUrl}` },
    { lang: 'x-default', url: `${BASE_URL}${page.url}` },
  ];
  return [
    { ...page, links },
    { ...page, url: enUrl, links },
  ];
};

async function generateSitemap() {
  const dynamicPages = [];
  // Every post links its category and its author (functions/postSeo.js
  // postNav); both pages are prerendered, so both belong in the sitemap.
  const categories = new Set();
  const authors = new Set();

  // დინამიკური პოსტების წამოღება (თუ ქსელი ხელმისაწვდომია)
  // ყველა გვერდი nextPageToken-ით — ადრე მხოლოდ პირველი 100 პოსტი ხვდებოდა.
  try {
    const endpoint = 'https://firestore.googleapis.com/v1/projects/dronehubgeorgia-a7bd5/databases/(default)/documents/posts';
    let pageToken = '';
    do {
      const url = `${endpoint}?pageSize=300&mask.fieldPaths=title&mask.fieldPaths=content&mask.fieldPaths=image&mask.fieldPaths=category&mask.fieldPaths=subCategory&mask.fieldPaths=authorId${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Firestore ${res.status}`);
      const data = await res.json();
      for (const doc of data.documents ?? []) {
        const id = doc.name.split('/').pop();
        // A document with neither title nor content is not a post (e.g. the
        // rating fields left behind by a deleted one); the app 404s on it.
        const hasText = Boolean(doc.fields?.title?.stringValue?.trim() || doc.fields?.content?.stringValue?.trim());
        if (id && hasText) {
          // Same rule as categoryIdOf in build/seoPrerender.ts.
          const category = (doc.fields?.subCategory?.stringValue || doc.fields?.category?.stringValue || '').trim();
          const authorId = doc.fields?.authorId?.stringValue?.trim() ?? '';
          if (category) categories.add(category);
          if (authorId) authors.add(authorId);
          // <image:image> lets Google Images attribute the post's picture to its page.
          const image = doc.fields?.image?.stringValue ?? '';
          dynamicPages.push({
            url: `/post/${id}`,
            changefreq: 'weekly',
            priority: 0.6,
            lastmod: doc.updateTime,
            ...(image.startsWith('https://') ? { img: [{ url: image }] } : {}),
          });
        }
      }
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
  } catch (err) {
    // ოფლაინ ბილდისას არსებულ sitemap-ს არ ვეხებით: პოსტების გარეშე
    // გადაწერა Google-ს ყველა პოსტის URL-ს დაუკარგავდა.
    if (existsSync(OUTPUT)) {
      console.warn(`⚠️ პოსტები ვერ წამოვიღე (${err.message}) — public/sitemap.xml უცვლელი დარჩა.`);
      return;
    }
    console.warn(`⚠️ პოსტები ვერ წამოვიღე (${err.message}) და წინა sitemap არ არსებობს — sitemap მხოლოდ სტატიკური გვერდებით შეიქმნება.`);
  }

  // Posts are user content in their author's language: one URL each, no
  // alternates (see hasLanguageAlternates in src/utils/routeMeta.ts). A
  // category page is a list of those posts and a profile is user content, so
  // both have one, Georgian, URL like a post. Listing /en/category/* made
  // Google fold each English copy into the Georgian one.
  const categoryPages = [...categories].sort().map((category) => ({
    url: `/category/${encodeURIComponent(category)}`,
    changefreq: 'daily',
    priority: 0.7,
  }));
  const authorPages = [...authors].sort().map((authorId) => ({
    url: `/u/${encodeURIComponent(authorId)}`,
    changefreq: 'weekly',
    priority: 0.4,
  }));
  const allPages = [...staticPages.flatMap(localized), ...categoryPages, ...authorPages, ...dynamicPages];

  const sitemapStream = new SitemapStream({ hostname: BASE_URL });
  const writeStream = createWriteStream(OUTPUT);

  sitemapStream.pipe(writeStream);

  allPages.forEach(page => sitemapStream.write(page));
  sitemapStream.end();

  await streamToPromise(sitemapStream);
  console.log(`✅ sitemap.xml წარმატებით შეიქმნა public/ საქაღალდეში (${allPages.length} გვერდი)!`);
}

generateSitemap().catch(console.error);
