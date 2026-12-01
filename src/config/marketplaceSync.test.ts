import { describe, expect, it } from 'vitest';
import { MARKETPLACE_POLICY, type MarketplacePolicy } from './marketplace-policy';
import { desiredMarketplaceConfig, diffMarketplaceConfig } from './marketplaceSync';

const open = (): MarketplacePolicy => {
  const p = JSON.parse(JSON.stringify(MARKETPLACE_POLICY)) as MarketplacePolicy & Record<string, unknown>;
  const all = [...p.prohibited, ...p.restricted, ...p.categoryNotices].flatMap((r) => r.references).concat(p.shippingWarnings.lipo.references);
  for (const r of all) (r as { verified: boolean }).verified = true;
  return { ...p, reviewed: true, reviewedBy: 'x', reviewedAt: '2026-12-01T12:00:00Z' };
};

describe('sync-marketplace-policy', () => {
  it('writes reviewed = isMarketplaceOpen(), the version and reviewedAt', () => {
    expect(desiredMarketplaceConfig(open())).toEqual({ reviewed: true, version: 1, reviewedAt: '2026-12-01T12:00:00Z' });
    expect(desiredMarketplaceConfig({ ...open(), reviewedBy: null }).reviewed).toBe(false);
  });

  it('diff: legacy fields show as removed, matching fields and updatedAt are ignored', () => {
    const desired = desiredMarketplaceConfig(open());
    expect(diffMarketplaceConfig({ listingsEnabled: true, policyVersion: 1, version: 1, updatedAt: 'x' }, desired)).toEqual([
      { key: 'listingsEnabled', from: true, to: undefined },
      { key: 'policyVersion', from: 1, to: undefined },
      { key: 'reviewed', from: undefined, to: true },
      { key: 'reviewedAt', from: undefined, to: '2026-12-01T12:00:00Z' },
    ]);
    expect(diffMarketplaceConfig({ ...desired, updatedAt: 'y' }, desired)).toEqual([]);
    expect(diffMarketplaceConfig(null, desired)).toHaveLength(3);
  });
});
