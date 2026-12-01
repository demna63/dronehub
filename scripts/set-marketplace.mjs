#!/usr/bin/env node
/**
 * Switch listing creation on or off in production (config/marketplace).
 *
 *   node scripts/set-marketplace.mjs --status
 *   node scripts/set-marketplace.mjs --enable     # refused while the policy is not reviewed
 *   node scripts/set-marketplace.mjs --disable
 *
 * Run `node scripts/build-functions-shared.mjs` first (it bundles the policy).
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
// Same policy code as the SPA, bundled by scripts/build-functions-shared.mjs.
const { MARKETPLACE_POLICY: POLICY, isMarketplaceOpen } = require('./generated/shared.js');

const KEY_PATH = './firebase-service-account.json';
if (process.env.FIRESTORE_EMULATOR_HOST) initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-dronehub' });
else {
  if (!existsSync(KEY_PATH)) { console.error(`missing ${KEY_PATH}`); process.exit(1); }
  initializeApp({ credential: cert(JSON.parse(readFileSync(KEY_PATH, 'utf8'))) });
}
const ref = getFirestore().doc('config/marketplace');
const arg = process.argv[2];

if (arg === '--enable') {
  if (!isMarketplaceOpen()) {
    console.error('Refused: src/config/marketplace-policy.ts is not open (reviewed, reviewedBy, reviewedAt and every reference verified).');
    process.exit(1);
  }
  await ref.set({ listingsEnabled: true, policyVersion: POLICY.version, updatedAt: FieldValue.serverTimestamp() });
  console.log(`config/marketplace: listings ENABLED (policy v${POLICY.version}).`);
} else if (arg === '--disable') {
  await ref.set({ listingsEnabled: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log('config/marketplace: listings DISABLED.');
} else {
  const snap = await ref.get();
  console.log(snap.exists ? snap.data() : 'config/marketplace does not exist (listings disabled).');
  console.log(`policy open: ${isMarketplaceOpen()}, version ${POLICY.version}`);
}
