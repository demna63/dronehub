import type { FlySpot } from '../types';

export interface SpotFilters {
  /** 'all' or a spot type id. */
  type: string;
  /** 'all' or a discipline id. */
  discipline: string;
  /** Only spots with a scheduled flight coming up. */
  upcomingOnly: boolean;
  /** Free-text match on the name. */
  query: string;
}

export const DEFAULT_SPOT_FILTERS: SpotFilters = { type: 'all', discipline: 'all', upcomingOnly: false, query: '' };

export const isFiltering = (f: SpotFilters): boolean =>
  f.type !== 'all' || f.discipline !== 'all' || f.upcomingOnly || f.query.trim() !== '';

/** Pure: the map, the list and the empty state all read the same result. */
export const filterSpots = (
  spots: readonly FlySpot[],
  f: SpotFilters,
  upcomingSpotIds: ReadonlySet<string>,
): FlySpot[] => {
  const q = f.query.trim().toLocaleLowerCase();
  return spots
    .filter((s) => f.type === 'all' || s.type === f.type)
    .filter((s) => f.discipline === 'all' || (s.disciplines ?? []).includes(f.discipline))
    .filter((s) => !f.upcomingOnly || upcomingSpotIds.has(s.id))
    .filter((s) => q === '' || s.name.toLocaleLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
};
