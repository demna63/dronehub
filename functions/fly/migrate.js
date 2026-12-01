/**
 * One-off migration of spots and events written before the FLY model
 * (scripts/migrate-fly.mjs). Pure planning functions + an apply step, so the
 * dry run and the tests see exactly what --apply would write.
 *
 * Old spot:  type/types ∈ bando|cinematic|freestyle|racing|open, status open|closed,
 *            desc|description, image, author (display name)
 * New spot:  type, disciplines, hazards, permission, access, visibility,
 *            moderationStatus, photos, geohash (see firestore.rules)
 *
 * Pins that were public before stay public and are grandfathered as approved.
 * Re-running is a no-op: an already-migrated document plans no change.
 */
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { geohashOf } = require('./spotGeo');

const OLD_TO_TYPE = { bando: 'bando', racing: 'track', cinematic: 'field', freestyle: 'field', open: 'field' };
const OLD_TO_DISCIPLINE = { freestyle: 'freestyle', racing: 'racing', cinematic: 'cinewhoop' };
const LEGACY_SPOT_FIELDS = ['types', 'status', 'desc', 'image', 'author'];

const isMigratedSpot = (d) => typeof d.moderationStatus === 'string' && typeof d.access === 'string';

/** @returns {{ set: Record<string, unknown>, remove: string[] } | null} null = nothing to do */
const planSpot = (d) => {
  if (isMigratedSpot(d)) return null;
  const oldTypes = Array.isArray(d.types) && d.types.length > 0 ? d.types : [d.type].filter(Boolean);
  const primary = oldTypes.find((t) => OLD_TO_TYPE[t]) ?? 'other';
  const type = OLD_TO_TYPE[primary] ?? 'other';
  const disciplines = [...new Set(oldTypes.map((t) => OLD_TO_DISCIPLINE[t]).filter(Boolean))];
  const description = typeof d.description === 'string' ? d.description : typeof d.desc === 'string' ? d.desc : '';
  const image = typeof d.image === 'string' && d.image.trim() !== '' ? d.image.trim() : null;
  const set = {
    type,
    disciplines,
    hazards: Array.isArray(d.hazards) ? d.hazards : [],
    permission: type === 'bando' ? 'ask-owner' : 'unknown',
    access: d.status === 'closed' ? 'closed' : 'open',
    visibility: 'public',
    moderationStatus: 'approved',
    photos: image ? [image] : [],
    description: description.slice(0, 2000),
  };
  const hash = geohashOf(d);
  if (hash) set.geohash = hash;
  return { set, remove: LEGACY_SPOT_FIELDS.filter((f) => f in d) };
};

const OLD_RSVP = { going: 'going', maybe: 'cancelled', declined: 'cancelled' };

/** Events: durationMin → endsAt, a level, server counters from the RSVPs. */
const planEvent = (d, rsvps) => {
  if (d.endsAt && typeof d.level === 'string') return null;
  const startsMs = d.startsAt && typeof d.startsAt.toMillis === 'function' ? d.startsAt.toMillis() : NaN;
  if (!Number.isFinite(startsMs)) return null;
  const rsvpChanges = rsvps
    .filter((r) => OLD_RSVP[r.status] && OLD_RSVP[r.status] !== r.status)
    .map((r) => ({ uid: r.uid, status: OLD_RSVP[r.status] }));
  const going = rsvps.filter((r) => (OLD_RSVP[r.status] ?? r.status) === 'going' || r.checkedIn === true).length;
  return {
    set: {
      endsAt: Timestamp.fromMillis(startsMs + (Number(d.durationMin) || 120) * 60_000),
      level: 'all',
      goingCount: going,
      checkInCount: rsvps.filter((r) => r.checkedIn === true).length,
    },
    remove: 'durationMin' in d ? ['durationMin'] : [],
    rsvpChanges,
  };
};

const planMigration = async (db) => {
  const [spots, events] = await Promise.all([db.collection('spots').get(), db.collection('events').get()]);
  const spotPlans = spots.docs
    .map((doc) => ({ id: doc.id, before: doc.data(), plan: planSpot(doc.data()) }))
    .filter((p) => p.plan);
  const eventPlans = [];
  for (const doc of events.docs) {
    const rsvps = (await doc.ref.collection('rsvps').get()).docs.map((r) => ({ uid: r.id, ...r.data() }));
    const plan = planEvent(doc.data(), rsvps);
    if (plan) eventPlans.push({ id: doc.id, before: doc.data(), plan });
  }
  return { spotPlans, eventPlans, spotsTotal: spots.size, eventsTotal: events.size };
};

const applyMigration = async (db, { spotPlans, eventPlans }) => {
  const batch = db.batch();
  let ops = 0;
  for (const { id, plan } of spotPlans) {
    batch.update(db.doc(`spots/${id}`), { ...plan.set, ...Object.fromEntries(plan.remove.map((f) => [f, FieldValue.delete()])) });
    ops += 1;
  }
  for (const { id, plan } of eventPlans) {
    batch.update(db.doc(`events/${id}`), { ...plan.set, ...Object.fromEntries(plan.remove.map((f) => [f, FieldValue.delete()])) });
    ops += 1;
    for (const r of plan.rsvpChanges) {
      batch.update(db.doc(`events/${id}/rsvps/${r.uid}`), { status: r.status });
      ops += 1;
    }
  }
  if (ops > 500) throw new Error(`migration has ${ops} writes; split it`);
  if (ops > 0) await batch.commit();
  return { ops };
};

module.exports = { planSpot, planEvent, planMigration, applyMigration };
