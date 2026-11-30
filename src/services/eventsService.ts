import {
  Timestamp,
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getCallable } from '../lib/firebase/functions';
import type { EventRsvp, FlightEvent, RsvpStatus } from '../types';

/**
 * FLY: group flights.
 *
 * The client creates events and sets its own RSVP status — the only fields
 * firestore.rules lets it write. Check-ins go through callables, which verify
 * the time window and distance server-side and count the check-in in the
 * same transaction.
 */

const EVENTS = 'events';
/** Past events stay listed this long, so a check-in after the start is reachable. */
const RECENT_MS = 24 * 3_600_000;

export const listUpcomingEvents = async (max = 40): Promise<FlightEvent[]> => {
  const since = Timestamp.fromMillis(Date.now() - RECENT_MS);
  const snap = await getDocs(query(collection(db, EVENTS), where('startsAt', '>=', since), orderBy('startsAt', 'asc'), limit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FlightEvent);
};

/** Spots that have a scheduled flight from now on (the map's "upcoming flight" filter). */
export const listUpcomingEventSpotIds = async (): Promise<Set<string>> => {
  const snap = await getDocs(query(
    collection(db, EVENTS), where('status', '==', 'scheduled'), where('startsAt', '>=', Timestamp.now()),
    orderBy('startsAt', 'asc'), limit(200),
  ));
  return new Set(snap.docs.map((d) => String(d.get('spotId'))));
};

/** Scheduled flights at one spot, soonest first. */
export const listSpotEvents = async (spotId: string): Promise<FlightEvent[]> => {
  const snap = await getDocs(query(
    collection(db, EVENTS), where('spotId', '==', spotId), where('startsAt', '>=', Timestamp.now()),
    orderBy('startsAt', 'asc'), limit(20),
  ));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FlightEvent).filter((e) => e.status === 'scheduled');
};

export const getEvent = async (eventId: string): Promise<FlightEvent | null> => {
  const snap = await getDoc(doc(db, EVENTS, eventId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as FlightEvent) : null;
};

export interface NewEvent {
  hostUid: string;
  title: string;
  description: string;
  spotId: string;
  startsAt: Date;
  durationMin: number;
}

export const createEvent = async (input: NewEvent): Promise<string> => {
  const ref = await addDoc(collection(db, EVENTS), {
    hostUid: input.hostUid,
    title: input.title.trim(),
    description: input.description.trim(),
    spotId: input.spotId,
    startsAt: Timestamp.fromDate(input.startsAt),
    durationMin: input.durationMin,
    status: 'scheduled',
    createdAt: serverTimestamp(),
  });
  return ref.id;
};

export const cancelEvent = (eventId: string): Promise<void> =>
  updateDoc(doc(db, EVENTS, eventId), { status: 'cancelled', updatedAt: serverTimestamp() });

export const listRsvps = async (eventId: string): Promise<EventRsvp[]> => {
  const snap = await getDocs(collection(db, EVENTS, eventId, 'rsvps'));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as EventRsvp);
};

/** Create or change the caller's own RSVP. */
export const setRsvp = async (eventId: string, uid: string, status: RsvpStatus, exists: boolean): Promise<void> => {
  const ref = doc(db, EVENTS, eventId, 'rsvps', uid);
  if (exists) {
    await updateDoc(ref, { status, updatedAt: serverTimestamp() });
  } else {
    await setDoc(ref, { status, createdAt: serverTimestamp() });
  }
};

// ---------------------------------------------------------------------------
// Check-in callables
// ---------------------------------------------------------------------------

export interface CheckInResult {
  status: 'counted' | 'already-counted';
  checkIns: number;
  trustLevel: number;
}

export const checkInToEvent = async (eventId: string, lat: number, lng: number): Promise<CheckInResult> => {
  const call = await getCallable<{ eventId: string; lat: number; lng: number }, CheckInResult>('checkInToEvent');
  return (await call({ eventId, lat, lng })).data;
};

export const confirmAttendance = async (eventId: string, attendeeUid: string): Promise<CheckInResult> => {
  const call = await getCallable<{ eventId: string; attendeeUid: string }, CheckInResult>('confirmAttendance');
  return (await call({ eventId, attendeeUid })).data;
};

/** The browser's position, or a translation key explaining why there is none. */
export const currentPosition = (): Promise<{ lat: number; lng: number }> =>
  new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('event_checkin_err_position'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => reject(new Error('event_checkin_err_position')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
