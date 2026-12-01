/**
 * LEARN Q&A: accepted answers and weighted answer votes.
 *
 * - acceptAnswer: the question's author marks one answer accepted (or none).
 *   The answer's author gets stats.learn.acceptedAnswers +1; changing the
 *   accepted answer moves −1 / +1 in the same transaction. Accepting your own
 *   answer is allowed (it marks the question solved) but credits nobody.
 *   One ledger entry per question (`accepted_{questionId}`) records who holds
 *   the credit, so re-delivery and concurrent calls move the counter once.
 * - voteAnswer: +1 / −1 / 0 per member, weighted by trust level (same config
 *   as post ratings); never on your own answer.
 * - answersCount is recounted with an aggregate query — idempotent.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue, voteWeight, trustLevelOf, ledgerRef, statsPatch, recordLedger, isExcluded } = require('./core');

const fail = (code, reason) => new HttpsError(code, reason, { reason });
const TX = { maxAttempts: 25 };

const assertId = (value, name) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw fail('invalid-argument', `bad-${name}`);
  return value;
};

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ questionId: string, answerId: string | null, callerUid: string }} input
 * @returns {Promise<{ acceptedAnswerId: string | null, creditedUid: string | null, changed: boolean }>}
 */
const acceptAnswer = (db, { questionId, answerId, callerUid }) => db.runTransaction(async (tx) => {
  const qRef = db.doc(`questions/${questionId}`);
  const marker = ledgerRef(db, 'accepted', questionId);
  const [question, ledger, answer] = await Promise.all([
    tx.get(qRef),
    tx.get(marker),
    answerId ? tx.get(qRef.collection('answers').doc(answerId)) : Promise.resolve(null),
  ]);
  if (!question.exists) throw fail('not-found', 'question-not-found');
  if (question.get('authorUid') !== callerUid) throw fail('permission-denied', 'not-question-author');
  if (question.get('status') === 'closed') throw fail('failed-precondition', 'question-closed');
  if (answerId && (!answer || !answer.exists)) throw fail('not-found', 'answer-not-found');

  const answerAuthor = answer && answer.exists ? answer.get('authorUid') : null;
  const nextCredit = answerAuthor && answerAuthor !== callerUid && !isExcluded(answerAuthor) ? answerAuthor : null;
  const prevCredit = ledger.exists ? ledger.get('uid') : null;

  const [prevUser, nextUser] = await Promise.all([
    prevCredit && prevCredit !== nextCredit ? tx.get(db.doc(`users/${prevCredit}`)) : Promise.resolve(null),
    nextCredit && nextCredit !== prevCredit ? tx.get(db.doc(`users/${nextCredit}`)) : Promise.resolve(null),
  ]);

  const currentAccepted = question.get('acceptedAnswerId') || null;
  const changed = currentAccepted !== (answerId || null) || prevCredit !== nextCredit;

  if (prevCredit !== nextCredit) {
    if (prevCredit) {
      tx.delete(marker);
      if (prevUser && prevUser.exists) tx.set(prevUser.ref, statsPatch('learn', { acceptedAnswers: FieldValue.increment(-1) }), { merge: true });
    }
    // No profile: credit is not recorded (nothing to show it on), same as builds.
    if (nextCredit && nextUser && nextUser.exists) {
      recordLedger(tx, db, 'accepted', questionId, { uid: nextCredit, pillar: 'learn', answerId });
      tx.set(nextUser.ref, statsPatch('learn', { acceptedAnswers: FieldValue.increment(1) }), { merge: true });
    }
  } else if (nextCredit && ledger.exists && ledger.get('answerId') !== answerId) {
    // Same author, different answer of theirs: credit unchanged, pointer updated.
    tx.update(marker, { answerId });
  }

  if (currentAccepted !== (answerId || null)) {
    tx.update(qRef, {
      acceptedAnswerId: answerId || FieldValue.delete(),
      status: answerId ? 'answered' : 'open',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  const creditedUid = prevCredit === nextCredit ? prevCredit : (nextCredit && nextUser && nextUser.exists ? nextCredit : null);
  return { acceptedAnswerId: answerId || null, creditedUid, changed };
}, TX);

/**
 * An answer (or its question) was deleted: if it held the credit, take it back.
 * Idempotent: a second delivery finds the ledger already gone.
 */
const releaseAcceptedOnDelete = (db, { questionId, answerId }) => db.runTransaction(async (tx) => {
  const qRef = db.doc(`questions/${questionId}`);
  const marker = ledgerRef(db, 'accepted', questionId);
  const [question, ledger] = await Promise.all([tx.get(qRef), tx.get(marker)]);
  const questionGone = !question.exists;
  const accepted = question.exists ? question.get('acceptedAnswerId') : null;
  if (!questionGone && answerId && accepted !== answerId) return 'unaffected';
  let userSnap = null;
  if (ledger.exists && (questionGone || ledger.get('answerId') === answerId)) userSnap = await tx.get(db.doc(`users/${ledger.get('uid')}`));
  if (userSnap) {
    tx.delete(marker);
    if (userSnap.exists) tx.set(userSnap.ref, statsPatch('learn', { acceptedAnswers: FieldValue.increment(-1) }), { merge: true });
  }
  if (!questionGone && accepted === answerId) {
    tx.update(qRef, { acceptedAnswerId: FieldValue.delete(), status: question.get('status') === 'closed' ? 'closed' : 'open' });
  }
  return userSnap ? 'released' : 'cleared';
}, TX);

/**
 * @param {{ questionId: string, answerId: string, voterUid: string, value: -1 | 0 | 1 }} input
 * @returns {Promise<{ voteScore: number, voteCount: number }>}
 */
const voteAnswer = (db, { questionId, answerId, voterUid, value }) => db.runTransaction(async (tx) => {
  if (![-1, 0, 1].includes(value)) throw fail('invalid-argument', 'bad-value');
  const aRef = db.doc(`questions/${questionId}/answers/${answerId}`);
  const vRef = aRef.collection('votes').doc(voterUid);
  const [answer, vote, voter] = await Promise.all([tx.get(aRef), tx.get(vRef), tx.get(db.doc(`users/${voterUid}`))]);
  if (!answer.exists) throw fail('not-found', 'answer-not-found');
  if (answer.get('authorUid') === voterUid) throw fail('permission-denied', 'own-content');
  if (voter.exists && voter.get('restricted') === true) throw fail('permission-denied', 'restricted');

  const prev = vote.exists ? { value: Number(vote.get('value')) || 0, weight: Number(vote.get('weight')) || 0 } : { value: 0, weight: 0 };
  // The weight is fixed at vote time, so a later trust change cannot skew a re-vote.
  const weight = value === 0 ? 0 : voteWeight(trustLevelOf(voter.exists ? voter.data() : null));
  const score = (Number(answer.get('voteScore')) || 0) - prev.value * prev.weight + value * weight;
  const count = (Number(answer.get('voteCount')) || 0) - (prev.value !== 0 ? 1 : 0) + (value !== 0 ? 1 : 0);

  if (value === 0) {
    if (vote.exists) tx.delete(vRef);
  } else {
    tx.set(vRef, { value, weight, updatedAt: FieldValue.serverTimestamp() });
  }
  const rounded = Math.round(score * 100) / 100;
  tx.update(aRef, { voteScore: rounded, voteCount: Math.max(0, count) });
  return { voteScore: rounded, voteCount: Math.max(0, count) };
}, TX);

/** answersCount from an aggregate query: re-delivery cannot drift it. */
const recountAnswers = async (db, questionId) => {
  const qRef = db.doc(`questions/${questionId}`);
  const agg = await qRef.collection('answers').count().get();
  const n = agg.data().count;
  try {
    await qRef.update({ answersCount: n });
  } catch (error) {
    if (error && error.code === 5) return n; // question deleted
    throw error;
  }
  return n;
};

module.exports = { acceptAnswer, releaseAcceptedOnDelete, voteAnswer, recountAnswers, assertId };
