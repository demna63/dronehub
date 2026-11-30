#!/usr/bin/env node
/**
 * Grant or revoke the `moderator` custom claim — the only way to become a
 * moderator. Runs locally with admin credentials; there is no client path.
 *
 *   node scripts/set-moderator.mjs <uid>            # show current claims, change nothing
 *   node scripts/set-moderator.mjs <uid> --grant    # add moderator: true
 *   node scripts/set-moderator.mjs <uid> --revoke   # remove it
 *
 * Requires ./firebase-service-account.json (gitignored) and firebase-admin,
 * which ships with ./functions. The user must sign out and in again (or wait
 * up to an hour) before the new token carries the claim.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

const KEY_PATH = './firebase-service-account.json';
const [uid, flag] = process.argv.slice(2);

if (!uid || (flag && !['--grant', '--revoke'].includes(flag))) {
  console.error('usage: node scripts/set-moderator.mjs <uid> [--grant | --revoke]');
  process.exit(2);
}
if (!existsSync(KEY_PATH)) {
  console.error(`missing ${KEY_PATH} (Firebase Console → Project settings → Service accounts)`);
  process.exit(1);
}

initializeApp({ credential: cert(JSON.parse(readFileSync(KEY_PATH, 'utf8'))) });
const auth = getAuth();
const user = await auth.getUser(uid);
const claims = { ...(user.customClaims ?? {}) };
console.log(`${user.displayName ?? '(no name)'} <${user.email ?? 'no email'}> claims:`, claims);

if (!flag) process.exit(0);
if (flag === '--grant') claims.moderator = true;
else delete claims.moderator;
await auth.setCustomUserClaims(uid, claims);
console.log(`${flag === '--grant' ? 'granted' : 'revoked'} moderator for ${uid}:`, claims);
