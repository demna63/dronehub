/**
 * Marketplace policy — typed view of functions/config/marketplace-policy.json.
 *
 * The CONTENT here (prohibited and restricted categories, the LiPo shipping
 * warning, the terms) is written and reviewed by the site owner. Code only
 * reads it. While `reviewed` is not true, creating a listing is switched off
 * in the UI (`marketplaceOpen`), in the callables and in the rules (the
 * `config/marketplace` document stays disabled).
 */
import raw from '../../functions/config/marketplace-policy.json';

export interface LocalizedText { ka: string; en: string }

export interface RestrictedCategory {
  category: string;
  warning: LocalizedText;
}

export interface MarketplacePolicy {
  reviewed: boolean;
  version: number;
  prohibitedCategories: string[];
  restrictedCategories: RestrictedCategory[];
  shippingWarnings: { lipo: LocalizedText };
  terms: LocalizedText;
}

export const MARKETPLACE_POLICY: MarketplacePolicy = {
  reviewed: raw.reviewed === true,
  version: raw.version,
  prohibitedCategories: raw.prohibitedCategories as string[],
  restrictedCategories: raw.restrictedCategories as RestrictedCategory[],
  shippingWarnings: raw.shippingWarnings,
  terms: raw.terms,
};

/** The UI feature flag. The server checks the same thing independently. */
export const marketplaceOpen = (): boolean => MARKETPLACE_POLICY.reviewed;

export const isProhibitedCategory = (id: string): boolean => MARKETPLACE_POLICY.prohibitedCategories.includes(id);

export const restrictionFor = (id: string): RestrictedCategory | undefined =>
  MARKETPLACE_POLICY.restrictedCategories.find((r) => r.category === id);
