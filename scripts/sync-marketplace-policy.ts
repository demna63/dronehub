#!/usr/bin/env node
/**
 * Sync src/config/marketplace-policy.ts → Firestore config/marketplace
 * { reviewed: isMarketplaceOpen(), version, reviewedAt }.
 *
 *   npm run sync:marketplace -- --project <id>            # DRY RUN (default): prints the diff, writes nothing
 *   npm run sync:marketplace -- --project <id> --apply    # writes it
 *
 * --project is required (there is no default project) and must match the
 * service account in ./firebase-service-account.json. Against the emulator:
 * FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 and --project demo-dronehub.
 *
 * The policy is read from the bundle the Cloud Functions use
 * (functions/generated/shared.js, built by scripts/build-functions-shared.mjs —
 * the npm script builds it first), so the script and the server can never
 * disagree. If the policy is not open, --apply writes reviewed:false and
 * warns: that closes the marketplace without touching any listing.
 *
 * Runs on Node 22 with --experimental-strip-types (only erasable TypeScript).
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

interface ConfigChange { key: string; from: unknown; to: unknown }
interface Shared {
  MARKETPLACE_POLICY: { version: number; reviewedAt: string | null };
  isMarketplaceOpen: () => boolean;
  unverifiedReferences: () => readonly { claim: string }[];
  desiredMarketplaceConfig: () => { reviewed: boolean; version: number; reviewedAt: string | null };
  diffMarketplaceConfig: (current: Record<string, unknown> | null, desired: object) => ConfigChange[];
}

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const APPLY = args.includes('--apply');
const PROJECT = flag('--project');
const KEY_PATH = './firebase-service-account.json';

if (!PROJECT || PROJECT.startsWith('--')) {
  console.error('--project <id> is required (no default project).');
  process.exit(2);
}

const shared = require('./generated/shared.js') as Shared;
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

if (process.env.FIRESTORE_EMULATOR_HOST) {
  initializeApp({ projectId: PROJECT });
} else {
  if (!existsSync(KEY_PATH)) {
    console.error(`missing ${KEY_PATH} (Firebase Console → Project settings → Service accounts)`);
    process.exit(1);
  }
  const key = JSON.parse(readFileSync(KEY_PATH, 'utf8')) as { project_id?: string };
  if (key.project_id !== PROJECT) {
    console.error(`--project ${PROJECT} does not match the service account (${key.project_id}). Refusing.`);
    process.exit(2);
  }
  initializeApp({ credential: cert(key), projectId: PROJECT });
}

const ref = getFirestore().doc('config/marketplace');
const snap = await ref.get();
const current = snap.exists ? (snap.data() as Record<string, unknown>) : null;
const desired = shared.desiredMarketplaceConfig();
const changes = shared.diffMarketplaceConfig(current, desired);

console.log(`\n=== config/marketplace on ${PROJECT} — ${APPLY ? 'APPLY' : 'DRY RUN (nothing is written)'} ===\n`);
if (!shared.isMarketplaceOpen()) {
  const unverified = shared.unverifiedReferences();
  console.warn('WARNING: the policy is NOT open (reviewed / reviewedBy / reviewedAt / sources).');
  if (unverified.length) console.warn(`  unverified sources: ${unverified.length}`);
  console.warn('  Applying writes reviewed:false — the marketplace closes (no listing is changed).\n');
}
if (changes.length === 0) {
  console.log('No changes: config/marketplace already matches the policy.\n');
  process.exit(0);
}
for (const c of changes) {
  console.log(`  ${c.key}: ${JSON.stringify(c.from)} → ${c.to === undefined ? '(removed)' : JSON.stringify(c.to)}`);
}
if (!APPLY) {
  console.log('\nDry run only. Re-run with --apply to write.\n');
  process.exit(0);
}
await ref.set({ ...desired, updatedAt: FieldValue.serverTimestamp() });
console.log(`\nWritten: reviewed=${desired.reviewed}, version=${desired.version}.\n`);
