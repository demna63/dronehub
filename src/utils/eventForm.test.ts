import { describe, expect, it } from 'vitest';
import { eventTimesFromForm, parseCapacity } from './eventForm';

const NOW = Date.UTC(2026, 11, 1, 8, 0); // 12:00 Tbilisi

describe('eventTimesFromForm', () => {
  it('reads Tbilisi wall time', () => {
    expect(eventTimesFromForm('2026-12-06', '10:00', '13:00', NOW).times).toEqual({
      startsAtMs: Date.UTC(2026, 11, 6, 6, 0), endsAtMs: Date.UTC(2026, 11, 6, 9, 0),
    });
  });

  it('an end before the start is the next day', () => {
    const { times } = eventTimesFromForm('2026-12-06', '21:00', '01:00', NOW);
    expect(times!.endsAtMs - times!.startsAtMs).toBe(4 * 3_600_000);
  });

  it.each([
    ['2026-12-01', '11:00', '12:00', 'start-in-past'],
    ['2026-12-06', '06:00', '19:00', 'too-long'],
    ['2026-12-06', '', '12:00', 'bad-time'],
  ])('%s %s–%s → %s', (d, s, e, error) => {
    expect(eventTimesFromForm(d, s, e, NOW).error).toBe(error);
  });
});

describe('parseCapacity', () => {
  it.each([
    ['', null, true], ['8', 8, true], ['2', 2, true], ['100', 100, true],
    ['1', null, false], ['101', null, false], ['3.5', null, false], ['x', null, false],
  ])('%s', (v, capacity, ok) => expect(parseCapacity(v as string)).toEqual({ capacity, ok }));
});
