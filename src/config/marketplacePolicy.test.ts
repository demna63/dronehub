import { describe, expect, it } from 'vitest';
import { MARKETPLACE_POLICY } from './marketplace-policy';
import { LISTING_CATEGORIES } from '../contracts/listingCategories';

/** Guards the owner-written policy file against typos that would silently do nothing. */
describe('marketplace-policy.json', () => {
  const ids = LISTING_CATEGORIES as readonly string[];

  it('names only real listing categories', () => {
    for (const id of MARKETPLACE_POLICY.prohibitedCategories) expect(ids).toContain(id);
    for (const r of MARKETPLACE_POLICY.restrictedCategories) expect(ids).toContain(r.category);
  });

  it('a category is either prohibited or restricted, never both, and listed once', () => {
    const restricted = MARKETPLACE_POLICY.restrictedCategories.map((r) => r.category);
    expect(new Set(restricted).size).toBe(restricted.length);
    for (const id of restricted) expect(MARKETPLACE_POLICY.prohibitedCategories).not.toContain(id);
  });

  it('every warning has both languages', () => {
    for (const r of MARKETPLACE_POLICY.restrictedCategories) {
      expect(r.warning.ka.trim()).not.toBe('');
      expect(r.warning.en.trim()).not.toBe('');
    }
  });

  it('cannot be marked reviewed without terms and the LiPo warning in both languages', () => {
    if (!MARKETPLACE_POLICY.reviewed) return;
    for (const text of [MARKETPLACE_POLICY.terms, MARKETPLACE_POLICY.shippingWarnings.lipo]) {
      expect(text.ka.trim()).not.toBe('');
      expect(text.en.trim()).not.toBe('');
    }
  });
});
