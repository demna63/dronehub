/**
 * The caller's uid when it is a real account, else null.
 *
 * An anonymous (demo) sign-in is not an account: anyone can mint thousands of
 * them with the public web config, so a per-uid quota (the Gemini budget), a
 * per-uid limit (listings, threads) or a "one vote per uid" rule would mean
 * nothing if one counted. firestore.rules refuses them the same way.
 *
 * @param {{ auth?: { uid?: string, token?: { firebase?: { sign_in_provider?: string } } } | null }} request
 * @returns {string | null}
 */
const accountUid = (request) => {
  const auth = request && request.auth;
  if (!auth || typeof auth.uid !== 'string' || !auth.uid) return null;
  const provider = auth.token && auth.token.firebase && auth.token.firebase.sign_in_provider;
  if (provider === 'anonymous') return null;
  return auth.uid;
};

module.exports = { accountUid };
