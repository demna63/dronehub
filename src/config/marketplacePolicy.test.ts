import { describe, expect, it } from 'vitest';
import {
  MARKETPLACE_POLICY, flagListingText, isMarketplaceOpen, unverifiedReferences, type MarketplacePolicy,
} from './marketplace-policy';
import { LISTING_REGIONS, reviewListing } from './marketplaceReview';
import { LISTING_CATEGORIES } from '../contracts/listingCategories';

const SCRIPT = { ka: /[Ⴀ-ჿ]/, ru: /[Ѐ-ӿ]/, en: /^[\x20-\x7E]+$/ } as const;
const RULES = [
  ...MARKETPLACE_POLICY.prohibited.map((r) => ({ rule: r, kind: 'prohibited' as const })),
  ...MARKETPLACE_POLICY.restricted.map((r) => ({ rule: r, kind: 'restricted' as const })),
];

describe('flagListingText — every rule, every keyword', () => {
  it.each(RULES.map(({ rule, kind }) => [rule.id, kind, rule.flagKeywords] as const))(
    '%s (%s): each keyword in a sentence flags this rule',
    (id, kind, keywords) => {
      for (const keyword of keywords) {
        const flags = flagListingText('Selling', `Item: ${keyword.toUpperCase()} — good state`);
        expect(flags, keyword).toContainEqual(expect.objectContaining({ ruleId: id, kind }));
      }
    },
  );

  it('every rule has keywords in each language it covers, and the ka/en/ru ones work', () => {
    let covered = 0;
    for (const { rule } of RULES) {
      for (const [lang, re] of Object.entries(SCRIPT)) {
        const kw = rule.flagKeywords.find((k) => re.test(k));
        if (!kw) continue;
        covered += 1;
        expect(flagListingText(kw, '').map((f) => f.ruleId), `${rule.id}/${lang}`).toContain(rule.id);
      }
    }
    expect(covered).toBeGreaterThanOrEqual(RULES.length * 2);
  });

  it('one rule gives one flag, however many of its keywords the text has', () => {
    const flags = flagListingText('jammer + spoofer', 'глушилка, РЭБ, ჯემერი');
    expect(flags.filter((f) => f.ruleId === 'jammers-spoofers')).toHaveLength(1);
  });

  it('harmless text has no flags', () => {
    expect(flagListingText('ELRS 2.4GHz receiver, used, works fine', '')).toEqual([]);
  });
});

describe('reviewListing — option (b): category AND keyword for restricted rules', () => {
  it('restricted category without its keyword → no review', () => {
    expect(reviewListing('camera', 'Caddx Ratel 2', 'FPV camera').reason).toBeNull();
    expect(reviewListing('complete-drone', 'DJI Mini 4 Pro', '').reason).toBeNull();
  });
  it('restricted keyword outside the rule categories → no review (e.g. thermal pad on an ESC)', () => {
    expect(reviewListing('esc', '4in1 ESC', 'thermal pad included').flags).toEqual([]);
  });
  it('restricted category + keyword → restricted-category', () => {
    expect(reviewListing('camera', 'FLIR thermal core', '')).toMatchObject({ reason: 'restricted-category', restrictedRuleIds: ['thermal-night-vision'] });
    expect(reviewListing('complete-drone', 'DJI Agras T40', '').reason).toBe('restricted-category');
  });
  it('a prohibited keyword in any category → policy-keyword (wins over restricted)', () => {
    expect(reviewListing('props', 'props', 'with drop system').reason).toBe('policy-keyword');
    expect(reviewListing('camera', 'thermal kamikaze', '').reason).toBe('policy-keyword');
  });
});

describe('isMarketplaceOpen', () => {
  const clone = (): MarketplacePolicy => JSON.parse(JSON.stringify(MARKETPLACE_POLICY));
  const verifiedAll = (p: MarketplacePolicy): MarketplacePolicy => {
    const q = JSON.parse(JSON.stringify(p));
    for (const list of [q.prohibited, q.restricted]) for (const r of list) for (const ref of r.references) ref.verified = true;
    for (const n of q.categoryNotices) for (const ref of n.references) ref.verified = true;
    for (const ref of q.shippingWarnings.lipo.references) ref.verified = true;
    return q;
  };
  const reviewed = (p: MarketplacePolicy): MarketplacePolicy => ({ ...p, reviewed: true, reviewedBy: 'x', reviewedAt: '2026-12-01T00:00:00Z' });

  it('false while one source is unverified', () => {
    const p = verifiedAll(reviewed(clone()));
    (p.restricted[0].references[0] as { verified: boolean }).verified = false;
    expect(unverifiedReferences(p)).toHaveLength(1);
    expect(isMarketplaceOpen(p)).toBe(false);
  });
  it('false without reviewedBy or reviewedAt', () => {
    const p = verifiedAll(reviewed(clone()));
    expect(isMarketplaceOpen({ ...p, reviewedBy: null })).toBe(false);
    expect(isMarketplaceOpen({ ...p, reviewedAt: null })).toBe(false);
    expect(isMarketplaceOpen({ ...p, reviewed: false })).toBe(false);
    expect(isMarketplaceOpen(p)).toBe(true);
  });
  it('the shipped file: open only once the owner has filled the phase-D fields', () => {
    expect(isMarketplaceOpen()).toBe(
      MARKETPLACE_POLICY.reviewed && MARKETPLACE_POLICY.reviewedBy !== null && MARKETPLACE_POLICY.reviewedAt !== null && unverifiedReferences().length === 0,
    );
  });
});

describe('policy shape', () => {
  it('every appliesTo / category id is a listing category', () => {
    const ids = LISTING_CATEGORIES as readonly string[];
    for (const r of MARKETPLACE_POLICY.restricted) for (const c of r.appliesTo) expect(ids).toContain(c);
    for (const n of MARKETPLACE_POLICY.categoryNotices) expect(ids).toContain(n.category);
    for (const c of MARKETPLACE_POLICY.shippingWarnings.lipo.appliesTo) expect(ids).toContain(c);
  });
  it('domesticOnly: listing regions are Georgia only', () => {
    expect(MARKETPLACE_POLICY.domesticOnly).toBe(true);
    expect(LISTING_REGIONS).not.toContain('outside-georgia');
    expect(LISTING_REGIONS).toHaveLength(11);
  });
});
