/**
 * Server-side marketplace gate and limits.
 *
 * The policy and the category taxonomy are NOT defined here: they come from
 * src/config/marketplace-policy.ts and src/contracts/*, bundled into
 * functions/generated/shared.js (scripts/build-functions-shared.mjs) — the
 * same code the SPA runs. Listing creation is open only when the policy is
 * open (isMarketplaceOpen) AND the Firestore switch agrees.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const SHARED = require('../generated/shared');
const MARKET = require('../config/marketplace.json');

const { MARKETPLACE_POLICY: POLICY, LISTING_CATEGORIES, PART_CATEGORIES, LISTING_REGIONS, isMarketplaceOpen, isListingCategory, reviewListing } = SHARED;

const fail = (code, reason) => new HttpsError(code, reason, { reason });

/**
 * Throws unless listing creation is open: the deployed policy is open
 * (isMarketplaceOpen) AND config/marketplace — written by
 * scripts/sync-marketplace-policy.ts — says `reviewed: true` for this very
 * policy version. Pass `configSnap` read in the caller's transaction.
 */
const assertMarketplaceOpen = (configSnap) => {
  if (!isMarketplaceOpen()) throw fail('failed-precondition', 'marketplace-closed');
  if (!configSnap || !configSnap.exists || configSnap.get('reviewed') !== true || configSnap.get('version') !== POLICY.version) {
    throw fail('failed-precondition', 'marketplace-closed');
  }
};

/** The policy version a seller declaration must carry (config/marketplace.version). */
const currentPolicyVersion = (configSnap) => (configSnap && configSnap.exists ? configSnap.get('version') : undefined);

const clampTrust = (n) => String(Math.max(0, Math.min(3, Number(n) || 0)));
const activeListingLimit = (trust) => MARKET.limits.activeListingsByTrust[clampTrust(trust)];
const newThreadLimit = (trust) => MARKET.limits.newThreadsPerDayByTrust[clampTrust(trust)];

const categoryAllowed = (category) => isListingCategory(category);

module.exports = { SHARED, POLICY, MARKET, LISTING_CATEGORIES, PART_CATEGORIES, LISTING_REGIONS, reviewListing, currentPolicyVersion, assertMarketplaceOpen, activeListingLimit, newThreadLimit, categoryAllowed, fail };
