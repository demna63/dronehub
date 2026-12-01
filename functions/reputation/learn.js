/**
 * LEARN pillar: hangar builds and the weighted score of a pilot's posts.
 */
const { FieldValue, voteWeight, trustLevelOf, round, ledgerRef, statsPatch, isExcluded, isNewsPost } = require('./core');

const STAR_STEP = 20; // 0–100 rating scale → 1–5 stars (mirrors src/utils/telemetry.ts)

// ---------------------------------------------------------------------------
// Builds
// ---------------------------------------------------------------------------

/**
 * Part categories, mirrored from src/contracts/partsTaxonomy.ts (functions
 * cannot import the SPA's TypeScript; src/contracts/learn.mirror.test.ts fails
 * the build if the lists drift).
 */
// The parts taxonomy is src/contracts/partsTaxonomy.ts, bundled — never copied.
const { PART_CATEGORIES } = require('../generated/shared');

const LEARN = { minPartsForCount: 3, minPhotosForCount: 1 };

const validParts = (parts) => (Array.isArray(parts) ? parts : []).filter((p) =>
  p && typeof p === 'object' && PART_CATEGORIES.includes(p.category)
  && typeof p.model === 'string' && p.model.trim() !== '');

const validPhotos = (photos) => (Array.isArray(photos) ? photos : []).filter((u) => typeof u === 'string' && u.startsWith('https://'));

/**
 * A build counts toward its owner's `stats.learn.builds` only while it is
 * published, public, and has at least 3 parts and 1 photo.
 */
const buildQualifies = (data) => Boolean(data)
  && data.status === 'published'
  && data.visibility === 'public'
  && typeof data.ownerUid === 'string' && data.ownerUid !== ''
  && !isExcluded(data.ownerUid)
  && validParts(data.parts).length >= LEARN.minPartsForCount
  && validPhotos(data.photos).length >= LEARN.minPhotosForCount;

/**
 * Reconcile one build with the ledger: +1 when it starts qualifying, −1 when
 * it stops (unlisted, parts removed, deleted). State-based — the build is
 * re-read inside the transaction — so a re-delivered, reordered or
 * concurrent trigger moves the counter at most once per transition.
 *
 * @returns {Promise<'counted'|'uncounted'|'unchanged'|'skipped'>}
 */
const syncBuild = (db, buildId) =>
  db.runTransaction(async (tx) => {
    const buildRef = db.doc(`builds/${buildId}`);
    const marker = ledgerRef(db, 'build', buildId);
    const [build, ledger] = await Promise.all([tx.get(buildRef), tx.get(marker)]);
    const data = build.exists ? build.data() : null;
    const qualifies = buildQualifies(data);

    if (qualifies && !ledger.exists) {
      const userRef = db.doc(`users/${data.ownerUid}`);
      const user = await tx.get(userRef);
      // No profile yet: leave it rather than create a stub that would make the
      // app skip writing the real profile on first sign-in.
      if (!user.exists) return 'skipped';
      tx.create(marker, {
        kind: 'build', pillar: 'learn', uid: data.ownerUid, sourceId: buildId,
        at: data.createdAt || FieldValue.serverTimestamp(), countedAt: FieldValue.serverTimestamp(),
      });
      tx.set(userRef, statsPatch('learn', { builds: FieldValue.increment(1) }), { merge: true });
      return 'counted';
    }

    if (!qualifies && ledger.exists) {
      const userRef = db.doc(`users/${ledger.get('uid')}`);
      const user = await tx.get(userRef);
      tx.delete(marker);
      if (user.exists) tx.set(userRef, statsPatch('learn', { builds: FieldValue.increment(-1) }), { merge: true });
      return 'uncounted';
    }
    return 'unchanged';
  });

// ---------------------------------------------------------------------------
// Post score
// ---------------------------------------------------------------------------

/**
 * One vote's contribution to its post author's reputation.
 * A vote on your own post does not count toward your own reputation.
 */
const voteContribution = ({ raterUid, authorUid, raterData, axes, post = null }) => {
  const mean = (axes.utility + axes.skill + axes.vision) / 3;
  return {
    counted: Boolean(authorUid) && raterUid !== authorUid && !isExcluded(authorUid) && !isNewsPost(post),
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

module.exports = {
  syncBuild, buildQualifies, PART_CATEGORIES, LEARN, voteContribution, nextPostScore, STAR_STEP };
