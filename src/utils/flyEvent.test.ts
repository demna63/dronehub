import { describe, expect, it } from 'vitest';
import { checkInOpen, isFull, isOrganiser, waitlistPosition } from './flyEvent';
import type { EventRsvp, FlightEvent } from '../types';

const H = 3_600_000;
const START = Date.UTC(2026, 11, 6, 6, 0);
const event = (extra: Partial<FlightEvent> = {}): FlightEvent => ({
  id: 'e1', hostUid: 'host', title: 'x', spotId: 's', level: 'all', status: 'scheduled',
  startsAt: new Date(START), endsAt: new Date(START + 3 * H), ...extra,
});

describe('flyEvent', () => {
  it('check-in window matches the server: 2 h either side', () => {
    expect(checkInOpen(event(), START - 2 * H)).toBe(true);
    expect(checkInOpen(event(), START - 2 * H - 1)).toBe(false);
    expect(checkInOpen(event(), START + 5 * H)).toBe(true);
    expect(checkInOpen(event(), START + 5 * H + 1)).toBe(false);
  });

  it('isFull and isOrganiser', () => {
    expect(isFull(event({ capacity: 2, goingCount: 2 }))).toBe(true);
    expect(isFull(event({ goingCount: 50 }))).toBe(false);
    expect(isOrganiser(event({ coHostUids: ['c'] }), 'c')).toBe(true);
    expect(isOrganiser(event(), undefined)).toBe(false);
  });

  it('waitlist position follows waitlistedAt', () => {
    const rsvps: EventRsvp[] = [
      { uid: 'b', status: 'waitlist', waitlistedAt: new Date(2000) },
      { uid: 'a', status: 'waitlist', waitlistedAt: new Date(1000) },
      { uid: 'g', status: 'going' },
    ];
    expect(waitlistPosition(rsvps, 'a')).toBe(1);
    expect(waitlistPosition(rsvps, 'b')).toBe(2);
    expect(waitlistPosition(rsvps, 'g')).toBeNull();
  });
});
