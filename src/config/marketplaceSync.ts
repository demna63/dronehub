import { MARKETPLACE_POLICY, isMarketplaceOpen, type MarketplacePolicy } from './marketplace-policy';

/**
 * What scripts/sync-marketplace-policy.ts writes to config/marketplace — the
 * document firestore.rules and the Cloud Functions read. Pure, so it is
 * unit-tested; the script only reads, prints the diff and (on --apply) writes.
 */
export interface MarketplaceConfigDoc {
  reviewed: boolean;
  version: number;
  reviewedAt: string | null;
}

export const desiredMarketplaceConfig = (policy: MarketplacePolicy = MARKETPLACE_POLICY): MarketplaceConfigDoc => ({
  reviewed: isMarketplaceOpen(policy),
  version: policy.version,
  reviewedAt: policy.reviewedAt,
});

export interface ConfigChange {
  key: string;
  from: unknown;
  to: unknown;
}

/**
 * Field-by-field difference between the stored document and the desired one.
 * Keys the desired document does not have (older fields such as
 * `listingsEnabled`) show as removed (`to: undefined`): the sync replaces the
 * whole document.
 */
export const diffMarketplaceConfig = (current: Record<string, unknown> | null, desired: MarketplaceConfigDoc): ConfigChange[] => {
  const before = current ?? {};
  const keys = [...new Set([...Object.keys(before).filter((k) => k !== 'updatedAt'), ...Object.keys(desired)])].sort();
  return keys
    .map((key) => ({ key, from: before[key], to: (desired as unknown as Record<string, unknown>)[key] }))
    .filter((c) => JSON.stringify(c.from) !== JSON.stringify(c.to));
};
