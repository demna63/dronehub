#!/usr/bin/env node
/**
 * Move the old hangar (droneBuilds/*) into LEARN builds (builds/*).
 *
 *   node scripts/migrate-learn.mjs            # DRY RUN: prints the plan, writes nothing
 *   node scripts/migrate-learn.mjs --apply    # writes it
 *
 * Logic and tests: functions/learn/migrate.js, tests/emulator/migrate.learn.test.ts.
 * Re-running skips builds already migrated. droneBuilds is left untouched.
 * Take a backup first (`npm run backup`). Deploy functions + rules first.
 *
 * Requires ./firebase-service-account.json (gitignored) and firebase-admin,
 * which ships with ./functions. Against the emulator: set
 * FIRESTORE_EMULATOR_HOST and no key is needed.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { planMigration, applyMigration } = require('./learn/migrate.js');

const APPLY = process.argv.includes('--apply');
const KEY_PATH = './firebase-service-account.json';

if (process.env.FIRESTORE_EMULATOR_HOST) {
  initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-dronehub' });
} else {
  if (!existsSync(KEY_PATH)) {
    console.error(`missing ${KEY_PATH} (Firebase Console → Project settings → Service accounts)`);
    process.exit(1);
  }
  initializeApp({ credential: cert(JSON.parse(readFileSync(KEY_PATH, 'utf8'))) });
}
const db = getFirestore();

const plan = await planMigration(db);
console.log(`\n=== LEARN migration (droneBuilds → builds) — ${APPLY ? 'APPLY' : 'DRY RUN (nothing is written)'} ===\n`);
console.log(`droneBuilds: ${plan.total} · to migrate: ${plan.plans.length} · already migrated: ${plan.skipped.alreadyMigrated} · no owner: ${plan.skipped.noOwner}\n`);
for (const p of plan.plans) {
  console.log(`  ${p.id}  "${p.after.title}"  owner ${p.after.ownerUid}`);
  console.log(`    parts ${p.after.parts.length} (${p.after.parts.map((x) => x.category).join(', ') || '—'}) · photos ${p.after.photos.length}`
    + ` → ${p.counts ? 'counts toward stats.learn.builds' : 'does NOT count (needs ≥3 parts and ≥1 photo)'}`);
}

if (!APPLY) {
  console.log('\nDry run only. Re-run with --apply to write.\n');
  process.exit(0);
}
const results = await applyMigration(db, plan);
for (const r of results) console.log(`  builds/${r.id}: counter ${r.counter}`);
console.log(`\nApplied: ${results.length} build(s).\n`);
