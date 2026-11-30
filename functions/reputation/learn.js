/**
 * LEARN pillar: hangar builds and the weighted score of a pilot's posts.
 */
const { FieldValue, voteWeight, trustLevelOf, round, ledgerRef, statsPatch, isExcluded } = require('./core');

const STAR_STEP = 20; // 0–100 rating scale → 1–5 stars (mirrors src/utils/telemetry.ts)

// ---------------------------------------------------------------------------
// Builds
// ---------------------------------------------------------------------------

/**
 * +1 build for the owner of `droneBuilds/{buildId}`, exactly once.
 *
 * The build is re-read inside the transaction: if its delete was delivered
 * first, counting it now would leave a phantom +1 for a build that is gone.
 * @returns {Promise<'counted'|'already-counted'|'skipped'>}
 */
const countBuild = (db, buildId) =>
  db.runTransaction(async (tx) => {
    const buildRef = db.doc(`droneBuilds/${buildId}`);
    const marker = ledgerRef(db, 'build', buildId);
    const [build, ledger] = await Promise.all([tx.get(buildRef), tx.get(marker)]);
    if (ledger.exists) return 'already-counted';
    const uid = build.exists ? build.get('userId') : null;
    if (typeof uid !== 'string' || !uid || isExcluded(uid)) return 'skipped';
    const user = await tx.get(db.doc(`users/${uid}`));
    // No profile yet: leave it to the backfill rather than create a stub that
    // would make the app skip writing the real profile on first sign-in.
    if (!user.exists) return 'skipped';

    tx.create(marker, {
      kind: 'build',
      pillar: 'learn',
      uid,
      sourceId: buildId,
      at: build.get('createdAt') || FieldValue.serverTimestamp(),
      countedAt: FieldValue.serverTimestamp(),
    });
    tx.set(user.ref, statsPatch('learn', { builds: FieldValue.increment(1) }), { merge: true });
    return 'counted';
  });

/**
 * −1 build, only if that build was counted. A re-delivered delete finds no
 * ledger entry and does nothing.
 * @returns {Promise<'uncounted'|'not-counted'>}
 */
const uncountBuild = (db, buildId) =>
  db.runTransaction(async (tx) => {
    const marker = ledgerRef(db, 'build', buildId);
    const ledger = await tx.get(marker);
    if (!ledger.exists) return 'not-counted';
    const userRef = db.doc(`users/${ledger.get('uid')}`);
    const user = await tx.get(userRef);
    tx.delete(marker);
    if (user.exists) {
      tx.set(userRef, statsPatch('learn', { builds: FieldValue.increment(-1) }), { merge: true });
    }
    return 'uncounted';
  });

// ---------------------------------------------------------------------------
// Post score
// ---------------------------------------------------------------------------

/**
 * One vote's contribution to its post author's reputation.
 * A vote on your own post does not count toward your own reputation.
 */
const voteContribution = ({ raterUid, authorUid, raterData, axes }) => {
  const mean = (axes.utility + axes.skill + axes.vision) / 3;
  return {
    counted: Boolean(authorUid) && raterUid !== authorUid && !isExcluded(authorUid),
    weight: voteWeight(trustLevelOf(raterData)),
    mean: round(mean, 2),
  };
};

/**
 * The author's LEARN post-score fields after replacing `previous` with `next`.
 *
 * Pure. `previous` is null for a first vote, and for a legacy vote written
 * before reputation existed (it carries no `rep`): it was never added, so it
 * must not be subtracted.
 */
const nextPostScore = (learn, previous, next) => {
  let sum = Number(learn && learn.postScoreSum) || 0;
  let weight = Number(learn && learn.postScoreWeight) || 0;
  let count = Number(learn && learn.postScoreCount) || 0;

  if (previous && previous.counted) {
    sum -= previous.weight * previous.mean;
    weight -= previous.weight;
    count -= 1;
  }
  if (next && next.counted) {
    sum += next.weight * next.mean;
    weight += next.weight;
    count += 1;
  }
  sum = Math.max(0, round(sum));
  weight = Math.max(0, round(weight));
  count = Math.max(0, count);

  return {
    postScoreSum: sum,
    postScoreWeight: weight,
    postScoreCount: count,
    // Stars, one decimal; null when nothing counts — "no ratings", not zero.
    postScoreAvg: weight > 0 ? Math.round((sum / weight / STAR_STEP) * 10) / 10 : null,
  };
};

module.exports = { countBuild, uncountBuild, voteContribution, nextPostScore, STAR_STEP };
