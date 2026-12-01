/**
 * One-off: the old hangar (droneBuilds/*) → LEARN builds (builds/*).
 * Run by scripts/migrate-learn.mjs (dry run by default).
 *
 * Old: name, frame, motors, fc_esc, vtx, camera (free text), image, status
 *      flying|wip|broken, userId — or authorId on older documents.
 * New: see firestore.rules `builds`. The id is kept, so a ledger entry the
 *      old trigger wrote (`build_{id}`) is reconciled by syncBuild: kept when
 *      the build still qualifies (public, ≥3 parts, ≥1 photo), released when
 *      it does not.
 *
 * Re-running skips builds that already exist. droneBuilds documents are left
 * in place (rollback); deleting them is a later, separate step.
 */
const { syncBuild } = require('../reputation/learn');

const PART_FIELDS = [['frame', 'frame'], ['motors', 'motors'], ['fc_esc', 'fc'], ['vtx', 'vtx'], ['camera', 'camera']];

const clean = (v) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s+/g, ' ').trim() : '');

/** @returns {Record<string, unknown> | null} the new builds/{id} document, or null when it cannot be owned */
const planBuild = (old) => {
  const ownerUid = clean(old.userId) || clean(old.authorId);
  if (!ownerUid) return null;
  const parts = PART_FIELDS
    .map(([field, category]) => ({ category, brand: '', model: clean(old[field]).slice(0, 80) }))
    .filter((p) => p.model !== '');
  const image = clean(old.image);
  return {
    ownerUid,
    title: (clean(old.name) || 'Build').slice(0, 120),
    description: '',
    lang: 'ka',
    photos: image.startsWith('https://') ? [image] : [],
    parts,
    tunes: [],
    visibility: 'public',
    status: 'published',
    ...(old.createdAt ? { createdAt: old.createdAt } : {}),
  };
};

const planMigration = async (db) => {
  const [old, existing] = await Promise.all([db.collection('droneBuilds').get(), db.collection('builds').get()]);
  const have = new Set(existing.docs.map((d) => d.id));
  const plans = [];
  const skipped = { alreadyMigrated: 0, noOwner: 0 };
  for (const doc of old.docs) {
    if (have.has(doc.id)) { skipped.alreadyMigrated += 1; continue; }
    const next = planBuild(doc.data());
    if (!next) { skipped.noOwner += 1; continue; }
    plans.push({ id: doc.id, before: doc.data(), after: next, counts: next.parts.length >= 3 && next.photos.length >= 1 });
  }
  return { plans, skipped, total: old.size };
};

const applyMigration = async (db, { plans }) => {
  const results = [];
  for (const p of plans) {
    await db.doc(`builds/${p.id}`).create(p.after);
    // The trigger does the same once deployed; calling it here makes the
    // counter right even if the migration runs first. Idempotent.
    results.push({ id: p.id, counter: await syncBuild(db, p.id) });
  }
  return results;
};

module.exports = { planBuild, planMigration, applyMigration };
