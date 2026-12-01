import { describe, expect, it } from 'vitest';
import { PART_CATEGORIES, groupParts, normalizePart, partKey } from './partsTaxonomy';

describe('parts taxonomy', () => {
  it('has the agreed categories in order', () => {
    expect(PART_CATEGORIES).toEqual(['frame', 'motors', 'esc', 'fc', 'aio', 'vtx', 'camera', 'rx', 'antenna', 'props', 'battery', 'gps', 'other']);
  });

  it('normalizes whitespace and keeps case', () => {
    expect(normalizePart({ category: 'motors', brand: '  T-Motor ', model: 'F60   Pro  V' })).toEqual({ category: 'motors', brand: 'T-Motor', model: 'F60 Pro V' });
  });

  it.each([
    ['unknown category', { category: 'wings', brand: 'x', model: 'y' }],
    ['empty model', { category: 'fc', brand: 'SpeedyBee', model: '   ' }],
    ['model too long', { category: 'fc', brand: 'x', model: 'y'.repeat(81) }],
  ])('rejects %s', (_l, input) => expect(normalizePart(input)).toBeNull());

  it('partKey matches regardless of case and spacing', () => {
    expect(partKey({ brand: 'T-Motor', model: 'F60 Pro' })).toBe(partKey({ brand: ' t-motor', model: 'f60  PRO ' }));
  });

  it('groups in taxonomy order', () => {
    const grouped = groupParts([
      { category: 'vtx', brand: 'a', model: 'b' }, { category: 'frame', brand: 'c', model: 'd' }, { category: 'vtx', brand: 'e', model: 'f' },
    ]);
    expect(grouped.map(([c, l]) => [c, l.length])).toEqual([['frame', 1], ['vtx', 2]]);
  });
});

describe('labels', () => {
  it('every part category and frame type has ka and en labels', async () => {
    const { translations } = await import('../utils/translations');
    const { FRAME_TYPES } = await import('./buildSpec');
    for (const lang of ['ka', 'en'] as const) {
      for (const c of PART_CATEGORIES) expect(translations[lang][`part_category_${c}`]).toBeTruthy();
      for (const f of FRAME_TYPES) expect(translations[lang][`frame_type_${f}`]).toBeTruthy();
    }
  });
});
