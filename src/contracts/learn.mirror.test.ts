import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PART_CATEGORIES } from './partsTaxonomy';

// Read as text: CI's unit job does not install functions/node_modules, so the
// module itself cannot be required here.
const source = readFileSync(resolve(__dirname, '../../functions/reputation/learn.js'), 'utf8');

describe('functions mirror the parts taxonomy', () => {
  it('the build counter knows the same part categories', () => {
    const match = /const PART_CATEGORIES = \[([^\]]*)\]/.exec(source);
    expect(match).not.toBeNull();
    const list = [...(match?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(list).toEqual([...PART_CATEGORIES]);
  });
});
