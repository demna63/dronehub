#!/usr/bin/env node
/**
 * Move legacy marketplace posts (posts/* category 'marketplace') into TRADE
 * listings as DRAFTS for their sellers.
 *
 *   node scripts/migrate-trade.mjs            # DRY RUN: prints the plan, writes nothing
 *   node scripts/migrate-trade.mjs --apply    # writes it
 *
 * Logic and tests: functions/trade/migrate.js, tests/emulator/migrate.trade.test.ts.
 * Re-running skips posts already migrated. Old posts are kept (marked
 * `migratedToListing`); the feed hides marketplace posts.
 * Take a backup first (`npm run backup`). Deploy functions + rules first.
 *
 * Requires ./firebase-service-account.json (gitignored) and firebase-admin,
 * which ships with ./functions. Against the emulators: set
 * FIRESTORE_EMULATOR_HOST / FIREBASE_STORAGE_EMULATOR_HOST; no key is needed.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { planMigration, applyMigration } = require('./trade/migrate.js');

const APPLY = process.argv.includes('--apply');
const KEY_PATH = './firebase-service-account.json';
/** The bucket: STORAGE_BUCKET, else VITE_FIREBASE_STORAGE_BUCKET from the SPA's .env files. */
const bucketName = () => {
  if (process.env.STORAGE_BUCKET) return process.env.STORAGE_BUCKET;
  for (const file of ['.env.production.local', '.env.local', '.env.production', '.env']) {
    if (!existsSync(file)) continue;
    const m = /^VITE_FIREBASE_STORAGE_BUCKET\s*=\s*["']?([^"'\s]+)/m.exec(readFileSync(file, 'utf8'));
    if (m) return m[1];
  }
  return null;
};

if (process.env.FIRESTORE_EMULATOR_HOST) {
  initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-dronehub', storageBucket: process.env.STORAGE_BUCKET || 'demo-dronehub.appspot.com' });
} else {
  if (!existsSync(KEY_PATH)) {
    console.error(`missing ${KEY_PATH} (Firebase Console → Project settings → Service accounts)`);
    process.exit(1);
  }
  const bucket = bucketName();
  if (!bucket) {
    console.error('set STORAGE_BUCKET (or VITE_FIREBASE_STORAGE_BUCKET in .env.local)');
    process.exit(1);
  }
  initializeApp({ credential: cert(JSON.parse(readFileSync(KEY_PATH, 'utf8'))), storageBucket: bucket });
}
const db = getFirestore();

const plan = await planMigration(db);
console.log(`\n=== TRADE migration (marketplace posts → listings, as drafts) — ${APPLY ? 'APPLY' : 'DRY RUN (nothing is written)'} ===\n`);
console.log(`marketplace posts: ${plan.total} · to migrate: ${plan.plans.length} · already migrated: ${plan.skipped.alreadyMigrated} · no owner: ${plan.skipped.noOwner}\n`);
for (const p of plan.plans) {
  console.log(`  ${p.id}  "${p.after.title}"  seller ${p.after.sellerUid}`);
  console.log(`    price ${JSON.stringify(p.oldPrice)} → ${p.after.price} ₾ · condition ${p.after.condition || '(seller chooses)'} · category (seller chooses) · photo ${p.photoPath ? 'yes → re-encoded' : 'none'}`);
}

if (!APPLY) {
  console.log('\nDry run only. Re-run with --apply to write.\n');
  process.exit(0);
}
const results = await applyMigration(db, getStorage().bucket(), plan);
for (const r of results) console.log(`  listings/${r.id}: ${r.created ? 'created (draft)' : 'skipped'}${r.photo ? ' · photo' : ''}`);
console.log(`\nApplied: ${results.filter((r) => r.created).length} listing(s).\n`);
