import { REPUTATION } from '../config/reputation';
import { toDate } from './dates';
import type { EventRsvp, FlightEvent } from '../types';

const HOUR = 3_600_000;
const ms = (value: FlightEvent['startsAt']): number => toDate(value)?.getTime() ?? NaN;

/** Same window the server enforces: [startsAt − windowHours, endsAt + windowHours]. */
export const checkInOpen = (event: FlightEvent, nowMs = Date.now()): boolean => {
  const pad = REPUTATION.checkIn.windowHours * HOUR;
  return nowMs >= ms(event.startsAt) - pad && nowMs <= ms(event.endsAt) + pad;
};

export const hasStarted = (event: FlightEvent, nowMs = Date.now()): boolean => nowMs >= ms(event.startsAt);

export const isFull = (event: FlightEvent): boolean =>
  typeof event.capacity === 'number' && (event.goingCount ?? 0) >= event.capacity;

export const isOrganiser = (event: FlightEvent, uid: string | undefined): boolean =>
  Boolean(uid) && (event.hostUid === uid || (event.coHostUids ?? []).includes(uid as string));

/** Waitlist in queue order (earliest first). */
export const waitlistOf = (rsvps: readonly EventRsvp[]): EventRsvp[] =>
  rsvps
    .filter((r) => r.status === 'waitlist')
    .sort((a, b) => (toDate(a.waitlistedAt ?? null)?.getTime() ?? 0) - (toDate(b.waitlistedAt ?? null)?.getTime() ?? 0));

/** 1-based position in the waitlist, or null. */
export const waitlistPosition = (rsvps: readonly EventRsvp[], uid: string): number | null => {
  const i = waitlistOf(rsvps).findIndex((r) => r.uid === uid);
  return i === -1 ? null : i + 1;
};
