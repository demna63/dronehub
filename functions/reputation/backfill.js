/**
 * One-off backfill of pilot reputation for data that predates it.
 *
 * NOT exported as a Cloud Function. Run through scripts/backfill-reputation.mjs:
 * dry-run by default (prints the diff), writes only with --apply.
 *
 * Idempotent by construction: every total is recomputed from its source
 * documents and SET, never incremented; ledger entries have deterministic ids.
 * Running it twice changes nothing the second time.
 *
 * What it does
 *   1. builds        → stats.learn.builds + ledger `build_{id}` (qualifying builds/* only)
 *   2. post votes    → stats.learn.postScore* (weighted by the rater's trust
 *                      level, self-ratings excluded), `rep` + `postAuthorId`
 *                      on each vote (so a later re-rate subtracts correctly),
 *                      ledger `vote_{postId}_{uid}`
 *   3. listing phone → seller's users/{uid}/private/contact (only if it has
 *                      no phone yet), then removed from the public listing
 *   4. location      → region, only for an exact known place name and only
 *                      when no region is set; everything else is left alone
 *   5. excluded accounts (the news bot) → their `stats` and ledger entries are
 *                      removed; they never earn reputation
 * Then the caller runs recomputeRecent for stats.*.last12m.
 */
const { FieldValue } = require('firebase-admin/firestore');
const { voteWeight, trustLevelOf, ledgerRef, isExcluded } = require('./core');
const { voteContribution, nextPostScore, buildQualifies } = require('./learn');

/** Exact place names (lower-cased, trimmed) → region id. Ambiguous text maps to nothing. */
const PLACE_TO_REGION = new Map(Object.entries({
  'tbilisi': 'tbilisi', 'თბილისი': 'tbilisi',
  'batumi': 'adjara', 'ბათუმი': 'adjara', 'adjara': 'adjara', 'აჭარა': 'adjara',
  'kutaisi': 'imereti', 'ქუთაისი': 'imereti', 'imereti': 'imereti', 'იმერეთი': 'imereti',
  'rustavi': 'kvemo-kartli', 'რუსთავი': 'kvemo-kartli',
  'gori': 'shida-kartli', 'გორი': 'shida-kartli',
  'telavi': 'kakheti', 'თელავი': 'kakheti', 'kakheti': 'kakheti', 'კახეთი': 'kakheti',
  'zugdidi': 'samegrelo-zemo-svaneti', 'ზუგდიდი': 'samegrelo-zemo-svaneti',
  'mtskheta': 'mtskheta-mtianeti', 'მცხეთა': 'mtskheta-mtianeti',
  'akhaltsikhe': 'samtskhe-javakheti', 'ახალციხე': 'samtskhe-javakheti',
  'ozurgeti': 'guria', 'ოზურგეთი': 'guria',
  'ambrolauri': 'racha-lechkhumi-kvemo-svaneti', 'ამბროლაური': 'racha-lechkhumi-kvemo-svaneti',
}));

const regionForLocation = (location) => {
  const key = String(location || '').trim().toLowerCase().replace(/[.,]+$/, '');
  return PLACE_TO_REGION.get(key) || null;
};

const hasAxes = (vote) => ['utility', 'skill', 'vision'].every((axis) => Number.isFinite(Number(vote[axis])) && vote[axis] !== undefined);

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj ? obj[k] : undefined]));

/**
 * Read everything and return the plan. Writes nothing.
 * @returns {Promise<object>} plan with per-user stat changes, vote updates, ledger entries, phone moves, regions
 */
const planBackfill = async (db) => {
  const usersSnap = await db.collection('users').get();
  const users = new Map(usersSnap.docs.map((d) => [d.id, d.data()]));

  const learn = new Map(); // uid → { builds, postScoreSum, postScoreWeight, postScoreCount }
  const learnOf = (uid) => {
    if (!learn.has(uid)) learn.set(uid, { builds: 0, sum: 0, weight: 0, count: 0 });
    return learn.get(uid);
  };
  const ledger = [];
  const voteUpdates = [];
  const skipped = { buildsWithoutProfile: 0, legacyVotesWithoutAxes: 0, selfRatings: 0, votesOnMissingPosts: 0 };

  // 1. builds
  const builds = await db.collection('builds').get();
  for (const b of builds.docs) {
    // Same rule as the onLearnBuildWritten trigger: published, public, ≥3 parts, ≥1 photo.
    if (!buildQualifies(b.data())) continue;
    const uid = b.get('ownerUid');
    if (!users.has(uid)) { skipped.buildsWithoutProfile += 1; continue; }
    learnOf(uid).builds += 1;
    ledger.push({ kind: 'build', sourceId: b.id, entry: { uid, pillar: 'learn', at: b.get('createdAt') || null } });
  }

  // 2. votes
  const posts = new Map();
  const votes = await db.collectionGroup('votes').get();
  for (const v of votes.docs) {
    const postRef = v.ref.parent.parent;
    if (!postRef || postRef.parent.id !== 'posts') continue;
    if (!posts.has(postRef.id)) {
      const p = await postRef.get();
      posts.set(postRef.id, p.exists ? p.data() : null);
    }
    const post = posts.get(postRef.id);
    const authorUid = post ? post.authorId : null;
    const vote = v.data();
    const raterUid = v.id;
    if (!authorUid) { skipped.votesOnMissingPosts += 1; continue; }
    if (!hasAxes(vote)) { skipped.legacyVotesWithoutAxes += 1; continue; }
    const rep = voteContribution({
      raterUid,
      authorUid,
      raterData: users.get(raterUid) || null,
      axes: { utility: Number(vote.utility), skill: Number(vote.skill), vision: Number(vote.vision) },
      post,
    });
    if (!rep.counted) skipped.selfRatings += 1;
    voteUpdates.push({ path: v.ref.path, rep, postAuthorId: authorUid, before: pick(vote, ['rep', 'postAuthorId']) });
    if (rep.counted && users.has(authorUid)) {
      const l = learnOf(authorUid);
      l.sum += rep.weight * rep.mean;
      l.weight += rep.weight;
      l.count += 1;
      ledger.push({
        kind: 'vote',
        sourceId: `${postRef.id}_${raterUid}`,
        entry: { uid: authorUid, pillar: 'learn', weight: rep.weight, mean: rep.mean, at: vote.updatedAt || vote.createdAt || null },
      });
    }
  }

  // Per-user learn totals (set, not increment).
  const statChanges = [];
  for (const [uid, data] of users) {
    if (isExcluded(uid)) continue;
    const current = (data.stats && data.stats.learn) || {};
    const l = learn.get(uid) || { builds: 0, sum: 0, weight: 0, count: 0 };
    const score = nextPostScore({}, null, null);
    const next = {
      builds: l.builds,
      ...(l.count > 0
        ? nextPostScore({ postScoreSum: l.sum, postScoreWeight: l.weight, postScoreCount: l.count }, null, null)
        : score),
    };
    const before = pick(current, Object.keys(next));
    const changed = Object.keys(next).some((k) => (before[k] ?? (k === 'postScoreAvg' ? null : 0)) !== next[k]);
    if (changed) statChanges.push({ uid, before, after: next });
  }

  // 3. phone off public listings
  const phoneMoves = [];
  const listings = await db.collection('posts').where('category', '==', 'marketplace').get();
  for (const p of listings.docs) {
    const phone = p.get('phone');
    if (phone === undefined) continue;
    const sellerUid = p.get('authorId');
    const contact = users.has(sellerUid) ? await db.doc(`users/${sellerUid}/private/contact`).get() : null;
    const hasPhone = Boolean(contact && contact.exists && String(contact.get('phone') || '').trim());
    phoneMoves.push({
      postId: p.id,
      sellerUid,
      phone: String(phone || '').trim().slice(0, 32),
      copyToContact: Boolean(users.has(sellerUid) && String(phone || '').trim() && !hasPhone),
    });
  }

  // 4. location → region
  const regions = [];
  const unmappedLocations = [];
  for (const [uid, data] of users) {
    if (data.region || !data.location) continue;
    const region = regionForLocation(data.location);
    if (region) regions.push({ uid, location: data.location, region });
    else unmappedLocations.push({ uid, location: data.location });
  }

  // 5. excluded accounts: remove whatever reputation they hold
  const excludedResets = [];
  for (const uid of users.keys()) {
    if (!isExcluded(uid)) continue;
    const entries = await db.collection('reputationLedger').where('uid', '==', uid).get();
    const hasStats = users.get(uid).stats !== undefined || users.get(uid).trustLevel !== undefined;
    if (hasStats || !entries.empty) excludedResets.push({ uid, ledgerIds: entries.docs.map((d) => d.id) });
  }

  return { statChanges, voteUpdates, ledger, phoneMoves, regions, unmappedLocations, excludedResets, skipped, weightNote: voteWeight(0) };
};

/** Write the plan. Batched; safe to re-run. */
const applyBackfill = async (db, plan) => {
  const ops = [];
  for (const c of plan.statChanges) {
    ops.push((b) => b.set(db.doc(`users/${c.uid}`), { stats: { learn: c.after } }, { merge: true }));
  }
  for (const v of plan.voteUpdates) {
    ops.push((b) => b.update(db.doc(v.path), { rep: v.rep, postAuthorId: v.postAuthorId }));
  }
  for (const l of plan.ledger) {
    ops.push((b) => b.set(ledgerRef(db, l.kind, l.sourceId), {
      kind: l.kind,
      sourceId: l.sourceId,
      ...l.entry,
      at: l.entry.at || FieldValue.serverTimestamp(),
    }));
  }
  for (const m of plan.phoneMoves) {
    if (m.copyToContact) {
      ops.push((b) => b.set(db.doc(`users/${m.sellerUid}/private/contact`), { phone: m.phone, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
    }
    ops.push((b) => b.update(db.doc(`posts/${m.postId}`), { phone: FieldValue.delete() }));
  }
  for (const r of plan.regions) {
    ops.push((b) => b.update(db.doc(`users/${r.uid}`), { region: r.region }));
  }
  for (const x of plan.excludedResets || []) {
    ops.push((b) => b.update(db.doc(`users/${x.uid}`), { stats: FieldValue.delete(), trustLevel: FieldValue.delete() }));
    for (const id of x.ledgerIds) ops.push((b) => b.delete(db.doc(`reputationLedger/${id}`)));
  }

  const LIMIT = 400;
  for (let i = 0; i < ops.length; i += LIMIT) {
    const batch = db.batch();
    ops.slice(i, i + LIMIT).forEach((op) => op(batch));
    await batch.commit();
  }
  return { writes: ops.length };
};

module.exports = { planBackfill, applyBackfill, regionForLocation, trustLevelOf };
