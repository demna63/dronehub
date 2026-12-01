import { beforeEach, describe, expect, it } from 'vitest';
import { geohashForLocation } from 'geofire-common';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';
import { geohashRangesForViewport, isInViewport, type Viewport } from '../../src/utils/spotGeo';

interface SpotGeoModule {
  syncSpotGeohash: (db: unknown, id: string, after?: Record<string, unknown>) => Promise<string>;
}
const { syncSpotGeohash } = functionsModule<SpotGeoModule>('fly/spotGeo.js');

const VIEW: Viewport = { north: 41.80, south: 41.65, east: 44.90, west: 44.70 };
const EPS = 0.0005; // ~50 m

const put = async (id: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => {
  const data = { name: id, lat, lng, moderationStatus: 'approved', visibility: 'public', ...extra };
  await adminDb.doc(`spots/${id}`).set(data);
  await syncSpotGeohash(adminDb, id, data);
};

/** The same queries the SPA runs (spotsService.getSpotsInViewport), through the Admin SDK. */
const inViewport = async (v: Viewport, signedIn: boolean): Promise<string[]> => {
  const { ranges } = geohashRangesForViewport(v);
  const ids = new Set<string>();
  for (const [start, end] of ranges) {
    let q = adminDb.collection('spots').where('moderationStatus', '==', 'approved');
    if (!signedIn) q = q.where('visibility', '==', 'public');
    const snap = await q.orderBy('geohash').startAt(start).endAt(end).get();
    snap.docs.forEach((d: { id: string; get: (f: string) => number }) => {
      if (isInViewport({ lat: d.get('lat'), lng: d.get('lng') }, v)) ids.add(d.id);
    });
  }
  return [...ids].sort();
};

beforeEach(async () => { await clearEmulator(); });

describe('onSpotWritten: geohash', () => {
  it('writes the hash from lat/lng, and a second delivery is a no-op', async () => {
    const data = { name: 'a', lat: 41.7151, lng: 44.8271 };
    await adminDb.doc('spots/a').set(data);
    expect(await syncSpotGeohash(adminDb, 'a', data)).toBe('updated');
    const stored = (await adminDb.doc('spots/a').get()).data() ?? {};
    expect(stored.geohash).toBe(geohashForLocation([41.7151, 44.8271], 10));
    expect(await syncSpotGeohash(adminDb, 'a', stored)).toBe('unchanged');
  });

  it('rewrites a hash the position no longer matches (a moved pin, or a forged hash)', async () => {
    const data = { name: 'a', lat: 41.7151, lng: 44.8271, geohash: 'u000000000' };
    await adminDb.doc('spots/a').set(data);
    expect(await syncSpotGeohash(adminDb, 'a', data)).toBe('updated');
    expect((await adminDb.doc('spots/a').get()).get('geohash')).toBe(geohashForLocation([41.7151, 44.8271], 10));
  });

  it('ignores a deleted spot', async () => {
    expect(await syncSpotGeohash(adminDb, 'gone', undefined)).toBe('deleted');
  });
});

describe('viewport queries', () => {
  beforeEach(async () => {
    await Promise.all([
      put('centre', 41.725, 44.80),
      put('ne-corner-in', VIEW.north - EPS, VIEW.east - EPS),
      put('sw-corner-in', VIEW.south + EPS, VIEW.west + EPS),
      put('north-edge-out', VIEW.north + EPS, 44.80),
      put('east-edge-out', 41.725, VIEW.east + EPS),
      put('far', 41.6168, 41.6367), // Batumi
      put('pending', 41.72, 44.79, { moderationStatus: 'pending' }),
      put('members', 41.73, 44.81, { visibility: 'members' }),
    ]);
  });

  it('returns pins just inside every edge and nothing just outside', async () => {
    expect(await inViewport(VIEW, true)).toEqual(['centre', 'members', 'ne-corner-in', 'sw-corner-in']);
  });

  it('signed-out visitors do not get members-only pins', async () => {
    expect(await inViewport(VIEW, false)).toEqual(['centre', 'ne-corner-in', 'sw-corner-in']);
  });

  it('a pin at the exact edge is in', async () => {
    await put('exact-edge', VIEW.north, VIEW.west);
    expect(await inViewport(VIEW, true)).toContain('exact-edge');
  });
});
