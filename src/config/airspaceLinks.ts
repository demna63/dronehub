/**
 * Where a pilot checks airspace before flying. Shown under every spot and
 * event as a neutral pointer, never as advice that a place is cleared.
 *
 * Entries with an empty url are not rendered; fill them in here once the
 * address is confirmed.
 */
export interface AirspaceLink {
  id: 'uas-gov' | 'free-sky' | 'dronehub-gcs';
  labelKey: string;
  url: string;
}

export const AIRSPACE_LINKS: readonly AirspaceLink[] = [
  // GCAA's unmanned-aircraft platform (registration, online test, rules).
  { id: 'uas-gov', labelKey: 'airspace_link_uas', url: 'https://uas.gov.ge/' },
  { id: 'free-sky', labelKey: 'airspace_link_free_sky', url: '' },
  { id: 'dronehub-gcs', labelKey: 'airspace_link_gcs', url: '' },
];

export const activeAirspaceLinks = (): readonly AirspaceLink[] => AIRSPACE_LINKS.filter((link) => link.url !== '');
