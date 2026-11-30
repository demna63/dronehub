#!/usr/bin/env node
/**
 * Pilot reputation backfill for data that predates it.
 *
 *   node scripts/backfill-reputation.mjs            # DRY RUN: prints the diff, writes nothing
 *   node scripts/backfill-reputation.mjs --apply    # writes it (then recomputes last-12-months)
 *
 * Logic and tests: functions/reputation/backfill.js, tests/emulator/backfill.test.ts.
 * Safe to re-run: totals are recomputed from source documents and set, never
 * incremented. Take a backup first (`npm run backup`).
 *
 * Deploy the functions BEFORE applying: once the triggers are live they keep
 * the totals in step; the backfill only fills in history.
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
const { planBackfill, applyBackfill } = require('./reputation/backfill.js');
const { recomputeRecent } = require('./reputation/recent.js');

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

const mask = (phone) => (phone.length > 4 ? `${'•'.repeat(phone.length - 4)}${phone.slice(-4)}` : '••••');
const fmt = (v) => (v === undefined ? '∅' : JSON.stringify(v));

const plan = await planBackfill(db);

console.log(`\n=== Pilot reputation backfill — ${APPLY ? 'APPLY' : 'DRY RUN (nothing is written)'} ===\n`);

console.log(`users/{uid}.stats.learn — ${plan.statChanges.length} profile(s) change`);
for (const c of plan.statChanges) {
  const fields = Object.keys(c.after).filter((k) => (c.before[k] ?? (k === 'postScoreAvg' ? null : 0)) !== c.after[k]);
  console.log(`  ${c.uid}: ${fields.map((k) => `${k} ${fmt(c.before[k])} → ${fmt(c.after[k])}`).join(', ')}`);
}

const counted = plan.voteUpdates.filter((v) => v.rep.counted).length;
console.log(`\nposts/*/votes — ${plan.voteUpdates.length} vote(s) get rep/postAuthorId (${counted} count toward an author; weight of a trust-0 rater: ${plan.weightNote})`);
console.log(`reputationLedger — ${plan.ledger.length} entr(y/ies): ${Object.entries(plan.ledger.reduce((a, l) => ({ ...a, [l.kind]: (a[l.kind] || 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);

console.log(`\nmarketplace phone → private contact — ${plan.phoneMoves.length} listing(s)`);
for (const m of plan.phoneMoves) {
  console.log(`  posts/${m.postId}: remove public phone ${mask(m.phone)}${m.copyToContact ? ` → users/${m.sellerUid}/private/contact` : ' (seller already has a contact phone, or no profile — not copied)'}`);
}

console.log(`\nlocation → region — ${plan.regions.length} mapped, ${plan.unmappedLocations.length} left as they are`);
for (const r of plan.regions) console.log(`  ${r.uid}: "${r.location}" → ${r.region}`);
for (const u of plan.unmappedLocations) console.log(`  ${u.uid}: "${u.location}" — no exact match, unchanged`);

console.log(`\nexcluded accounts (bots) — ${plan.excludedResets.length} reset`);
for (const x of plan.excludedResets) console.log(`  ${x.uid}: remove stats/trustLevel and ${x.ledgerIds.length} ledger entr(y/ies)`);

console.log('\nskipped:', plan.skipped);

if (!APPLY) {
  console.log('\nDry run only. Re-run with --apply to write.\n');
  process.exit(0);
}

const { writes } = await applyBackfill(db, plan);
console.log(`\nwrote ${writes} operation(s)`);
const recent = await recomputeRecent(db);
console.log('last 12 months recomputed:', recent);
