/**
 * TRADE pillar: confirmed deals, weighted reviews, and contact access.
 *
 * Every function here is safe to run any number of times for the same input:
 *   - completeDeal   — guarded by `counted` on the deal, in one transaction;
 *   - syncContactGrants — computes the desired state and writes only a diff;
 *   - countReview    — guarded by `counted` on the review, in one transaction.
 */
const { FieldValue, voteWeight, trustLevelOf, round, statsPatch, recordLedger, isExcluded } = require('./core');

/** Deal statuses during which the two parties may see each other's contact. */
const CONTACT_STATUSES = new Set(['active', 'completed']);

/**
 * Both sides confirmed → mark the deal completed and +1 dealsConfirmed for each.
 * @returns {Promise<'counted'|'already-counted'|'not-ready'|'missing'>}
 */
const completeDeal = (db, dealId) =>
  db.runTransaction(async (tx) => {
    const dealRef = db.doc(`deals/${dealId}`);
    const deal = await tx.get(dealRef);
    if (!deal.exists) return 'missing';
    if (deal.get('counted') === true) return 'already-counted';
    const confirmed = deal.get('confirmedBy') || {};
    if (deal.get('status') !== 'active' || confirmed.buyer !== true || confirmed.seller !== true) return 'not-ready';

    const parties = [deal.get('buyerUid'), deal.get('sellerUid')];
    const users = await Promise.all(parties.map((uid) => tx.get(db.doc(`users/${uid}`))));

    tx.update(dealRef, {
      counted: true,
      countedAt: FieldValue.serverTimestamp(),
      status: 'completed',
      completedAt: FieldValue.serverTimestamp(),
    });
    for (const user of users) {
      if (user.exists && !isExcluded(user.id)) {
        tx.set(user.ref, statsPatch('trade', { dealsConfirmed: FieldValue.increment(1) }), { merge: true });
        recordLedger(tx, db, 'deal', `${dealId}_${user.id}`, { uid: user.id, pillar: 'trade' });
      }
    }
    return 'counted';
  });

/**
 * Give or take back each party's access to the other's private/contact.
 *
 * A grant lists the deals behind it, so cancelling one deal does not revoke
 * access another live deal between the same two pilots still needs.
 * @returns {Promise<'granted'|'revoked'|'unchanged'|'missing'>}
 */
const syncContactGrants = (db, dealId) =>
  db.runTransaction(async (tx) => {
    const deal = await tx.get(db.doc(`deals/${dealId}`));
    if (!deal.exists) return 'missing';
    const buyer = deal.get('buyerUid');
    const seller = deal.get('sellerUid');
    const wanted = CONTACT_STATUSES.has(deal.get('status'));

    // owner's grant doc for viewer: users/{owner}/contactGrants/{viewer}
    const refs = [
      db.doc(`users/${seller}/contactGrants/${buyer}`),
      db.doc(`users/${buyer}/contactGrants/${seller}`),
    ];
    const grants = await Promise.all(refs.map((ref) => tx.get(ref)));

    let changed = false;
    grants.forEach((grant, i) => {
      const ids = grant.exists ? (grant.get('dealIds') || []) : [];
      const has = ids.includes(dealId);
      if (wanted && !has) {
        tx.set(refs[i], { dealIds: [...ids, dealId], updatedAt: FieldValue.serverTimestamp() });
        changed = true;
      } else if (!wanted && has) {
        const rest = ids.filter((id) => id !== dealId);
        if (rest.length === 0) tx.delete(refs[i]);
        else tx.set(refs[i], { dealIds: rest, updatedAt: FieldValue.serverTimestamp() });
        changed = true;
      }
    });
    if (!changed) return 'unchanged';
    return wanted ? 'granted' : 'revoked';
  });

/** One deal write → completion (if due) and contact access. */
const onDealWritten = async (db, dealId) => {
  const completion = await completeDeal(db, dealId);
  const grants = await syncContactGrants(db, dealId);
  return { completion, grants };
};

/**
 * The subject's TRADE review fields after adding one review. Pure.
 * reviewAvg is in stars (1–5), one decimal.
 */
const nextReviewScore = (trade, review) => {
  const sum = round((Number(trade && trade.reviewSum) || 0) + review.weight * review.rating);
  const weight = round((Number(trade && trade.reviewWeight) || 0) + review.weight);
  const count = (Number(trade && trade.reviewCount) || 0) + 1;
  return {
    reviewSum: sum,
    reviewWeight: weight,
    reviewCount: count,
    reviewAvg: weight > 0 ? Math.round((sum / weight) * 10) / 10 : null,
  };
};

/**
 * Count one review toward its subject, weighted by the author's trust level.
 * @returns {Promise<'counted'|'already-counted'|'missing'|'skipped'>}
 */
const countReview = (db, reviewId) =>
  db.runTransaction(async (tx) => {
    const reviewRef = db.doc(`reviews/${reviewId}`);
    const review = await tx.get(reviewRef);
    if (!review.exists) return 'missing';
    if (review.get('counted') === true) return 'already-counted';

    const [author, subject] = await Promise.all([
      tx.get(db.doc(`users/${review.get('authorUid')}`)),
      tx.get(db.doc(`users/${review.get('subjectUid')}`)),
    ]);
    const rating = Number(review.get('rating'));
    if (!subject.exists || !Number.isInteger(rating) || isExcluded(subject.id)) return 'skipped';

    const weight = voteWeight(trustLevelOf(author.exists ? author.data() : null));
    const trade = (subject.get('stats') || {}).trade || {};
    tx.update(reviewRef, { counted: true, countedAt: FieldValue.serverTimestamp(), weight });
    tx.set(subject.ref, statsPatch('trade', nextReviewScore(trade, { rating, weight })), { merge: true });
    recordLedger(tx, db, 'review', reviewId, { uid: subject.id, pillar: 'trade', weight, rating });
    return 'counted';
  });

module.exports = { completeDeal, syncContactGrants, onDealWritten, countReview, nextReviewScore };
