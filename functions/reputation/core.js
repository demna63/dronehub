/**
 * Pilot reputation — shared pieces for every counter.
 *
 * Counters are written ONLY here (Admin SDK). firestore.rules refuses every
 * client write to `stats`, `trustLevel`, `restricted`, `counted`.
 *
 * Idempotency. Firestore triggers are at-least-once, and transactions retry,
 * so every increment is guarded by a marker read and written in the SAME
 * transaction as the increment:
 *   - documents that persist (deals, RSVPs, reviews) carry the marker
 *     themselves (`counted` / `countedAt`);
 *   - documents that can be deleted (builds) get a ledger entry in
 *     `reputationLedger/{kind}_{sourceId}`, because a deleted document cannot
 *     hold a marker and a re-delivered delete event must not decrement twice.
 */
const { FieldValue } = require('firebase-admin/firestore');
const CONFIG = require('../config/reputation.json');

/** Weight of a rating/review cast by an account at `trustLevel`; unknown → lowest. */
const voteWeight = (trustLevel) => {
  const weights = CONFIG.voteWeightByTrustLevel;
  return weights[String(trustLevel)] ?? weights['0'];
};

const trustLevelOf = (userData) => {
  const level = Number(userData && userData.trustLevel);
  return Number.isInteger(level) && level >= 0 && level <= 3 ? level : 0;
};

/** Floating sums of 0.5 weights stay exact enough; this keeps them readable. */
const round = (value, digits = 4) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/** Non-pilot accounts (the news-agent bot) never earn reputation. */
const EXCLUDED = new Set(CONFIG.excludedUids || []);
const isExcluded = (uid) => EXCLUDED.has(uid);

/**
 * A news-agent post: by author, `source` or `type` (config `newsPosts`). Its
 * ratings stay on the post but never count toward anyone's reputation.
 */
const isNewsPost = (post) => Boolean(post) && (
  (CONFIG.newsPosts.authorUids || []).includes(post.authorId)
  || (CONFIG.newsPosts.sources || []).includes(post.source)
  || (CONFIG.newsPosts.types || []).includes(post.type)
);

const ledgerRef = (db, kind, sourceId) => db.doc(`reputationLedger/${kind}_${sourceId}`);

/** `{ stats: { [pillar]: patch } }` merged into users/{uid}. */
const statsPatch = (pillar, patch) => ({ stats: { [pillar]: patch } });

/**
 * Record a counted action in the ledger, in the caller's transaction. The
 * ledger is what the daily "last 12 months" recompute reads (recent.js); its
 * id is deterministic per source, so re-recording overwrites, never duplicates.
 */
const recordLedger = (tx, db, kind, sourceId, entry) =>
  tx.set(ledgerRef(db, kind, sourceId), {
    kind,
    sourceId,
    at: FieldValue.serverTimestamp(),
    ...entry,
  });

module.exports = { CONFIG, FieldValue, voteWeight, trustLevelOf, round, ledgerRef, statsPatch, recordLedger, isExcluded, isNewsPost };
