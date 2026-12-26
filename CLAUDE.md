# CLAUDE.md — dronehub.ge (community site)

## რა არის ეს პროექტი
**dronehub.ge** — DroneHub Georgia-ს ქართული FPV/დრონების community საიტი.
ფუნქციები: რუკა, პოსტები, ხელსაწყოები, marketplace, chat, wiki.
Hosting: **Firebase** (`dronehubgeorgia-a7bd5` → `dronehub.ge`).

## სტეკი
- React 18 + TypeScript + Vite 7
- Tailwind CSS 3, Framer Motion
- Firebase 13: Auth, Firestore, Storage, Hosting, Functions (Node 22, firebase-admin 14, firebase-functions 7)
- Google Maps via `@vis.gl/react-google-maps` (რუკა; Maps JS API loads at runtime)
- React Router v7, custom i18n (ka/en)
- Vitest 4 + Testing Library, ESLint 8 + typescript-eslint 8

## Build / Dev / Deploy
```bash
npm install
npm run dev          # port 4173
npm run build
npm run deploy:hosting
firebase deploy --only firestore:rules,storage,functions  # rules/functions (Storage target is `storage`)
```
**Deploy order: functions before hosting.** `firebase.json` rewrites `/post/**` to the
`postMeta` function and `/sitemap-posts.xml` to `postsSitemap`; Hosting refuses a release whose rewrite names a function that
does not exist yet.

## არქიტექტურა
- `src/components/` — UI
- `src/routes/AppRoutes.tsx` — routing; `src/routes/LocaleRouter.tsx` — router + URL-driven language
- `src/components/ToolsHub.tsx` — nested `/tools/*` tools
- `src/config/ecosystemLinks.ts` — cross-site nav (main, PID, VTX)
- `src/lib/firebase/` — Firebase init
- `functions/index.js` — thin wrappers: `geminiProxy` (production AI), `ratePostV2`,
  `onCommentCreated`/`onCommentDeleted`, `backfillPosts`, `postMeta`, and the reputation
  functions below
- `functions/rating.js` — the `ratePostV2` transaction (also moves the author's post score)
- `functions/reputation/` — pilot reputation: `learn.js` (builds, post score), `fly.js`
  (`checkInToEvent`, `confirmAttendance`), `trade.js` (`onDealWritten`, `onReviewCreated`),
  `moderation.js` (`moderateUser`), `recent.js` (`recomputeRecentReputation`, daily),
  `backfill.js` (one-off, via `scripts/backfill-reputation.mjs`; not a function)
- `functions/config/reputation.json` — the ONE place for vote weights, check-in window/radius,
  trust thresholds and the region/discipline/protocol enums (SPA reads it via
  `src/config/reputation.ts`)
- `functions/trade/` — TRADE classifieds: `policy.js` (gate, limits), `listings.js`
  (`saveListing`, `listingAction`, `expireListings`), `photos.js` (EXIF strip),
  `dealMachine.js` + `deals.js` (`dealAction`), `threads.js` (`startThread`,
  `onThreadMessageCreated`), `reports.js` (`onReportCreated`, `moderateListing`),
  `migrate.js` (one-off, via `scripts/migrate-trade.mjs`)
- `src/config/marketplace-policy.ts` — owner's marketplace policy (single source);
  `src/config/marketplaceReview.ts` — how it is applied; `functions/config/marketplace.json` —
  limits and mechanics; `scripts/sync-marketplace-policy.ts` — writes `config/marketplace`
- `functions/postMeta.js` — per-post `<head>` for posts created since the last deploy, and a
  real 404 for unknown post ids; such a post links to its 3 neighbours on each side in time plus the
  latest posts (`linkedPosts`), because prerendered pages never link to posts newer than the
  build — linking only the latest left the rest orphaned until the next deploy
- `functions/postSeo.js` — a post's raw-HTML body and JSON-LD, shared by the prerender and
  `postMeta`: every post is an `Article` with DroneHub Georgia as publisher; news-agent posts
  (`functions/newsPost.js`, config `newsPosts`) are `NewsArticle` with an Organization author
- `functions/postThumbs.js` — `onPostImageUploaded`: every `posts/{name}` upload gets a 240×176
  WebP at `posts/thumbs/{name}.webp` (public read, server-written). The feed derives that URL
  from the original (`src/utils/postThumb.ts`, kept in step by `postThumb.test.ts`) and
  `PostThumbnail` falls back to the original until it exists; `scripts/backfill-post-thumbs.mjs`
  covers images uploaded before the trigger
- `functions/postsSitemap.js` — `/sitemap-posts.xml`, every post read live from Firestore
  (`postsSitemap` function, CDN-cached an hour), so posts published after a deploy are listed;
  `sitemap.xml` stays build-time and also feeds the prerender
- `build/seoPrerender.ts` — Vite plugin: writes `dist/<path>/index.html` per sitemap URL,
  `dist/app-shell.html` (no canonical) and `dist/404.html` (noindex)
- `src/utils/routeMeta.ts` — route → title/description/canonical, shared by the prerender
  and `PageMeta`
- `src/lib/firebase/storage.ts`, `functions.ts` — lazily loaded Storage / Functions SDKs
- `public/` — PWA, brand assets

## ეკოსისტემა
- **dronehub.ge** — community hub + lightweight RF tools
- **pid-dronehub.ge** — PID calculator / blackbox analyzer
- **vtx-dronehub.web.app** — VTX table generator

PID/VTX/Betaflight presets აღარ არის main-ში — external redirect + ecosystem nav.

## სამუშაო წესი
- UI dark theme (`#020617`), bilingual ka/en
- Firestore security rules ცვლილებებზე ფრთხილად
- Secrets არ უნდა მოხვდეს client bundle-ში (Gemini → Functions proxy prod-ში)

## Lint
`npm run lint` runs with `--max-warnings 0` (same as `lint:strict`); any warning fails
the build. CI runs `lint` and `test` on every PR.

## Invariants worth knowing before editing
- **Ratings**: `telemetry`, `telemetryScore` and `posts/{id}/votes/*` are written ONLY by
  the `ratePostV2` Cloud Function. `firestore.rules` forbids client writes, so the
  aggregate can never disagree with the votes behind it.
- **commentsCount** is owned by the `onCommentCreated`/`onCommentDeleted` triggers.
  A commenter is usually not the post's author, so the client cannot maintain it.
- **Constants duplicated by necessity** (`PRIOR_MEAN`, `PRIOR_WEIGHT`, the rating scale,
  the input length caps) live in both `src/utils/telemetry.ts` / `src/constants/limits.ts`
  and in `functions/rating.js` / `firestore.rules`. `src/utils/constants.mirror.test.ts`
  fails the build if they drift.
- **Timestamps**: always read `createdAt` through `toDate()` in `src/utils/dates.ts`.
  Firestore returns a `Timestamp`; `new Date(that)` is an Invalid Date, and `date-fns`
  throws a RangeError on one.
- **Dialogs**: use `src/components/Modal.tsx`. It owns the focus trap, Escape, focus
  restore and scroll lock. Never hand-roll an overlay.
- **Avatars**: use `src/components/Avatar.tsx` — it handles a broken `src` and falls
  back to the DroneHub "D" mark.
- **Hosting routes**: the app-shell rewrite in `firebase.json` is a regex over the SPA's
  route table; anything else gets `404.html` with a real 404. Adding a `<Route>` without
  updating that regex makes it 404 on a hard refresh — `src/routes/hostingRoutes.test.ts`
  fails the build when they drift.
- **Storage uploads are create-only** in shared folders (`posts/`, `market/`, `avatars/`,
  `builds/`, `stl_*`): every upload gets a fresh `${Date.now()}_name` path and the client
  never overwrites or deletes. `spots/{uid}/` is owner-writable.
- **Votes are private**: `posts/{id}/votes/{uid}` is readable only by its owner (or admin).
- **Language is the URL**: Georgian at the root, English under `/en/*`. `LocaleRouter`
  (`src/routes/LocaleRouter.tsx`) derives both the language and the router basename from one
  location, so `<Link to="/x">` / `navigate('/x')` stay in the active language untouched — never
  hardcode `/en`. Raw `window.location.pathname` carries the prefix: pass it through
  `stripLocale()` (`src/utils/locale.ts`). `/post/*`, `/u/*` and `/category/*` are user content: one Georgian
  canonical, no hreflang (`hasLanguageAlternates` in `routeMeta.ts`). Every other route is
  prerendered in both languages with reciprocal hreflang; `firebase.json` has a second shell
  rewrite (`/app-shell-en.html`) and `/en/post/**` → `postMeta`.
- **Pilot reputation is server-owned.** `users.stats`, `trustLevel`, `restricted`, and every
  `counted` / `hostCounted` marker are written only by Cloud Functions; `firestore.rules`
  refuses them from the client (`tests/emulator/rules.reputation.test.ts`). Every counter is
  moved inside a transaction that also checks/sets its marker (or a `reputationLedger` entry
  for deletable sources), so a re-delivered trigger or a retried call counts once — keep it
  that way, and add the double-delivery test for any new counter. Every counting
  transaction also writes a dated `reputationLedger` entry; `last12m` is recomputed from it.
- **Moderation** comes only from the `moderator` custom claim (`scripts/set-moderator.mjs`),
  never from a profile field. `users/{uid}` is readable by any signed-in member, so it holds
  only `restricted: true`; the reason is in `moderation/{uid}` (moderator-only).
- **Contact is private**: phone/Telegram live in `users/{uid}/private/contact`, readable by
  the owner or a viewer with a server-written `contactGrants/{viewerUid}` (active deal).
  Marketplace listings may not carry `phone`.
- **Emulator tests**: `npm run test:emulator` (JDK 21) runs `tests/emulator/**` — rules and
  the function handlers against the Firestore emulator under `demo-dronehub`. CI runs it in
  `.github/workflows/emulator-tests.yml`.
- **FLY spots/events.** Spot `geohash` is written only by `onSpotWritten`; trust 1+ publishes,
  trust 0 → `moderationStatus: 'pending'`; restricted accounts create nothing. RSVPs, waitlist,
  check-ins and completion are callables (`rsvpToEvent`, `checkInToEvent`, `confirmAttendance`,
  `completeEvent`, hourly `completeFinishedEvents`); clients never write `events/*/rsvps`.
  `eventsHosted` moves only for a completed flight with ≥2 verified check-ins (host excluded).
  Check-in coordinates are compared and dropped. Flight times are Asia/Tbilisi
  (`src/utils/tbilisiTime.ts`). Trust 1 = verified phone (`confirmPhoneVerification`).
  Legacy data: `scripts/migrate-fly.mjs` (apply before deploying the rules).
- **LEARN builds/Q&A.** `src/contracts/buildSpec.ts` (BuildSpec v1) and
  `src/contracts/partsTaxonomy.ts` are self-contained contracts — no PID/filter/VTX logic ever
  lives in this repo; the tools get a `#build=` deep link (flags in `src/config/featureFlags.ts`,
  `docs/buildspec-integration.md`). `stats.learn.builds` moves only via `onLearnBuildWritten`
  (public + ≥3 parts + ≥1 photo); `acceptedAnswers` only via `acceptAnswer` (own answer never
  credited); nobody rates or votes on their own content; news posts (`newsPosts` config) never
  move stats. Tunes are text/plain ≤200 KB in `builds/{uid}/{buildId}/tunes/`, shown as text only.
  `droneBuilds` is retired (read-only); `scripts/migrate-learn.mjs` moves it.
- **TRADE classifieds (`listings/*`).** Every listing write is a callable
  (`saveListing`, `listingAction`, photo pipeline); rules refuse client writes, and
  no `marketplace` post can be created any more. Limits (active listings, new
  threads/day by trust) live in `marketplace.json` and are counted inside transactions.
  Deal transitions go only through `dealAction` (state machine in
  `functions/trade/dealMachine.js`, tests cover every allowed and refused move); accept
  reserves the listing, both confirmations sell it, contact opens only for
  accepted/completed deals. Photos enter a write-only inbox (`listing-uploads/`); the
  server re-encodes to metadata-free WebP ≤1600 px and deletes the original. Threads:
  `threads/{listingId}_{buyerUid}`, participants only; a client may write messages and
  reset only its own unread. Reports have the fixed id `${type}_${target}_${reporter}`;
  3 distinct reports send a listing to `pending-review` (reason `reports`).
- **Marketplace policy** (`docs/marketplace-policy.md`). `src/config/marketplace-policy.ts`
  is the owner's legally reviewed file — never edit its texts, keywords or sources.
  Functions get it bundled (`functions/generated/shared.js`, gitignored, built by
  predeploy and `test:emulator`); never copy taxonomy or policy into `functions/` or
  rules (a test fails). Gate: `isMarketplaceOpen()` AND `config/marketplace
  { reviewed, version }`, written only by `npm run sync:marketplace -- --project <id>`.
  A policy hit (option b: prohibited keyword anywhere, restricted keyword in its
  categories) → `pending-review`, never auto-refused. Every save carries the seller
  declaration for the current version; regions are Georgia only.
- **No `alert()` / `window.confirm()`.** Use `useToast()` and the inline two-step
  confirm pattern (see `CommentBody.tsx`).
