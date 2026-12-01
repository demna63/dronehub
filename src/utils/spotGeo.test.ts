import { describe, expect, it } from 'vitest';
import { geohashForLocation } from 'geofire-common';
import { MAX_QUERY_RADIUS_M, geohashRangesForViewport, isInViewport, viewportCenter } from './spotGeo';

const TBILISI = { north: 41.80, south: 41.65, east: 44.90, west: 44.70 };

const covered = (ranges: [string, string][], lat: number, lng: number) => {
  const hash = geohashForLocation([lat, lng], 10);
  return ranges.some(([start, end]) => hash >= start && hash <= end);
};

describe('geohashRangesForViewport', () => {
  it('covers every corner and the centre of the viewport', () => {
    const { ranges } = geohashRangesForViewport(TBILISI);
    for (const [lat, lng] of [[41.80, 44.90], [41.80, 44.70], [41.65, 44.90], [41.65, 44.70], [41.725, 44.80]]) {
      expect(covered(ranges, lat, lng)).toBe(true);
    }
  });

  it('caps the radius for a zoomed-out map', () => {
    const { radiusM } = geohashRangesForViewport({ north: 60, south: 20, east: 60, west: 20 });
    expect(radiusM).toBe(MAX_QUERY_RADIUS_M);
  });
});

describe('isInViewport', () => {
  it('keeps the edges and drops anything past them', () => {
    expect(isInViewport({ lat: 41.80, lng: 44.90 }, TBILISI)).toBe(true);
    expect(isInViewport({ lat: 41.8001, lng: 44.80 }, TBILISI)).toBe(false);
    expect(isInViewport({ lat: 41.70, lng: 44.6999 }, TBILISI)).toBe(false);
  });

  it('handles a viewport across the antimeridian', () => {
    const v = { north: 10, south: -10, east: -170, west: 170 };
    expect(isInViewport({ lat: 0, lng: 179 }, v)).toBe(true);
    expect(isInViewport({ lat: 0, lng: -175 }, v)).toBe(true);
    expect(isInViewport({ lat: 0, lng: 0 }, v)).toBe(false);
    expect(viewportCenter(v).lng).toBe(180);
  });
});
