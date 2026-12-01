#!/usr/bin/env node
/**
 * Migrate spots and events to the FLY model.
 *
 *   node scripts/migrate-fly.mjs            # DRY RUN: prints the diff, writes nothing
 *   node scripts/migrate-fly.mjs --apply    # writes it
 *
 * Logic and tests: functions/fly/migrate.js, tests/emulator/migrate.fly.test.ts.
 * Re-running is a no-op. Take a backup first (`npm run backup`).
 *
 * Order: apply BEFORE deploying the new firestore.rules — the new rules hide
 * spots without `moderationStatus`, so un-migrated pins would vanish from the map.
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
const { planMigration, applyMigration } = require('./fly/migrate.js');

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

const fmt = (v) => {
  if (v === undefined) return '∅';
  if (v && typeof v.toDate === 'function') return v.toDate().toISOString();
  return JSON.stringify(v);
};

const plan = await planMigration(db);
console.log(`\n=== FLY migration — ${APPLY ? 'APPLY' : 'DRY RUN (nothing is written)'} ===\n`);

console.log(`spots — ${plan.spotPlans.length} of ${plan.spotsTotal} change`);
for (const { id, before, plan: p } of plan.spotPlans) {
  console.log(`  ${id} (${before.name ?? '?'})`);
  for (const [k, v] of Object.entries(p.set)) {
    if (fmt(before[k]) !== fmt(v)) console.log(`    ${k}: ${fmt(before[k])} → ${fmt(v)}`);
  }
  for (const k of p.remove) console.log(`    ${k}: ${fmt(before[k])} → (removed)`);
}

console.log(`\nevents — ${plan.eventPlans.length} of ${plan.eventsTotal} change`);
for (const { id, before, plan: p } of plan.eventPlans) {
  console.log(`  ${id} (${before.title ?? '?'})`);
  for (const [k, v] of Object.entries(p.set)) console.log(`    ${k}: ${fmt(before[k])} → ${fmt(v)}`);
  for (const k of p.remove) console.log(`    ${k}: ${fmt(before[k])} → (removed)`);
  for (const r of p.rsvpChanges) console.log(`    rsvps/${r.uid}.status → ${r.status}`);
}

if (!APPLY) {
  console.log('\nDry run only. Re-run with --apply to write.\n');
  process.exit(0);
}
const { ops } = await applyMigration(db, plan);
console.log(`\nApplied: ${ops} write(s).\n`);
