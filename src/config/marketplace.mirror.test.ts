import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXTRA_LISTING_CATEGORIES, LISTING_CATEGORIES } from '../contracts/listingCategories';
import { PART_CATEGORIES } from '../contracts/partsTaxonomy';
import { MARKETPLACE } from './marketplace';
import { MARKETPLACE_POLICY, marketplaceOpen } from './marketplace-policy';
import { translations } from '../utils/translations';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('marketplace config', () => {
  it('the UI flag follows the reviewed policy (the server checks it again with config/marketplace)', () => {
    expect(marketplaceOpen()).toBe(MARKETPLACE_POLICY.reviewed);
  });

  it('listing categories = whole items + the LEARN parts taxonomy (no copy)', () => {
    expect([...EXTRA_LISTING_CATEGORIES]).toEqual([...MARKETPLACE.extraCategories]);
    expect(LISTING_CATEGORIES.slice(EXTRA_LISTING_CATEGORIES.length)).toEqual([...PART_CATEGORIES]);
  });

  it('functions/trade/policy.js mirrors the parts list', () => {
    const m = /const PART_CATEGORIES = \[([^\]]*)\]/.exec(read('functions/trade/policy.js'));
    expect([...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1])).toEqual([...PART_CATEGORIES]);
  });

  it('firestore.rules restate the categories and conditions', () => {
    const rules = read('firestore.rules');
    const list = (fn: string) => {
      const m = new RegExp(`function ${fn}\\(\\) \\{\\s*return \\[([^\\]]*)\\]`).exec(rules);
      return [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
    };
    expect(list('listingCategoryIds')).toEqual([...LISTING_CATEGORIES]);
    expect(list('listingConditionIds')).toEqual([...MARKETPLACE.conditions]);
  });

  it('every category and condition has ka and en labels', () => {
    for (const lang of ['ka', 'en'] as const) {
      for (const c of EXTRA_LISTING_CATEGORIES) expect(translations[lang][`listing_category_${c}`]).toBeTruthy();
      for (const c of MARKETPLACE.conditions) expect(translations[lang][`listing_condition_${c}`]).toBeTruthy();
    }
  });
});
