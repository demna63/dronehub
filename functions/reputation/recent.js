/**
 * "Last 12 months" — recomputed from scratch once a day.
 *
 * Instead of a decay formula, the profile shows a total and a recent figure.
 * The recent figure is rebuilt every run from `reputationLedger`, where every
 * counting transaction records its action with a timestamp. A full recompute
 * is deterministic: running it twice gives the same result, and a pilot whose
 * activity has all aged out drops back to zero.
 */
const { Timestamp } = require('firebase-admin/firestore');
const { CONFIG, FieldValue, isExcluded } = require('./core');

const META_DOC = 'reputationMeta/recent';
const DAY_MS = 86_400_000;
const STAR_STEP = 20;
const BATCH_LIMIT = 400;

const emptyRecent = () => ({
  fly: { checkIns: 0, eventsHosted: 0 },
  learn: { builds: 0, postScoreCount: 0, postScoreAvg: null, acceptedAnswers: 0 },
  trade: { dealsConfirmed: 0, reviewCount: 0, reviewAvg: null },
});

/** Pure: ledger entries (already inside the window) → per-uid recent stats. */
const aggregate = (entries) => {
  const acc = new Map();
  const get = (uid) => {
    if (!acc.has(uid)) acc.set(uid, { ...emptyRecent(), _vote: { sum: 0, w: 0 }, _review: { sum: 0, w: 0 } });
    return acc.get(uid);
  };
  for (const e of entries) {
    if (typeof e.uid !== 'string' || !e.uid || isExcluded(e.uid)) continue;
    const r = get(e.uid);
    switch (e.kind) {
      case 'checkin': r.fly.checkIns += 1; break;
      case 'hosted': r.fly.eventsHosted += 1; break;
      case 'build': r.learn.builds += 1; break;
      case 'accepted': r.learn.acceptedAnswers += 1; break;
      case 'vote': {
        const w = Number(e.weight) || 0;
        r.learn.postScoreCount += 1;
        r._vote.sum += w * (Number(e.mean) || 0);
        r._vote.w += w;
        break;
      }
      case 'deal': r.trade.dealsConfirmed += 1; break;
      case 'review': {
        const w = Number(e.weight) || 0;
        r.trade.reviewCount += 1;
        r._review.sum += w * (Number(e.rating) || 0);
        r._review.w += w;
        break;
      }
      default: break;
    }
  }
  const out = new Map();
  for (const [uid, r] of acc) {
    const { _vote, _review, ...recent } = r;
    recent.learn.postScoreAvg = _vote.w > 0 ? Math.round((_vote.sum / _vote.w / STAR_STEP) * 10) / 10 : null;
    recent.trade.reviewAvg = _review.w > 0 ? Math.round((_review.sum / _review.w) * 10) / 10 : null;
    out.set(uid, recent);
  }
  return out;
};

/**
 * Rewrite stats.{fly,learn,trade}.last12m for every pilot with recent activity
 * and zero it for those who had some at the previous run but no longer do.
 * Never creates a profile that does not exist.
 * @returns {Promise<{ updated: number, zeroed: number, entries: number }>}
 */
const recomputeRecent = async (db, nowMs = Date.now()) => {
  const cutoff = Timestamp.fromMillis(nowMs - CONFIG.recentWindowDays * DAY_MS);
  const snap = await db.collection('reputationLedger').where('at', '>=', cutoff).get();
  const recent = aggregate(snap.docs.map((d) => d.data()));

  const meta = await db.doc(META_DOC).get();
  const previous = new Set(meta.exists ? meta.get('uids') || [] : []);
  // An excluded account (the news bot) is never written, not even as zeros:
  // the backfill removes its stats entirely.
  const uids = [...new Set([...recent.keys(), ...previous])].filter((uid) => !isExcluded(uid));

  let updated = 0;
  let zeroed = 0;
  for (let i = 0; i < uids.length; i += BATCH_LIMIT) {
    const slice = uids.slice(i, i + BATCH_LIMIT);
    const users = slice.length ? await db.getAll(...slice.map((uid) => db.doc(`users/${uid}`))) : [];
    const batch = db.batch();
    users.forEach((user) => {
      if (!user.exists) return;
      const values = recent.get(user.id) || emptyRecent();
      if (recent.has(user.id)) updated += 1; else zeroed += 1;
      batch.set(user.ref, {
        stats: {
          fly: { last12m: values.fly },
          learn: { last12m: values.learn },
          trade: { last12m: values.trade },
          recentComputedAt: FieldValue.serverTimestamp(),
        },
      }, { merge: true });
    });
    await batch.commit();
  }

  await db.doc(META_DOC).set({ uids: [...recent.keys()], computedAt: FieldValue.serverTimestamp() });
  return { updated, zeroed, entries: snap.size };
};

module.exports = { recomputeRecent, aggregate, emptyRecent };
