# Backlog

# FLY (spots + group flights)

Out of scope for the first FLY release. Each item notes what it would build on.

## Push notifications
Waitlist promotion, flight cancelled, flight starting in 2 h. Needs FCM tokens per
device and a consent flow; `rsvpToEvent` already returns `promotedUid` to hook into.

## Weather API for planned flights
Spot pages show current conditions (`usePointWeather`); a forecast for the event's
start time (wind / gusts / rain at `startsAt`) would go on the event page.

## Recurring events
"Every Sunday 10:00" series. Model as a template that materialises one `events/*`
document per occurrence (each with its own RSVPs, capacity and completion), not
one document with a rule — check-ins and `eventsHosted` are per occurrence.

## Event chat
Per-event thread for "running late / gate is locked". Would reuse the chat
infrastructure; visibility = signed-in members, like the RSVP list.

## Official airspace layer
Restricted / controlled zones drawn on the map from an official GCAA source. Until
then every spot and event shows the neutral airspace notice and links
(`src/config/airspaceLinks.ts`); DroneHub never states a place is cleared to fly.

## Smaller follow-ups
- Free Sky and DroneHubGCS addresses in `src/config/airspaceLinks.ts` (empty
  entries are not rendered).
- Moderator view of rejected spots, and a reason sent back to the author.
- Event edit of capacity once nobody is on the waitlist (needs a callable that
  re-checks capacity in the same transaction as the RSVPs).

# LEARN (builds, Q&A)

## Full-text search
Questions and builds by text (Algolia / Typesense or Firestore extensions).
Today: tag / discipline / status filters only.

## Parts catalogue and prices
Brand/model are free text, normalised (trim, whitespace). A catalogue would
map them to canonical parts; TRADE classifieds will share the same taxonomy
(`src/contracts/partsTaxonomy.ts`).

## Translating user content
Builds and questions show their original language (`lang`). No machine
translation of user content at this stage.

## Blackbox upload / analysis
Belongs to the PID calculator (pid-dronehub.ge), not dronehub.ge.

## Build fork / clone
"Start from this build" copying spec and parts.

## Smaller follow-ups
- Tool repos read `#build=` (docs/buildspec-integration.md), then flip the flags.
- Delete the retired `droneBuilds` documents once the migration is verified.
- Optional: remove the 16 self-ratings that predate the no-self-rating rule and
  recompute those posts' scores (production data change — needs approval).

# TRADE (classifieds) — out of scope for the first version

## Online payment / escrow
No money moves through the site. Deals end with an in-person meeting and a
mutual confirmation.

## Delivery / courier
No shipping integration. Meeting in person is the only flow the UI supports.

## Push / email notifications
New messages and deal changes show only as the in-app unread count.

## Price history
Listings keep only the current price.

## Full-text search
Listings filter by category, condition, region, price and verified seller.
No text search across titles/descriptions.

## Image deduplication
The same photo can appear on several listings; no perceptual hashing.

## Auctions
Fixed price (optionally "negotiable") only.

## Smaller follow-ups
- The marketplace stays closed until `functions/config/marketplace-policy.json`
  is written and reviewed by the owner (`reviewed: true`), then
  `node scripts/set-marketplace.mjs --enable`.
- After migrating, decide whether to delete the old marketplace posts and their
  original images (production data change — needs approval).
