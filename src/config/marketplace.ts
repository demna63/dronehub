import raw from '../../functions/config/marketplace.json';

/** Marketplace mechanics shared with functions/ (limits, photo pipeline, expiry). */
export const MARKETPLACE = {
  limits: raw.limits,
  listing: raw.listing,
  photo: raw.photo,
  messageMax: raw.messageMax,
  reportsToAutoHide: raw.reportsToAutoHide,
  conditions: raw.conditions as readonly string[],
  extraCategories: raw.extraCategories as readonly string[],
} as const;

export const activeListingLimit = (trustLevel: number): number =>
  (MARKETPLACE.limits.activeListingsByTrust as Record<string, number>)[String(Math.max(0, Math.min(3, trustLevel)))] ?? 2;
