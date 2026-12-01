# Marketplace policy — how it works and how to change it

## One source
`src/config/marketplace-policy.ts` is the owner's policy (prohibited and restricted
rules, category notices, LiPo warning, seller declaration, safety notice, sources).
The SPA imports it; Cloud Functions get the same code bundled
(`src/shared/functionsShared.ts` → `functions/generated/shared.js`,
`scripts/build-functions-shared.mjs`, run by `firebase.json` predeploy). There is no
second copy. Code may change only the `MarketplaceCategoryId` import and, during a
review, the fields named below — never the rule texts, keywords or sources.

## What is enforced where
- `saveListing` / `listingAction` (server): the gate (`isMarketplaceOpen()` AND
  `config/marketplace { reviewed: true, version }`), the seller declaration for that
  version, Georgia-only regions, and the policy check (`reviewListing`, option b):
  a prohibited keyword in any category, or a restricted rule's keyword in one of its
  `appliesTo` categories → `pending-review`. Never an automatic refusal.
- `firestore.rules`: no client writes to `listings/*` at all; `pending-review` is
  visible only to the seller and moderators; `config/marketplace` is server-written.
- Moderators: `/moderation` → approve (→ active) or remove.

## Changing the policy (any change to the file's content)
1. Edit `src/config/marketplace-policy.ts` and raise `version` by 1.
2. Set `reviewed: false`, `reviewedBy: null`, `reviewedAt: null`; set
   `verified: false` on every reference whose claim or source changed.
3. Deploy functions + hosting, then sync:
   `npm run sync:marketplace -- --project dronehubgeorgia-a7bd5 --apply`.
   **The marketplace is closed from this moment** (reviewed:false), and sellers must
   re-accept the declaration for the new version on their next save.
4. The owner reviews (legal check of the sources): every `verified: true`,
   `reviewed: true`, `reviewedBy`, `reviewedAt` (ISO 8601, the commit date).
5. Deploy functions + hosting, then sync again with `--apply`. The marketplace opens.

Always run the sync first without `--apply` and read the diff.
