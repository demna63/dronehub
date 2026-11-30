/**
 * Moderation: trust level 3 and account restriction.
 *
 * Only callers with the `moderator` custom claim reach these (checked here,
 * not only in the callable wrapper). The claim itself is granted by an admin
 * with scripts/set-moderator.mjs — never from the client.
 *
 * Privacy: users/{uid} is readable by every signed-in member, so it carries
 * only `restricted: true` — the neutral public badge. The reason lives in
 * moderation/{uid} and every action in moderationLog, both moderator-only.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const { CONFIG, FieldValue, trustLevelOf } = require('./core');

const ACTIONS = new Set(['restrict', 'unrestrict', 'grantTrust3', 'revokeTrust3']);
const REASON_MAX = 500;

/** The level a pilot earns without a moderator: 2 after enough verified check-ins, else 0. */
const earnedTrustLevel = (userData) => {
  const checkIns = Number(userData && userData.stats && userData.stats.fly && userData.stats.fly.checkIns) || 0;
  return checkIns >= CONFIG.trust.level2MinCheckIns ? 2 : 0;
};

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ callerUid: string, callerIsModerator: boolean, action: string, targetUid: string, reason?: string }} input
 * @returns {Promise<{ restricted: boolean, trustLevel: number }>}
 */
const moderate = async (db, input) => {
  const { callerUid, callerIsModerator, action, targetUid } = input;
  if (!callerIsModerator) throw new HttpsError('permission-denied', 'not-moderator', { reason: 'not-moderator' });
  if (!ACTIONS.has(action)) throw new HttpsError('invalid-argument', 'unknown-action', { reason: 'unknown-action' });
  if (typeof targetUid !== 'string' || !targetUid || targetUid.length > 128 || targetUid.includes('/')) {
    throw new HttpsError('invalid-argument', 'bad-target', { reason: 'bad-target' });
  }
  if (targetUid === callerUid) throw new HttpsError('failed-precondition', 'self', { reason: 'self' });
  const reason = String(input.reason ?? '').trim().slice(0, REASON_MAX);
  if (action === 'restrict' && !reason) throw new HttpsError('invalid-argument', 'reason-required', { reason: 'reason-required' });

  return db.runTransaction(async (tx) => {
    const userRef = db.doc(`users/${targetUid}`);
    const user = await tx.get(userRef);
    if (!user.exists) throw new HttpsError('not-found', 'no-user', { reason: 'no-user' });

    let restricted = user.get('restricted') === true;
    let trustLevel = trustLevelOf(user.data());

    switch (action) {
      case 'restrict': restricted = true; break;
      case 'unrestrict': restricted = false; break;
      case 'grantTrust3': trustLevel = 3; break;
      case 'revokeTrust3': trustLevel = trustLevel === 3 ? earnedTrustLevel(user.data()) : trustLevel; break;
      default: break;
    }

    tx.update(userRef, {
      restricted,
      trustLevel,
      // Never public: a stale reason from before this change is removed.
      restrictedReason: FieldValue.delete(),
    });
    // Only restrict / unrestrict touch the reason; a trust change keeps it.
    const reasonPatch = action === 'restrict' ? { reason }
      : action === 'unrestrict' ? { reason: FieldValue.delete() }
        : {};
    tx.set(db.doc(`moderation/${targetUid}`), {
      restricted,
      ...reasonPatch,
      updatedBy: callerUid,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.create(db.collection('moderationLog').doc(), {
      moderatorUid: callerUid,
      targetUid,
      action,
      reason,
      at: FieldValue.serverTimestamp(),
    });
    return { restricted, trustLevel };
  });
};

module.exports = { moderate, earnedTrustLevel, ACTIONS };
