import { describe, expect, it } from 'vitest';
import { buildIcs, escapeIcsText } from './ics';

const base = {
  uid: 'e1@dronehub.ge', title: 'Sunday flight', startMs: Date.UTC(2026, 11, 6, 6, 0), endMs: Date.UTC(2026, 11, 6, 9, 0),
  stampMs: Date.UTC(2026, 11, 1, 0, 0),
};

describe('buildIcs', () => {
  it('writes a valid single VEVENT in UTC with CRLF line ends', () => {
    const ics = buildIcs({ ...base, location: 'Lisi', geo: { lat: 41.73, lng: 44.73 }, url: 'https://dronehub.ge/events/e1' });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20261206T060000Z\r\n');
    expect(ics).toContain('DTEND:20261206T090000Z\r\n');
    expect(ics).toContain('GEO:41.730000;44.730000\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it('escapes text and folds long Georgian lines under 75 octets', () => {
    const ics = buildIcs({ ...base, title: 'ფრენა; ლისი, კვირა', description: 'ხაზი 1\nხაზი 2 '.repeat(10) });
    expect(ics).toContain('SUMMARY:ფრენა\\; ლისი\\, კვირა');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('escapeIcsText', () => {
    expect(escapeIcsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
  });
});
