# Runbook — launch (stages 1–4 + marketplace policy)

Every step needs the owner's explicit go-ahead; one approval does not cover the next.
Project: `dronehubgeorgia-a7bd5`. Run from `--main` on `main` after `git pull`,
with `npm ci && npm ci --prefix functions` done.

## Before
- Commit hash being deployed; the list of migrations and their state
  (`migrate-fly`, `migrate-learn`, `migrate-trade` — all applied before this launch).
- Backfill dry run diff: `node scripts/backfill-reputation.mjs` (no `--apply`).
- Short list of changes (PR description).

## Steps
1. Rules + indexes: `firebase deploy --only firestore:rules,firestore:indexes --project dronehubgeorgia-a7bd5`.
   Wait until every index is READY (Console → Firestore → Indexes).
   From here until step 6 the marketplace is closed: rules/functions read
   `config/marketplace.reviewed`, which the old document does not have.
2. Functions: `firebase deploy --only functions,storage --project dronehubgeorgia-a7bd5`
   (predeploy bundles the policy). Watch logs for 10 minutes:
   `firebase functions:log --project dronehubgeorgia-a7bd5` — no trigger errors.
3. Backfill (stages 1–3 stats): dry run, show the diff, then `--apply` only with approval.
4. Hosting: `npm run deploy:hosting`.
5. Smoke test on the owner's account: profile → spot → event → build → Q&A; the
   news agent's latest auto-post shows in ka and en.
6. Marketplace: `npm run sync:marketplace -- --project dronehubgeorgia-a7bd5` (read the
   diff), then the same with `--apply`. The marketplace opens.
7. Smoke test: listing with harmless text → active · listing with a thermal camera →
   pending-review · saving without the declaration → refused.

## Rollback
Trigger it on: trigger errors > 1% · wrong stats changes · the news agent's publish
fails · a listing goes public bypassing moderation.

- **Marketplace:** set `reviewed: false` in `src/config/marketplace-policy.ts`
  (temporarily), `npm run sync:marketplace -- --project dronehubgeorgia-a7bd5 --apply`.
  The marketplace closes; no data is lost (listings keep their status).
- **Hosting:** Console → Hosting → release history → roll back to the previous release
  (or redeploy the previous commit / a preview channel).
- **Functions and rules:** check out the previous commit and redeploy
  `functions` / `firestore:rules` — with the owner's approval.
