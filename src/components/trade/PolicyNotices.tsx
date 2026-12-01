import React from 'react';
import { Info, ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { MARKETPLACE_POLICY, noticesForCategory, type MarketplaceCategoryId } from '../../config/marketplace-policy';
import { buyerNoticesFor } from '../../config/marketplaceReview';
import { isListingCategory } from '../../contracts/listingCategories';

/**
 * Notices from the owner's marketplace policy, rendered as the policy says —
 * no text of their own. Every string comes from MARKETPLACE_POLICY.
 */

const NOTE = 'flex gap-3 rounded-xl border border-white/10 bg-surface-2 p-3 text-xs text-ink-2';

/** The policy's safety notice (shown on every listing and thread). */
export const SafetyNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { language } = useLanguage();
  return (
    <aside role="note" className={`${NOTE} ${className}`}>
      <ShieldAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-3" />
      <p>{MARKETPLACE_POLICY.safetyNotice[language]}</p>
    </aside>
  );
};

/** Category notices (incl. the LiPo shipping warning) and, on a listing, its restricted-rule buyer notices. */
export const CategoryNotices: React.FC<{ category: string; restrictedRuleIds?: readonly string[] }> = ({ category, restrictedRuleIds }) => {
  const { language } = useLanguage();
  const texts = [
    ...(isListingCategory(category) ? noticesForCategory(category as MarketplaceCategoryId) : []),
    ...buyerNoticesFor(restrictedRuleIds),
  ];
  if (texts.length === 0) return null;
  return (
    <div className="space-y-2">
      {texts.map((text) => (
        <aside key={text.en} role="note" className={NOTE}>
          <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-3" />
          <p>{text[language]}</p>
        </aside>
      ))}
    </div>
  );
};
