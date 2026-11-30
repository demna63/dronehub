import { describe, expect, it } from 'vitest';
import { DEFAULT_SPOT_FILTERS, filterSpots, isFiltering } from './spotFilters';
import type { FlySpot } from '../types';

const spot = (id: string, extra: Partial<FlySpot> = {}): FlySpot => ({
  id, name: id, lat: 41.7, lng: 44.8, type: 'field', permission: 'public', access: 'open',
  visibility: 'public', moderationStatus: 'approved', authorId: 'a', ...extra,
});

const spots = [
  spot('Lisi', { disciplines: ['freestyle'] }),
  spot('Bando A', { type: 'bando', disciplines: ['freestyle', 'cinewhoop'] }),
  spot('Track', { type: 'track', disciplines: ['racing'] }),
];

describe('filterSpots', () => {
  it('no filters: everything, by name', () => {
    expect(filterSpots(spots, DEFAULT_SPOT_FILTERS, new Set()).map((s) => s.id)).toEqual(['Bando A', 'Lisi', 'Track']);
  });

  it('type, discipline, upcoming and name combine', () => {
    const f = { ...DEFAULT_SPOT_FILTERS, discipline: 'freestyle' };
    expect(filterSpots(spots, f, new Set()).map((s) => s.id)).toEqual(['Bando A', 'Lisi']);
    expect(filterSpots(spots, { ...f, type: 'bando' }, new Set()).map((s) => s.id)).toEqual(['Bando A']);
    expect(filterSpots(spots, { ...f, upcomingOnly: true }, new Set(['Lisi'])).map((s) => s.id)).toEqual(['Lisi']);
    expect(filterSpots(spots, { ...DEFAULT_SPOT_FILTERS, query: 'tra' }, new Set()).map((s) => s.id)).toEqual(['Track']);
  });

  it('a spot without disciplines never matches a discipline filter', () => {
    expect(filterSpots([spot('x')], { ...DEFAULT_SPOT_FILTERS, discipline: 'racing' }, new Set())).toEqual([]);
  });

  it('isFiltering', () => {
    expect(isFiltering(DEFAULT_SPOT_FILTERS)).toBe(false);
    expect(isFiltering({ ...DEFAULT_SPOT_FILTERS, query: ' ' })).toBe(false);
    expect(isFiltering({ ...DEFAULT_SPOT_FILTERS, upcomingOnly: true })).toBe(true);
  });
});
