import { distanceBetween, geohashQueryBounds } from 'geofire-common';

/** A map viewport, as Google Maps' `getBounds()` reports it. */
export interface Viewport {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

/** Above this, a viewport covers far more than Georgia; geohash ranges stop helping. */
export const MAX_QUERY_RADIUS_M = 400_000;

const cornersOf = (v: Viewport): [number, number][] => [
  [v.north, v.east], [v.north, v.west], [v.south, v.east], [v.south, v.west],
];

/** Centre of the viewport, also when it crosses the antimeridian (west > east). */
export const viewportCenter = (v: Viewport): LatLng => {
  const east = v.east < v.west ? v.east + 360 : v.east;
  let lng = (v.west + east) / 2;
  if (lng > 180) lng -= 360;
  return { lat: (v.north + v.south) / 2, lng };
};

/**
 * geohash [start, end] ranges covering the viewport: a circle around its centre
 * that reaches the farthest corner, capped at MAX_QUERY_RADIUS_M.
 */
export const geohashRangesForViewport = (v: Viewport): { center: LatLng; radiusM: number; ranges: [string, string][] } => {
  const center = viewportCenter(v);
  const c: [number, number] = [center.lat, center.lng];
  const radiusKm = Math.max(...cornersOf(v).map((corner) => distanceBetween(c, corner)));
  const radiusM = Math.min(Math.ceil(radiusKm * 1000), MAX_QUERY_RADIUS_M);
  return { center, radiusM, ranges: geohashQueryBounds(c, radiusM) as [string, string][] };
};

/**
 * Geohash ranges over-fetch (they are boxes around a circle). Keep only what is
 * actually inside the viewport, edges included.
 */
export const isInViewport = (p: LatLng, v: Viewport): boolean => {
  if (p.lat < v.south || p.lat > v.north) return false;
  return v.west <= v.east ? p.lng >= v.west && p.lng <= v.east : p.lng >= v.west || p.lng <= v.east;
};
