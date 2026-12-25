/**
 * FLY pillar: verified check-ins at group flights, events hosted, trust level 2.
 *
 * A check-in counts in one of two ways (config: checkIn.windowHours/radiusMeters):
 *   - 'host'  — the event's host or a co-host confirms the pilot was there;
 *   - 'geo'   — the pilot checks in within radiusMeters of the event's spot.
 * Either way, only inside [startsAt − windowHours, endsAt + windowHours].
 * The reported position is compared and dropped: coordinates are never stored.
 *
 * Honest limit: 'geo' trusts the coordinates the browser reports. They bound
 * casual abuse (you have to claim to be at that spot, at that time) but a
 * determined user can fake GPS. The host path does not have that gap.
 *
 * An event counts toward its host's `eventsHosted` only once it is `completed`
 * AND at least fly.minCheckInsForHosted pilots other than the host checked in.
 * Whichever happens last — the completion or the qualifying check-in — counts
 * it, guarded by `hostCounted` in the same transaction, so a re-delivered
 * call or a scheduler retry counts once.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const { CONFIG, FieldValue, trustLevelOf, statsPatch, recordLedger, isExcluded } = require('./core');

const EARTH_RADIUS_M = 6_371_000;
const HOUR_MS = 3_600_000;
const TX_OPTIONS = { maxAttempts: 25 };

/** Great-circle distance in metres. */
const distanceMeters = (a, b) => {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
};

const toMillis = (value) => {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : NaN;
};

/** End of the flight. Events written before `endsAt` existed carry `durationMin`. */
const endMillis = (event) => {
  const ends = toMillis(event.get('endsAt'));
  if (Number.isFinite(ends)) return ends;
  return toMillis(event.get('startsAt')) + (Number(event.get('durationMin')) || 0) * 60_000;
};

/** Check-ins are accepted from `windowHours` before the start to `windowHours` after the end. */
const checkInWindow = (event) => {
  const pad = CONFIG.checkIn.windowHours * HOUR_MS;
  return { opensAt: toMillis(event.get('startsAt')) - pad, closesAt: endMillis(event) + pad };
};

const fail = (reason) => new HttpsError('failed-precondition', reason, { reason });

const isCoordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

const coHostsOf = (event) => (Array.isArray(event.get('coHostUids')) ? event.get('coHostUids') : []);

/**
 * Inside a transaction: if the event is completed with enough verified
 * check-ins and not yet counted, count it for the host. Caller has already
 * read `host` (the host's profile).
 */
const maybeCountHosted = (tx, db, eventRef, eventId, hostUid, host, { status, checkInCount, hostCounted }) => {
  if (hostCounted || status !== 'completed') return false;
  if (checkInCount < CONFIG.fly.minCheckInsForHosted) return false;
  if (!host.exists || isExcluded(hostUid)) return false;
  tx.update(eventRef, { hostCounted: true, hostCountedAt: FieldValue.serverTimestamp() });
  tx.set(host.ref, statsPatch('fly', { eventsHosted: FieldValue.increment(1) }), { merge: true });
  recordLedger(tx, db, 'hosted', eventId, { uid: hostUid, pillar: 'fly' });
  return true;
};

/**
 * Record and count one check-in.
 *
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ eventId: string, attendeeUid: string, method: 'geo'|'host',
 *           callerUid: string, position?: {lat:number,lng:number}, nowMs?: number }} input
 * @returns {Promise<{ status: 'counted'|'already-counted', checkIns: number, trustLevel: number }>}
 */
const checkIn = (db, input) => {
  const { eventId, attendeeUid, method, callerUid, position } = input;
  const nowMs = input.nowMs ?? Date.now();

  return db.runTransaction(async (tx) => {
    const eventRef = db.doc(`events/${eventId}`);
    const rsvpRef = db.doc(`events/${eventId}/rsvps/${attendeeUid}`);
    const event = await tx.get(eventRef);
    if (!event.exists) throw new HttpsError('not-found', 'event-not-found', { reason: 'event-not-found' });
    const hostUid = event.get('hostUid');

    if (event.get('status') === 'cancelled') throw fail('event-cancelled');
    if (attendeeUid === hostUid) throw fail('own-event');
    if (isExcluded(attendeeUid)) throw fail('not-a-pilot');

    const { opensAt, closesAt } = checkInWindow(event);
    if (method === 'host') {
      const organisers = [hostUid, ...coHostsOf(event)];
      if (!organisers.includes(callerUid)) throw new HttpsError('permission-denied', 'not-host', { reason: 'not-host' });
      // A co-host cannot vouch for themselves: someone else has to.
      if (callerUid === attendeeUid) throw new HttpsError('permission-denied', 'not-host', { reason: 'not-host' });
      if (nowMs < opensAt) throw fail('too-early');
      if (nowMs > closesAt) throw fail('too-late');
    } else {
      if (callerUid !== attendeeUid) throw new HttpsError('permission-denied', 'not-attendee', { reason: 'not-attendee' });
      if (nowMs < opensAt || nowMs > closesAt) throw fail('outside-window');
      if (!position || !isCoordinate(position.lat, 90) || !isCoordinate(position.lng, 180)) {
        throw new HttpsError('invalid-argument', 'bad-position', { reason: 'bad-position' });
      }
    }

    const [spot, rsvp, attendee, host] = await Promise.all([
      tx.get(db.doc(`spots/${event.get('spotId')}`)),
      tx.get(rsvpRef),
      tx.get(db.doc(`users/${attendeeUid}`)),
      tx.get(db.doc(`users/${hostUid}`)),
    ]);
    if (!attendee.exists) throw fail('no-profile');

    if (method === 'geo') {
      if (!spot.exists || !isCoordinate(spot.get('lat'), 90) || !isCoordinate(spot.get('lng'), 180)) {
        throw fail('spot-missing');
      }
      const meters = distanceMeters(position, { lat: spot.get('lat'), lng: spot.get('lng') });
      if (meters > CONFIG.checkIn.radiusMeters) throw fail('too-far');
    }

    const fly = (attendee.get('stats') || {}).fly || {};
    const currentCheckIns = Number(fly.checkIns) || 0;
    const currentTrust = trustLevelOf(attendee.data());

    if (rsvp.exists && rsvp.get('counted') === true) {
      return { status: 'already-counted', checkIns: currentCheckIns, trustLevel: currentTrust };
    }

    // Showing up means going: a walk-in, a waitlisted or a cancelled pilot who
    // came anyway takes a seat, and the counters follow.
    const previous = rsvp.exists ? rsvp.get('status') : null;
    const going = Number(event.get('goingCount')) || 0;
    const waitlist = Number(event.get('waitlistCount')) || 0;
    const checkInCount = (Number(event.get('checkInCount')) || 0) + 1;
    tx.update(eventRef, {
      checkInCount,
      ...(previous === 'going' ? {} : { goingCount: going + 1 }),
      ...(previous === 'waitlist' ? { waitlistCount: Math.max(0, waitlist - 1) } : {}),
    });

    const checkIns = currentCheckIns + 1;
    tx.set(rsvpRef, {
      status: 'going',
      waitlistedAt: FieldValue.delete(),
      checkedIn: true,
      checkInMethod: method,
      confirmedBy: method === 'host' ? callerUid : attendeeUid,
      checkedInAt: FieldValue.serverTimestamp(),
      counted: true,
      countedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      ...(rsvp.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true });

    // Trust 2: verified check-ins at N different events (one RSVP per event,
    // so every counted check-in is a different event). Never lowers a level,
    // never touches a moderator-set 3.
    //
    // An organiser can confirm anyone, anywhere, without an RSVP. That is right
    // for counting a walk-in, but it let one host vouch a batch of throwaway,
    // phone-less accounts up to trust 2 with two short events — skipping the
    // phone check that trust 1 requires. So a host confirmation promotes only
    // an account that has already verified its phone (trust 1); a trust-0
    // pilot still gets the check-in counted and is promoted by a later geo
    // check-in.
    const promote = currentTrust < 2
      && checkIns >= CONFIG.trust.level2MinCheckIns
      && (method === 'geo' || currentTrust >= 1);
    recordLedger(tx, db, 'checkin', `${eventId}_${attendeeUid}`, { uid: attendeeUid, pillar: 'fly' });
    tx.set(attendee.ref, {
      ...statsPatch('fly', { checkIns: FieldValue.increment(1) }),
      ...(promote ? { trustLevel: 2 } : {}),
    }, { merge: true });

    // A check-in that arrives after the host already closed the flight can
    // be the one that makes it count.
    maybeCountHosted(tx, db, eventRef, eventId, hostUid, host, {
      status: event.get('status'),
      checkInCount,
      hostCounted: event.get('hostCounted') === true,
    });

    return { status: 'counted', checkIns, trustLevel: promote ? 2 : currentTrust };
  }, TX_OPTIONS);
};

/**
 * Close a flight: status → completed, and count it for the host if enough
 * pilots checked in. The host may close it once it has started; the scheduler
 * closes the rest after the check-in window. Idempotent.
 *
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ eventId: string, callerUid: string | null, nowMs?: number }} input callerUid null = scheduler
 * @returns {Promise<{ status: 'completed'|'already-completed', hostCounted: boolean }>}
 */
const completeEvent = (db, { eventId, callerUid, nowMs }) => db.runTransaction(async (tx) => {
  const now = nowMs ?? Date.now();
  const eventRef = db.doc(`events/${eventId}`);
  const event = await tx.get(eventRef);
  if (!event.exists) throw new HttpsError('not-found', 'event-not-found', { reason: 'event-not-found' });
  const hostUid = event.get('hostUid');
  if (callerUid !== null && callerUid !== hostUid) {
    throw new HttpsError('permission-denied', 'not-host', { reason: 'not-host' });
  }
  const status = event.get('status');
  if (status === 'cancelled') throw fail('event-cancelled');
  if (status === 'completed') return { status: 'already-completed', hostCounted: event.get('hostCounted') === true };
  if (now < toMillis(event.get('startsAt'))) throw fail('not-started');
  if (callerUid === null && now <= checkInWindow(event).closesAt) throw fail('window-open');

  const host = await tx.get(db.doc(`users/${hostUid}`));
  tx.update(eventRef, { status: 'completed', completedAt: FieldValue.serverTimestamp() });
  const counted = maybeCountHosted(tx, db, eventRef, eventId, hostUid, host, {
    status: 'completed',
    checkInCount: Number(event.get('checkInCount')) || 0,
    hostCounted: event.get('hostCounted') === true,
  });
  return { status: 'completed', hostCounted: counted || event.get('hostCounted') === true };
}, TX_OPTIONS);

/**
 * Scheduler: complete every scheduled flight whose check-in window has closed.
 * Each event is its own transaction; one failure does not stop the rest.
 *
 * @returns {Promise<{ completed: number, failed: number }>}
 */
const completeFinishedEvents = async (db, nowMs = Date.now()) => {
  const { Timestamp } = require('firebase-admin/firestore');
  const cutoff = Timestamp.fromMillis(nowMs - CONFIG.checkIn.windowHours * HOUR_MS);
  const due = await db.collection('events')
    .where('status', '==', 'scheduled')
    .where('endsAt', '<', cutoff)
    .limit(500)
    .get();
  const results = await Promise.allSettled(
    due.docs.map((doc) => completeEvent(db, { eventId: doc.id, callerUid: null, nowMs })),
  );
  const failed = results.filter((r) => r.status === 'rejected');
  failed.forEach((r) => console.error('completeFinishedEvents', r.reason));
  return { completed: results.length - failed.length, failed: failed.length };
};

module.exports = { checkIn, completeEvent, completeFinishedEvents, distanceMeters, checkInWindow };
