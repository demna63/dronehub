/**
 * RSVPs for group flights, with capacity and a waitlist.
 *
 * One transaction reads the event (capacity + counters) and the caller's RSVP,
 * and moves both together, so N+k pilots tapping "going" at once still yields
 * exactly `capacity` going and k waitlisted. Cancelling a "going" seat promotes
 * the earliest waitlisted pilot inside the same transaction.
 *
 * Event fields owned here: goingCount, waitlistCount (absent = 0).
 * RSVP document (events/{id}/rsvps/{uid}): status 'going'|'waitlist'|'cancelled',
 * waitlistedAt (queue order), createdAt, updatedAt. Check-in fields belong to
 * reputation/fly.js. No contact data is ever written here.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { isExcluded } = require('../reputation/core');

const fail = (reason) => new HttpsError('failed-precondition', reason, { reason });

const toMillis = (value) => {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : NaN;
};

/** Contention is expected (everyone taps at once when a flight is announced). */
const TX_OPTIONS = { maxAttempts: 25 };

const counts = (event) => ({
  going: Number(event.get('goingCount')) || 0,
  waitlist: Number(event.get('waitlistCount')) || 0,
});

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ eventId: string, uid: string, going: boolean, nowMs?: number }} input
 * @returns {Promise<{ status: 'going'|'waitlist'|'cancelled', changed: boolean, promotedUid?: string }>}
 */
const setRsvp = (db, { eventId, uid, going, nowMs }) => db.runTransaction(async (tx) => {
  const now = nowMs ?? Date.now();
  const eventRef = db.doc(`events/${eventId}`);
  const rsvpRef = db.doc(`events/${eventId}/rsvps/${uid}`);
  const [event, rsvp] = await Promise.all([tx.get(eventRef), tx.get(rsvpRef)]);
  if (!event.exists) throw new HttpsError('not-found', 'event-not-found', { reason: 'event-not-found' });
  if (event.get('status') !== 'scheduled') throw fail('event-closed');
  if (now >= toMillis(event.get('endsAt'))) throw fail('event-closed');
  if (uid === event.get('hostUid')) throw fail('own-event');
  if (isExcluded(uid)) throw fail('not-a-pilot');

  const current = rsvp.exists ? rsvp.get('status') : 'cancelled';
  if (rsvp.exists && rsvp.get('checkedIn') === true) throw fail('already-checked-in');

  const n = counts(event);
  const capacity = event.get('capacity');
  const stamp = FieldValue.serverTimestamp();
  const base = { updatedAt: stamp, ...(rsvp.exists ? {} : { createdAt: stamp }) };

  if (going) {
    if (current === 'going' || current === 'waitlist') return { status: current, changed: false };
    const seat = typeof capacity !== 'number' || n.going < capacity;
    tx.set(rsvpRef, {
      ...base,
      status: seat ? 'going' : 'waitlist',
      waitlistedAt: seat ? FieldValue.delete() : stamp,
    }, { merge: true });
    tx.update(eventRef, seat ? { goingCount: n.going + 1 } : { waitlistCount: n.waitlist + 1 });
    return { status: seat ? 'going' : 'waitlist', changed: true };
  }

  if (current === 'cancelled') return { status: 'cancelled', changed: false };

  // A transaction reads before it writes: find who takes the freed seat first.
  const next = current === 'going'
    ? await tx.get(eventRef.collection('rsvps').where('status', '==', 'waitlist').orderBy('waitlistedAt').limit(1))
    : null;

  tx.set(rsvpRef, { ...base, status: 'cancelled', waitlistedAt: FieldValue.delete() }, { merge: true });
  if (current === 'waitlist') {
    tx.update(eventRef, { waitlistCount: Math.max(0, n.waitlist - 1) });
    return { status: 'cancelled', changed: true };
  }
  if (!next || next.empty) {
    tx.update(eventRef, { goingCount: Math.max(0, n.going - 1) });
    return { status: 'cancelled', changed: true };
  }
  // The earliest waitlisted pilot takes the seat; goingCount stays the same.
  const promoted = next.docs[0];
  tx.update(promoted.ref, { status: 'going', waitlistedAt: FieldValue.delete(), promotedAt: stamp, updatedAt: stamp });
  tx.update(eventRef, { waitlistCount: Math.max(0, n.waitlist - 1) });
  return { status: 'cancelled', changed: true, promotedUid: promoted.id };
}, TX_OPTIONS);

module.exports = { setRsvp };
