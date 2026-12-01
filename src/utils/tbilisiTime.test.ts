import { describe, expect, it } from 'vitest';
import { formatEventClock, millisToTbilisiWallTime, tbilisiWallTimeToMillis } from './tbilisiTime';

describe('Tbilisi wall time', () => {
  it('10:00 in Tbilisi is 06:00 UTC (UTC+4)', () => {
    expect(tbilisiWallTimeToMillis('2026-12-06', '10:00')).toBe(Date.UTC(2026, 11, 6, 6, 0));
  });

  it('round-trips, across midnight UTC', () => {
    const ms = tbilisiWallTimeToMillis('2026-12-07', '02:30')!;
    expect(ms).toBe(Date.UTC(2026, 11, 6, 22, 30));
    expect(millisToTbilisiWallTime(ms)).toEqual({ date: '2026-12-07', time: '02:30' });
  });

  it('formats in Tbilisi regardless of the viewer', () => {
    expect(formatEventClock(new Date(Date.UTC(2026, 11, 6, 6, 0)), 'en')).toBe('10:00');
  });

  it('rejects malformed input', () => {
    expect(tbilisiWallTimeToMillis('6/12/2026', '10:00')).toBeNull();
    expect(tbilisiWallTimeToMillis('2026-12-06', '10')).toBeNull();
  });
});
