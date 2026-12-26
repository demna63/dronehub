#!/usr/bin/env node
/**
 * Writes feed thumbnails for post images uploaded before `onPostImageUploaded`
 * was deployed. New uploads get theirs from the Storage trigger; this covers the
 * rest, using the same code (functions/postThumbs.js), so both produce identical
 * files at posts/thumbs/{name}.webp.
 *
 * Until it has run, the feed still works: a row without a thumb falls back to the
 * original image (src/components/PostThumbnail.tsx).
 *
 * Usage (from the repo root, after `npm ci --prefix functions`):
 *   node scripts/backfill-post-thumbs.mjs --dry-run
 *   node scripts/backfill-post-thumbs.mjs
 *   node scripts/backfill-post-thumbs.mjs --force   # rewrite thumbs that already exist
 *
 * Requires a service-account key at ./firebase-service-account.json (gitignored).
 * The bucket defaults to the project's; override with --bucket=<name>.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const DRY_RUN = process.argv.includes('--dry-run');
const FORCE = process.argv.includes('--force');
const BUCKET_ARG = process.argv.find((arg) => arg.startsWith('--bucket='));
const KEY_PATH = './firebase-service-account.json';
const CONCURRENCY = 4;

if (!existsSync(KEY_PATH)) {
  console.error(`Missing ${KEY_PATH} — download a service-account key from the Firebase console first.`);
  process.exit(1);
}

// sharp and firebase-admin ship with ./functions; postThumbs.js requires sharp
// from there too, so the thumbnails match the trigger's byte for byte.
const admin = require('../functions/node_modules/firebase-admin');
const postThumbs = require('../functions/postThumbs.js');

const key = JSON.parse(readFileSync(KEY_PATH, 'utf8'));
const bucketName = BUCKET_ARG ? BUCKET_ARG.slice('--bucket='.length) : `${key.project_id}.firebasestorage.app`;

admin.initializeApp({ credential: admin.credential.cert(key), storageBucket: bucketName });
const bucket = admin.storage().bucket();

const [files] = await bucket.getFiles({ prefix: 'posts/' });
const sources = files.filter((file) => postThumbs.thumbPathFor(file.name));
const existing = new Set(
  files.filter((file) => file.name.startsWith(postThumbs.THUMB_PREFIX)).map((file) => file.name),
);
const todo = sources.filter((file) => FORCE || !existing.has(postThumbs.thumbPathFor(file.name)));

console.log(`${bucketName}: ${sources.length} post images, ${existing.size} thumbs, ${todo.length} to write${DRY_RUN ? ' (dry run)' : ''}.`);
if (DRY_RUN) {
  for (const file of todo.slice(0, 20)) console.log(`  ${file.name} -> ${postThumbs.thumbPathFor(file.name)}`);
  process.exit(0);
}

const counts = { written: 0, skipped: 0, ignored: 0, failed: 0 };
let next = 0;
const worker = async () => {
  while (next < todo.length) {
    const file = todo[next++];
    try {
      const outcome = await postThumbs.handlePostImage(bucket, {
        name: file.name,
        contentType: file.metadata.contentType,
        size: file.metadata.size,
      });
      counts[outcome] += 1;
    } catch (error) {
      counts.failed += 1;
      console.warn(`  failed: ${file.name}: ${error instanceof Error ? error.message : error}`);
    }
  }
};
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`Done: ${counts.written} written, ${counts.skipped} skipped (not an image or too large), ${counts.failed} failed.`);
