/**
 * Server-side marketplace gate and limits. Listing creation is open only when
 * the reviewed policy (config/marketplace-policy.json `reviewed: true`) AND the
 * Firestore switch `config/marketplace.listingsEnabled == true` both say so —
 * the same document firestore.rules reads.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const POLICY = require('../config/marketplace-policy.json');
const MARKET = require('../config/marketplace.json');

const PART_CATEGORIES = ['frame', 'motors', 'esc', 'fc', 'aio', 'vtx', 'camera', 'rx', 'antenna', 'props', 'battery', 'gps', 'other'];
const LISTING_CATEGORIES = [...MARKET.extraCategories, ...PART_CATEGORIES];

const fail = (code, reason) => new HttpsError(code, reason, { reason });

/** Throws unless listing creation is open. Pass `configSnap` read in the caller's transaction. */
const assertMarketplaceOpen = (configSnap) => {
  if (POLICY.reviewed !== true) throw fail('failed-precondition', 'marketplace-closed');
  if (!configSnap || !configSnap.exists || configSnap.get('listingsEnabled') !== true) throw fail('failed-precondition', 'marketplace-closed');
};

const clampTrust = (n) => String(Math.max(0, Math.min(3, Number(n) || 0)));
const activeListingLimit = (trust) => MARKET.limits.activeListingsByTrust[clampTrust(trust)];
const newThreadLimit = (trust) => MARKET.limits.newThreadsPerDayByTrust[clampTrust(trust)];

const categoryAllowed = (category) =>
  LISTING_CATEGORIES.includes(category) && !(POLICY.prohibitedCategories || []).includes(category);

module.exports = { POLICY, MARKET, LISTING_CATEGORIES, PART_CATEGORIES, assertMarketplaceOpen, activeListingLimit, newThreadLimit, categoryAllowed, fail };
