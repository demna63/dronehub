/**
 * The ONE bridge from SPA source to Cloud Functions. Functions are plain
 * CommonJS without a TypeScript build, so this entry is bundled by
 * scripts/build-functions-shared.mjs into functions/generated/shared.js
 * (gitignored; rebuilt by firebase.json `predeploy` and before emulator tests).
 * Anything the server must agree on with the browser is exported from here —
 * never copied into functions/.
 */
export {
  MARKETPLACE_POLICY,
  flagListingText,
  restrictionsForCategory,
  noticesForCategory,
  unverifiedReferences,
  isMarketplaceOpen,
} from '../config/marketplace-policy';
export { desiredMarketplaceConfig, diffMarketplaceConfig } from '../config/marketplaceSync';
export { reviewListing, buyerNoticesFor, LISTING_REGIONS } from '../config/marketplaceReview';
export { LISTING_CATEGORIES, EXTRA_LISTING_CATEGORIES, isListingCategory } from '../contracts/listingCategories';
export { PART_CATEGORIES } from '../contracts/partsTaxonomy';
