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
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { EventRsvp, FlightEvent, RsvpStatus } from '../types';

/**
 * FLY: group flights.
 *
 * The client creates and edits its own events (firestore.rules: trust 1+, an
 * approved spot). RSVPs, the waitlist, check-ins and completion go through
 * callables that hold capacity and verify time and distance server-side.
 */

const EVENTS = 'events';
/** Past events stay listed this long, so a check-in after the end is reachable. */
const RECENT_MS = 6 * 3_600_000;

const toEvent = (id: string, data: Record<string, unknown>): FlightEvent => ({ id, ...(data as Omit<FlightEvent, 'id'>) });

const callable = async <Req, Res>(name: string, data: Req): Promise<Res> => {
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<Req, Res>(name);
  return (await call(data)).data;
};

/** Scheduled flights from a few hours ago on, soonest first. */
export const listUpcomingEvents = async (max = 40): Promise<FlightEvent[]> => {
  const since = Timestamp.fromMillis(Date.now() - RECENT_MS);
  const snap = await getDocs(query(
    collection(db, EVENTS), where('status', '==', 'scheduled'), where('endsAt', '>=', since), orderBy('endsAt', 'asc'), limit(max),
  ));
  return snap.docs.map((d) => toEvent(d.id, d.data()));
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
  return snap.docs.map((d) => toEvent(d.id, d.data())).filter((e) => e.status === 'scheduled');
};

export const getEvent = async (eventId: string): Promise<FlightEvent | null> => {
  const snap = await getDoc(doc(db, EVENTS, eventId));
  return snap.exists() ? toEvent(snap.id, snap.data()) : null;
};

export interface NewEvent {
  hostUid: string;
  title: string;
  description: string;
  spotId: string;
  startsAtMs: number;
  endsAtMs: number;
  level: string;
  /** null = no limit. */
  capacity: number | null;
}

export const createEvent = async (input: NewEvent): Promise<string> => {
  const ref = await addDoc(collection(db, EVENTS), {
    hostUid: input.hostUid,
    title: input.title.trim(),
    description: input.description.trim(),
    spotId: input.spotId,
    startsAt: Timestamp.fromMillis(input.startsAtMs),
    endsAt: Timestamp.fromMillis(input.endsAtMs),
    level: input.level,
    ...(input.capacity === null ? {} : { capacity: input.capacity }),
    status: 'scheduled',
    createdAt: serverTimestamp(),
  });
  return ref.id;
};

export const updateEventDetails = (
  eventId: string,
  patch: Partial<Pick<FlightEvent, 'title' | 'description' | 'level' | 'coHostUids'>>,
): Promise<void> => updateDoc(doc(db, EVENTS, eventId), { ...patch, updatedAt: serverTimestamp() });

export const cancelEvent = (eventId: string): Promise<void> =>
  updateDoc(doc(db, EVENTS, eventId), { status: 'cancelled', updatedAt: serverTimestamp() });

/** Signed-in members only (rules). Uid and status — never contact. */
export const listRsvps = async (eventId: string): Promise<EventRsvp[]> => {
  const snap = await getDocs(collection(db, EVENTS, eventId, 'rsvps'));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as EventRsvp);
};

// ---------------------------------------------------------------------------
// Callables
// ---------------------------------------------------------------------------

export interface RsvpResult { status: RsvpStatus; changed: boolean; promotedUid?: string }

export const rsvpToEvent = (eventId: string, going: boolean): Promise<RsvpResult> =>
  callable<{ eventId: string; going: boolean }, RsvpResult>('rsvpToEvent', { eventId, going });

export interface CheckInResult {
  status: 'counted' | 'already-counted';
  checkIns: number;
  trustLevel: number;
}

export const checkInToEvent = (eventId: string, lat: number, lng: number): Promise<CheckInResult> =>
  callable<{ eventId: string; lat: number; lng: number }, CheckInResult>('checkInToEvent', { eventId, lat, lng });

export const confirmAttendance = (eventId: string, attendeeUid: string): Promise<CheckInResult> =>
  callable<{ eventId: string; attendeeUid: string }, CheckInResult>('confirmAttendance', { eventId, attendeeUid });

export const completeEvent = (eventId: string): Promise<{ status: string; hostCounted: boolean }> =>
  callable<{ eventId: string }, { status: string; hostCounted: boolean }>('completeEvent', { eventId });

/**
 * The browser's position, asked for only when the pilot taps "check in".
 * Sent once to the server, compared there, and not stored anywhere.
 */
export const currentPosition = (): Promise<{ lat: number; lng: number }> =>
  new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('event_checkin_err_position'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => reject(new Error('event_checkin_err_position')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
