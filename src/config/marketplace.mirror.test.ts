import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXTRA_LISTING_CATEGORIES } from '../contracts/listingCategories';
import { MARKETPLACE } from './marketplace';
import { translations } from '../utils/translations';

const root = resolve(__dirname, '../..');
const jsFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  if (name === 'node_modules' || name === 'generated') return [];
  return statSync(p).isDirectory() ? jsFiles(p) : p.endsWith('.js') ? [p] : [];
});

describe('marketplace: one source', () => {
  it('no Cloud Function restates the category taxonomy or the policy (they come bundled from src/)', () => {
    for (const file of jsFiles(join(root, 'functions'))) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/'complete-drone',\s*'radio'|'frame',\s*'motors'/);
      expect(src, file).not.toMatch(/flagKeywords|marketplace-policy\.json/);
    }
  });

  it('firestore.rules do not restate the categories either', () => {
    expect(readFileSync(join(root, 'firestore.rules'), 'utf8')).not.toMatch(/'complete-drone'|'frame', 'motors'/);
  });

  it('every whole-item category and condition has ka and en labels', () => {
    for (const lang of ['ka', 'en'] as const) {
      for (const c of EXTRA_LISTING_CATEGORIES) expect(translations[lang][`listing_category_${c}`]).toBeTruthy();
      for (const c of MARKETPLACE.conditions) expect(translations[lang][`listing_condition_${c}`]).toBeTruthy();
    }
  });
});
