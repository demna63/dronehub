/**
 * Post ratings — the transaction behind the `ratePostV2` callable, kept out of
 * index.js so the emulator tests exercise exactly the code that runs.
 */
const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const learn = require('./reputation/learn');
const { statsPatch, recordLedger, ledgerRef, isExcluded } = require('./reputation/core');

// The aggregate on a post is denormalised for read speed, so a client that can
// write it can also forge it: firestore.rules therefore forbids clients from
// touching `telemetry`, `telemetryScore` and the votes subcollection, and every
// rating goes through this callable instead. It runs with admin credentials,
// so it bypasses those rules by design.
//
// The individual vote documents are the source of truth; the sums on the post
// are a cache that can always be rebuilt from them.
//
// These constants mirror src/utils/telemetry.ts. That module cannot be imported
// here (ESM/TS source, deployed separately), so the two are kept in sync by
// hand — change one, change the other.
const TELEMETRY = {
  AXES: ['utility', 'skill', 'vision'],
  MIN: 0,
  MAX: 100,
  PRIOR_MEAN: 50,
  PRIOR_WEIGHT: 5,
};

const clampRating = (value) =>
  Math.min(TELEMETRY.MAX, Math.max(TELEMETRY.MIN, Math.round(Number(value) || 0)));

/** Bayesian average shrunk toward the neutral prior. Mirrors telemetryScore(). */
const computeTelemetryScore = ({ utility, skill, vision, count }) => {
  if (!count) return TELEMETRY.PRIOR_MEAN;
  const observedMean = (utility + skill + vision) / (3 * count);
  return Math.round(
    (TELEMETRY.PRIOR_WEIGHT * TELEMETRY.PRIOR_MEAN + count * observedMean) /
      (TELEMETRY.PRIOR_WEIGHT + count),
  );
};

/**
 * Record (or replace) `uid`'s rating of `postId` in one transaction.
 * @returns {Promise<{ telemetry: object, telemetryScore: number }>}
 */
const applyRating = async (db, uid, postId, next) => {
  const postRef = db.collection('posts').doc(postId);
  const voteRef = postRef.collection('votes').doc(uid);

  const aggregate = await db.runTransaction(async (tx) => {
    const [postSnap, voteSnap] = await Promise.all([tx.get(postRef), tx.get(voteRef)]);
    if (!postSnap.exists) {
      throw new HttpsError('not-found', 'That post no longer exists.');
    }

    // Nobody rates their own post: it would move the post's public score
    // (it never moved the author's reputation). firestore.rules forbids
    // client vote writes, so this is the only door.
    if (postSnap.get('authorId') === uid) {
      throw new HttpsError('permission-denied', 'own-content', { reason: 'own-content' });
    }

    const previous = voteSnap.exists ? voteSnap.data() : null;
    const current = postSnap.get('telemetry') || {};

    // Reputation: the author's weighted post score moves in this same
    // transaction, so it can never disagree with the votes behind it. The
    // weight (by the rater's trust level) is stored on the vote, so a re-rate
    // subtracts exactly what was added even if the rater's level has changed.
    const authorUid = postSnap.get('authorId');
    const [raterSnap, authorSnap] = await Promise.all([
      tx.get(db.doc(`users/${uid}`)),
      typeof authorUid === 'string' && authorUid ? tx.get(db.doc(`users/${authorUid}`)) : Promise.resolve(null),
    ]);
    const repNext = learn.voteContribution({
      raterUid: uid,
      authorUid,
      raterData: raterSnap.exists ? raterSnap.data() : null,
      axes: next,
      post: postSnap.data(),
    });
    const repPrevious = previous && previous.rep ? previous.rep : null;

    // Everything below is coerced through Number(...) || 0 because the documents
    // predating this function are a different shape: posts may carry a
    // `telemetry` map without `count`, and vote docs from the old one-click UI
    // hold {category, value} with no per-axis fields at all. An undefined
    // reaching the arithmetic yields NaN, and Firestore rejects NaN — which
    // surfaced as a bare `internal` error with no clue as to the cause.
    const currentCount = Number(current.count) || 0;
    const updated = { count: currentCount + (previous ? 0 : 1) };
    for (const axis of TELEMETRY.AXES) {
      const before = previous ? clampRating(previous[axis]) : 0;
      const delta = next[axis] - before;
      updated[axis] = Math.max(0, (Number(current[axis]) || 0) + delta);
    }

    // Firestore also rejects an explicit `undefined`. Legacy vote docs are not
    // guaranteed to have createdAt, so fall back rather than passing it through.
    const createdAt = (previous && previous.createdAt)
      ? previous.createdAt
      : FieldValue.serverTimestamp();

    tx.set(voteRef, {
      userId: uid,
      ...next,
      postAuthorId: typeof authorUid === 'string' ? authorUid : null,
      rep: repNext,
      createdAt,
      updatedAt: FieldValue.serverTimestamp(),
    });

    // An excluded author (the news bot) never gets stats — not even by
    // subtracting a vote counted before it was excluded.
    if (authorSnap && authorSnap.exists && !isExcluded(authorUid)
        && (repNext.counted || (repPrevious && repPrevious.counted))) {
      const learnStats = (authorSnap.get('stats') || {}).learn || {};
      tx.set(authorSnap.ref, statsPatch('learn', learn.nextPostScore(learnStats, repPrevious, repNext)), { merge: true });
    }
    // Ledger for the last-12-months window: the latest vote, or nothing.
    const voteKey = `${postId}_${uid}`;
    if (repNext.counted && authorSnap && authorSnap.exists) {
      recordLedger(tx, db, 'vote', voteKey, { uid: authorUid, pillar: 'learn', weight: repNext.weight, mean: repNext.mean });
    } else if (repPrevious && repPrevious.counted) {
      tx.delete(ledgerRef(db, 'vote', voteKey));
    }

    tx.update(postRef, {
      telemetry: updated,
      telemetryScore: computeTelemetryScore(updated),
    });

    return updated;
  });

  return { telemetry: aggregate, telemetryScore: computeTelemetryScore(aggregate) };
};

module.exports = { TELEMETRY, clampRating, computeTelemetryScore, applyRating };
