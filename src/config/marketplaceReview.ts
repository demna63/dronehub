import reputation from '../../functions/config/reputation.json';
import {
  MARKETPLACE_POLICY,
  flagListingText,
  restrictionsForCategory,
  type MarketplaceCategoryId,
  type PolicyFlag,
} from './marketplace-policy';

/**
 * How a listing's text and category are checked against the owner's policy.
 * Runs on the SERVER (bundled into functions/generated/shared.js) when a
 * listing is published, relisted or edited; the SPA uses the same function
 * only to warn the seller before sending.
 *
 * Owner's decision (2026-12-01, option "b"):
 *  - a PROHIBITED keyword, in any category → review, reason `policy-keyword`;
 *  - a RESTRICTED rule applies only when the category is in its `appliesTo`
 *    AND the text carries one of its keywords → review (if the rule
 *    `requiresModeration`), reason `restricted-category`.
 * Nothing is ever rejected automatically: a hit only sends the listing to the
 * moderators' queue (`pending-review`).
 */
export type ReviewReason = 'policy-keyword' | 'restricted-category';

export interface ListingReview {
  /** Flags that count for this category (one per rule). */
  readonly flags: readonly PolicyFlag[];
  /** null → no review needed. */
  readonly reason: ReviewReason | null;
  /** Restricted rules that apply to this listing (their buyerNotice is shown). */
  readonly restrictedRuleIds: readonly string[];
}

export function reviewListing(category: MarketplaceCategoryId, title: string, description: string): ListingReview {
  const applicable = new Map(restrictionsForCategory(category).map((r) => [r.id, r]));
  const flags = flagListingText(title, description)
    .filter((f) => f.kind === 'prohibited' || applicable.has(f.ruleId));
  const restrictedRuleIds = flags.filter((f) => f.kind === 'restricted').map((f) => f.ruleId);
  const reason: ReviewReason | null = flags.some((f) => f.kind === 'prohibited')
    ? 'policy-keyword'
    : restrictedRuleIds.some((id) => applicable.get(id)?.requiresModeration)
      ? 'restricted-category'
      : null;
  return { flags, reason, restrictedRuleIds };
}

/** buyerNotice texts for the restricted rules recorded on a listing. */
export const buyerNoticesFor = (ruleIds: readonly string[] | undefined) =>
  MARKETPLACE_POLICY.restricted.filter((r) => (ruleIds ?? []).includes(r.id)).map((r) => r.buyerNotice);

/**
 * domesticOnly: a listing's region is one of Georgia's regions — the profile
 * enum without `outside-georgia`.
 */
export const LISTING_REGIONS: readonly string[] = reputation.regions.filter((r) => r !== 'outside-georgia');
