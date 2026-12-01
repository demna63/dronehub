/**
 * One-off: legacy marketplace POSTS (posts/* with category 'marketplace') →
 * TRADE listings, as DRAFTS for their sellers.
 *
 * - listings/{postId}: same id, so an old link can be mapped; status 'draft'.
 * - price → whole GEL (rounded; anything unreadable → 0, the seller fixes it).
 * - category is left EMPTY: the old sub-categories (drones/parts/goggles) do
 *   not map onto the new taxonomy, so the seller chooses before publishing.
 * - condition is mapped only when it is already one of the new ids; region
 *   (old free-text "location") is left empty. The editor asks for both.
 * - the old photo goes through the same pipeline as new uploads (EXIF/GPS
 *   stripped, ≤1600 px WebP) into listings/{uid}/{id}/; the old post keeps its image.
 * - the post gets `migratedToListing`; the feed already hides marketplace posts.
 *
 * Driven by scripts/migrate-trade.mjs (dry run by default). Re-running skips
 * posts already migrated.
 */
const { FieldValue } = require('firebase-admin/firestore');
const { MARKET } = require('./policy');
const { processImage, storeListingPhoto } = require('./photos');

const L = MARKET.listing;

const text = (v, max) => (typeof v === 'string' ? v.normalize('NFKC').replace(/[^\S\n]+/g, ' ').trim().slice(0, max) : '');

/** Storage object path inside a Firebase download URL, or null. */
const storagePathOf = (url) => {
  if (typeof url !== 'string') return null;
  const m = /\/o\/([^?#]+)/.exec(url);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
};

const wholeGel = (price) => {
  const n = Number(price);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), L.maxPriceGel) : 0;
};

/** Pure: the draft listing a legacy post becomes. */
const listingFromPost = (id, post) => ({
  sellerUid: post.authorId,
  title: text(post.title, L.titleMax) || 'Listing',
  description: text(post.content, L.descriptionMax),
  lang: post.lang === 'en' ? 'en' : 'ka',
  category: '',
  brand: text(post.brand, 80),
  model: '',
  condition: MARKET.conditions.includes(post.condition) ? post.condition : '',
  price: wholeGel(post.price),
  negotiable: false,
  region: '',
  photos: [],
  status: 'draft',
  legacyPostId: id,
});

const planMigration = async (db) => {
  const posts = await db.collection('posts').where('category', '==', 'marketplace').get();
  const plans = [];
  const skipped = { alreadyMigrated: 0, noOwner: 0 };
  for (const doc of posts.docs) {
    const post = doc.data();
    if (post.migratedToListing || (await db.doc(`listings/${doc.id}`).get()).exists) { skipped.alreadyMigrated += 1; continue; }
    if (typeof post.authorId !== 'string' || !post.authorId) { skipped.noOwner += 1; continue; }
    plans.push({ id: doc.id, after: listingFromPost(doc.id, post), photoPath: storagePathOf(post.image), oldPrice: post.price });
  }
  return { total: posts.size, plans, skipped };
};

/** Writes the plan. Each post: photo first (outside the transaction), then listing + marker together. */
const applyMigration = async (db, bucket, plan) => {
  const results = [];
  for (const p of plan.plans) {
    let photo = null;
    if (p.photoPath) {
      try {
        const [input] = await bucket.file(p.photoPath).download();
        const out = await processImage(input);
        photo = await storeListingPhoto(bucket, p.after.sellerUid, p.id, out.data);
      } catch {
        photo = null; // missing or undecodable: the seller adds a photo before publishing
      }
    }
    const created = await db.runTransaction(async (tx) => {
      const listingRef = db.doc(`listings/${p.id}`);
      const postRef = db.doc(`posts/${p.id}`);
      const [existing, post] = await Promise.all([tx.get(listingRef), tx.get(postRef)]);
      if (existing.exists || !post.exists || post.get('migratedToListing')) return false;
      const now = FieldValue.serverTimestamp();
      tx.create(listingRef, {
        ...p.after,
        ...(photo ? { photos: [photo.url], photoPaths: [photo.path] } : {}),
        createdAt: post.get('createdAt') || now, updatedAt: now, migratedAt: now,
      });
      tx.update(postRef, { migratedToListing: p.id });
      return true;
    });
    if (!created && photo) await bucket.file(photo.path).delete({ ignoreNotFound: true });
    results.push({ id: p.id, created, photo: Boolean(photo) });
  }
  return results;
};

module.exports = { planMigration, applyMigration, listingFromPost, storagePathOf, wholeGel };
