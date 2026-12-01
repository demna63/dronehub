import { PART_CATEGORIES } from './partsTaxonomy';

/**
 * Marketplace categories: the LEARN parts taxonomy (one source, no copy) plus
 * whole items. Cloud Functions get this module bundled
 * (src/shared/functionsShared.ts), so there is no second list.
 */
export const EXTRA_LISTING_CATEGORIES = ['complete-drone', 'radio', 'goggles', 'charger', 'tools', 'service'] as const;

export const LISTING_CATEGORIES = [...EXTRA_LISTING_CATEGORIES, ...PART_CATEGORIES] as const;
export type ListingCategory = (typeof LISTING_CATEGORIES)[number];

export const isListingCategory = (v: unknown): v is ListingCategory =>
  typeof v === 'string' && (LISTING_CATEGORIES as readonly string[]).includes(v);

/** Label key: parts reuse `part_category_*`; whole items have their own. */
export const listingCategoryLabelKey = (id: string): string =>
  (EXTRA_LISTING_CATEGORIES as readonly string[]).includes(id) ? `listing_category_${id}` : `part_category_${id}`;
