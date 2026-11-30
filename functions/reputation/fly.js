/**
 * FLY pillar: verified check-ins at group flights, events hosted, trust level 2.
 *
 * A check-in counts in one of two ways (config: checkIn.windowHours/radiusMeters):
 *   - 'host'  — the event's organiser confirms the pilot was there;
 *   - 'geo'   — the pilot checks in within ±windowHours of the start and within
 *               radiusMeters of the event's spot.
 *
 * Honest limit: 'geo' trusts the coordinates the browser reports. They bound
 * casual abuse (you have to claim to be at that spot, at that time) but a
 * determined user can fake GPS. The organiser path does not have that gap.
 *
 * The check-in, its counting and the host's `eventsHosted` all happen in ONE
 * transaction, guarded by `counted` on the RSVP and `hostCounted` on the
 * event — so a retried call, or two taps, count once.
 */
const { HttpsError } = require('firebase-functions/v2/https');
const { CONFIG, FieldValue, trustLevelOf, statsPatch, recordLedger, isExcluded } = require('./core');

const EARTH_RADIUS_M = 6_371_000;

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

const withinWindow = (nowMs, startsAt) =>
  Math.abs(nowMs - toMillis(startsAt)) <= CONFIG.checkIn.windowHours * 3_600_000;

const fail = (reason) => new HttpsError('failed-precondition', reason, { reason });

const isCoordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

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

    if (method === 'host') {
      if (callerUid !== hostUid) throw new HttpsError('permission-denied', 'not-host', { reason: 'not-host' });
      // The organiser can confirm from the start of the window onward — not
      // days ahead of a flight that has not happened.
      if (nowMs < toMillis(event.get('startsAt')) - CONFIG.checkIn.windowHours * 3_600_000) throw fail('too-early');
    } else {
      if (callerUid !== attendeeUid) throw new HttpsError('permission-denied', 'not-attendee', { reason: 'not-attendee' });
      if (!withinWindow(nowMs, event.get('startsAt'))) throw fail('outside-window');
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

    const checkIns = currentCheckIns + 1;
    tx.set(rsvpRef, {
      status: 'going',
      checkedIn: true,
      checkInMethod: method,
      confirmedBy: method === 'host' ? hostUid : attendeeUid,
      checkedInAt: FieldValue.serverTimestamp(),
      counted: true,
      countedAt: FieldValue.serverTimestamp(),
      ...(rsvp.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true });

    // Trust 2: verified check-ins at N different events (one RSVP per event,
    // so every counted check-in is a different event). Never lowers a level,
    // never touches a moderator-set 3.
    const promote = currentTrust < 2 && checkIns >= CONFIG.trust.level2MinCheckIns;
    recordLedger(tx, db, 'checkin', `${eventId}_${attendeeUid}`, { uid: attendeeUid, pillar: 'fly' });
    tx.set(attendee.ref, {
      ...statsPatch('fly', { checkIns: FieldValue.increment(1) }),
      ...(promote ? { trustLevel: 2 } : {}),
    }, { merge: true });

    // An event counts as hosted once someone else's attendance is verified —
    // an event nobody came to earns its host nothing.
    if (event.get('hostCounted') !== true && host.exists && !isExcluded(hostUid)) {
      tx.update(eventRef, { hostCounted: true, hostCountedAt: FieldValue.serverTimestamp() });
      tx.set(host.ref, statsPatch('fly', { eventsHosted: FieldValue.increment(1) }), { merge: true });
      recordLedger(tx, db, 'hosted', eventId, { uid: hostUid, pillar: 'fly' });
    }

    return { status: 'counted', checkIns, trustLevel: promote ? 2 : currentTrust };
  });
};

module.exports = { checkIn, distanceMeters, withinWindow };
