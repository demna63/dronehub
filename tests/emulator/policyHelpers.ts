import { functionsModule } from './adminEnv';

/**
 * The marketplace policy object the Cloud Functions use — the very object
 * functions/generated/shared.js exports (same require cache), so changing it
 * here is what editing src/config/marketplace-policy.ts would do.
 */
interface Ref { verified: boolean }
interface Policy {
  version: number; reviewed: boolean; reviewedBy: string | null; reviewedAt: string | null;
  prohibited: Array<{ references: Ref[] }>; restricted: Array<{ references: Ref[] }>;
  categoryNotices: Array<{ references: Ref[] }>; shippingWarnings: { lipo: { references: Ref[] } };
}
export const shared = functionsModule<{
  MARKETPLACE_POLICY: Policy;
  isMarketplaceOpen: () => boolean;
  flagListingText: (t: string, d: string) => Array<{ ruleId: string; kind: string; keyword: string }>;
}>('generated/shared.js');
export const policy = shared.MARKETPLACE_POLICY;

const refs = (): Ref[] => [
  ...policy.prohibited.flatMap((r) => r.references), ...policy.restricted.flatMap((r) => r.references),
  ...policy.categoryNotices.flatMap((n) => n.references), ...policy.shippingWarnings.lipo.references,
];
const shipped = { reviewed: policy.reviewed, reviewedBy: policy.reviewedBy, reviewedAt: policy.reviewedAt, verified: refs().map((r) => r.verified) };

const set = (open: boolean) => {
  policy.reviewed = open;
  policy.reviewedBy = open ? 'test' : null;
  policy.reviewedAt = open ? '2026-12-01T00:00:00Z' : null;
  for (const r of refs()) r.verified = open;
};
/** What the owner's review does: reviewed + reviewer + date + every source verified. */
export const openPolicy = () => set(true);
export const closePolicy = () => set(false);
export const restorePolicy = () => {
  policy.reviewed = shipped.reviewed; policy.reviewedBy = shipped.reviewedBy; policy.reviewedAt = shipped.reviewedAt;
  refs().forEach((r, i) => { r.verified = shipped.verified[i]; });
};
