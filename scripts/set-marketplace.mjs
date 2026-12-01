#!/usr/bin/env node
/**
 * Switch listing creation on or off in production (config/marketplace).
 *
 *   node scripts/set-marketplace.mjs --status
 *   node scripts/set-marketplace.mjs --enable     # refused while the policy is not reviewed
 *   node scripts/set-marketplace.mjs --disable
 *
 * The document also carries the prohibited categories, because firestore.rules
 * cannot read the JSON file. Re-run --enable after every policy change.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const POLICY = require('./config/marketplace-policy.json');

const KEY_PATH = './firebase-service-account.json';
if (process.env.FIRESTORE_EMULATOR_HOST) initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-dronehub' });
else {
  if (!existsSync(KEY_PATH)) { console.error(`missing ${KEY_PATH}`); process.exit(1); }
  initializeApp({ credential: cert(JSON.parse(readFileSync(KEY_PATH, 'utf8'))) });
}
const ref = getFirestore().doc('config/marketplace');
const arg = process.argv[2];

if (arg === '--enable') {
  if (POLICY.reviewed !== true) {
    console.error('Refused: functions/config/marketplace-policy.json has reviewed !== true.');
    process.exit(1);
  }
  await ref.set({ listingsEnabled: true, policyVersion: POLICY.version, prohibitedCategories: POLICY.prohibitedCategories, updatedAt: FieldValue.serverTimestamp() });
  console.log(`config/marketplace: listings ENABLED (policy v${POLICY.version}).`);
} else if (arg === '--disable') {
  await ref.set({ listingsEnabled: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log('config/marketplace: listings DISABLED.');
} else {
  const snap = await ref.get();
  console.log(snap.exists ? snap.data() : 'config/marketplace does not exist (listings disabled).');
  console.log(`policy reviewed: ${POLICY.reviewed}, version ${POLICY.version}`);
}
