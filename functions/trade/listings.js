/**
 * Listings: every write goes through these handlers (firestore.rules refuse
 * client writes), so the policy gate, the per-trust active-listing limit and
 * the status lifecycle are enforced in one transaction each.
 *
 * Lifecycle:  draft --publish--> active --(deal accepted)--> reserved --(completed)--> sold
 *             active --bump (every 7 days)--> active        active --withdraw--> draft
 *             active --(expiresAt, scheduler)--> expired --relist--> active
 *             active --markSold--> sold                    * --remove (seller)--> removed
 *             (≥3 reports → removed / pending-review, moderators restore)
 * Photos are added only by the image pipeline (photos.js).
 */
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { CONFIG: REP, trustLevelOf } = require('../reputation/core');
const { MARKET, assertMarketplaceOpen, activeListingLimit, categoryAllowed, fail } = require('./policy');

const DAY = 86_400_000;
const TX = { maxAttempts: 15 };
const LIVE = ['active', 'reserved'];
const L = MARKET.listing;

const str = (v, max, { required = false } = {}) => {
  const s = typeof v === 'string' ? v.normalize('NFKC').replace(/[^\S\n]+/g, ' ').trim() : '';
  if ((required && !s) || s.length > max) return null;
  return s;
};

/**
 * Validate the editable fields. Returns the clean patch or throws
 * invalid-argument with the field name.
 */
const cleanFields = (input) => {
  const f = input || {};
  const bad = (field) => { throw fail('invalid-argument', `bad-${field}`); };
  const title = str(f.title, L.titleMax, { required: true }); if (title === null) bad('title');
  const description = str(f.description, L.descriptionMax); if (description === null) bad('description');
  const brand = str(f.brand, 80); if (brand === null) bad('brand');
  const model = str(f.model, 80); if (model === null) bad('model');
  if (!['ka', 'en'].includes(f.lang)) bad('lang');
  if (!categoryAllowed(f.category)) bad('category');
  if (!MARKET.conditions.includes(f.condition)) bad('condition');
  if (!Number.isInteger(f.price) || f.price < 0 || f.price > L.maxPriceGel) bad('price');
  if (typeof f.negotiable !== 'boolean') bad('negotiable');
  if (!REP.regions.includes(f.region)) bad('region');
  if (f.buildId !== undefined && f.buildId !== null && (typeof f.buildId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(f.buildId))) bad('buildId');
  return {
    title, description, brand, model, lang: f.lang, category: f.category, condition: f.condition,
    price: f.price, negotiable: f.negotiable, region: f.region, buildId: f.buildId || null,
  };
};

const sellerOf = async (tx, db, uid) => {
  const user = await tx.get(db.doc(`users/${uid}`));
  if (!user.exists) throw fail('failed-precondition', 'no-profile');
  if (user.get('restricted') === true) throw fail('permission-denied', 'restricted');
  return user;
};

/**
 * Create a draft, or edit an existing listing's text fields (any status
 * except sold/removed). Creating needs the marketplace to be open.
 */
const saveListing = (db, { uid, listingId, fields }) => db.runTransaction(async (tx) => {
  const clean = cleanFields(fields);
  const ref = listingId ? db.doc(`listings/${listingId}`) : db.collection('listings').doc();
  const [existing, config, build] = await Promise.all([
    listingId ? tx.get(ref) : Promise.resolve(null),
    tx.get(db.doc('config/marketplace')),
    clean.buildId ? tx.get(db.doc(`builds/${clean.buildId}`)) : Promise.resolve(null),
  ]);
  await sellerOf(tx, db, uid);
  if (clean.buildId && (!build || !build.exists || build.get('ownerUid') !== uid)) throw fail('invalid-argument', 'bad-buildId');
  const now = FieldValue.serverTimestamp();
  const { buildId, ...rest } = clean;

  if (!existing) {
    assertMarketplaceOpen(config);
    tx.create(ref, { ...rest, ...(buildId ? { buildId } : {}), sellerUid: uid, photos: [], status: 'draft', createdAt: now, updatedAt: now });
    return { listingId: ref.id, status: 'draft' };
  }
  if (!existing.exists) throw fail('not-found', 'listing-not-found');
  if (existing.get('sellerUid') !== uid) throw fail('permission-denied', 'not-seller');
  if (['sold', 'removed'].includes(existing.get('status'))) throw fail('failed-precondition', 'listing-closed');
  tx.update(ref, { ...rest, buildId: buildId || FieldValue.delete(), updatedAt: now });
  return { listingId: ref.id, status: existing.get('status') };
}, TX);

/**
 * Name and avatar copied onto the listing when it goes live, because visitors
 * cannot read users/{uid}. Refreshed on publish, relist and bump.
 */
const sellerCard = (seller) => ({
  sellerName: String(seller.get('name') || '').slice(0, 80),
  sellerAvatar: String(seller.get('avatar') || '').slice(0, 500),
});

/** Active + reserved listings of a seller, read inside the transaction. */
const liveCount = async (tx, db, uid) =>
  (await tx.get(db.collection('listings').where('sellerUid', '==', uid).where('status', 'in', LIVE))).size;

/**
 * @param {{ uid: string, listingId: string, action: 'publish'|'bump'|'relist'|'withdraw'|'markSold'|'remove', nowMs?: number }} input
 */
const listingAction = (db, { uid, listingId, action, nowMs }) => db.runTransaction(async (tx) => {
  const now = nowMs ?? Date.now();
  const ref = db.doc(`listings/${listingId}`);
  const [listing, config] = await Promise.all([tx.get(ref), tx.get(db.doc('config/marketplace'))]);
  if (!listing.exists) throw fail('not-found', 'listing-not-found');
  if (listing.get('sellerUid') !== uid) throw fail('permission-denied', 'not-seller');
  const status = listing.get('status');
  const ts = Timestamp.fromMillis(now);
  const expires = Timestamp.fromMillis(now + L.expiryDays * DAY);

  const goLive = async (patch) => {
    assertMarketplaceOpen(config);
    const seller = await sellerOf(tx, db, uid);
    if (!categoryAllowed(listing.get('category'))) throw fail('failed-precondition', 'category-not-allowed');
    if ((listing.get('photos') || []).length < L.minPhotos) throw fail('failed-precondition', 'needs-photo');
    const trust = trustLevelOf(seller.data());
    if (await liveCount(tx, db, uid) >= activeListingLimit(trust)) throw fail('resource-exhausted', 'listing-limit');
    tx.update(ref, { ...patch, ...sellerCard(seller), status: 'active', expiresAt: expires, sortAt: ts, sellerTrusted: trust >= 1, updatedAt: ts });
  };

  switch (action) {
    case 'publish':
      if (status !== 'draft') throw fail('failed-precondition', 'bad-transition');
      await goLive({ publishedAt: ts });
      return { status: 'active' };
    case 'relist':
      if (status !== 'expired') throw fail('failed-precondition', 'bad-transition');
      await goLive({ relistedAt: ts });
      return { status: 'active' };
    case 'bump': {
      if (status !== 'active') throw fail('failed-precondition', 'bad-transition');
      const last = (listing.get('bumpedAt') || listing.get('publishedAt'));
      const lastMs = last && typeof last.toMillis === 'function' ? last.toMillis() : 0;
      if (now - lastMs < L.bumpEveryDays * DAY) throw fail('failed-precondition', 'bump-too-soon');
      const seller = await sellerOf(tx, db, uid);
      tx.update(ref, { bumpedAt: ts, sortAt: ts, expiresAt: expires, ...sellerCard(seller), sellerTrusted: trustLevelOf(seller.data()) >= 1, updatedAt: ts });
      return { status: 'active' };
    }
    case 'withdraw':
      if (status !== 'active') throw fail('failed-precondition', 'bad-transition');
      tx.update(ref, { status: 'draft', updatedAt: ts });
      return { status: 'draft' };
    case 'markSold':
      // A reserved listing is sold by completing its deal, not by hand.
      if (status !== 'active') throw fail('failed-precondition', 'bad-transition');
      tx.update(ref, { status: 'sold', soldAt: ts, updatedAt: ts });
      return { status: 'sold' };
    case 'remove':
      if (status === 'reserved') throw fail('failed-precondition', 'listing-reserved');
      if (status === 'removed') return { status };
      tx.update(ref, { status: 'removed', removedReason: 'seller', previousStatus: status, updatedAt: ts });
      return { status: 'removed' };
    default:
      throw fail('invalid-argument', 'bad-action');
  }
}, TX);

/** Scheduler: active listings past expiresAt → expired. Reserved ones are left alone. */
const expireListings = async (db, nowMs = Date.now()) => {
  const due = await db.collection('listings').where('status', '==', 'active').where('expiresAt', '<=', Timestamp.fromMillis(nowMs)).limit(500).get();
  let expired = 0;
  for (const doc of due.docs) {
    const changed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      const exp = fresh.get('expiresAt');
      if (fresh.get('status') !== 'active' || !exp || exp.toMillis() > nowMs) return false;
      tx.update(doc.ref, { status: 'expired', expiredAt: Timestamp.fromMillis(nowMs) });
      return true;
    });
    if (changed) expired += 1;
  }
  return { expired };
};

module.exports = { saveListing, listingAction, expireListings, cleanFields };
