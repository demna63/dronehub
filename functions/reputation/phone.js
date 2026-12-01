/**
 * Trust level 1: a phone number verified by Firebase Auth.
 *
 * The client verifies the number with Firebase Auth (SMS code, reCAPTCHA)
 * and links it to its account. This function then reads the account from the
 * Admin SDK — not from anything the client says — and grants level 1 only if
 * Auth holds a verified phone number for it.
 *
 * The number itself is never copied into Firestore: it stays in Firebase
 * Auth, which already allows one account per number. A higher level (2 from
 * check-ins, 3 from a moderator) is never lowered.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue, trustLevelOf, isExcluded } = require('./core');

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ getUser: (uid: string) => Promise<{ phoneNumber?: string }> }} auth Admin Auth
 * @param {string} uid
 * @returns {Promise<{ trustLevel: number, changed: boolean }>}
 */
const confirmPhoneVerification = async (db, auth, uid) => {
  if (isExcluded(uid)) throw new HttpsError('failed-precondition', 'not-a-pilot', { reason: 'not-a-pilot' });
  const record = await auth.getUser(uid);
  if (!record.phoneNumber) {
    throw new HttpsError('failed-precondition', 'no-verified-phone', { reason: 'no-verified-phone' });
  }
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`users/${uid}`);
    const user = await tx.get(ref);
    if (!user.exists) throw new HttpsError('failed-precondition', 'no-profile', { reason: 'no-profile' });
    const current = trustLevelOf(user.data());
    if (current >= 1 && user.get('phoneVerified') === true) return { trustLevel: current, changed: false };
    tx.update(ref, {
      phoneVerified: true,
      phoneVerifiedAt: FieldValue.serverTimestamp(),
      ...(current < 1 ? { trustLevel: 1 } : {}),
    });
    return { trustLevel: Math.max(current, 1), changed: true };
  });
};

module.exports = { confirmPhoneVerification };
