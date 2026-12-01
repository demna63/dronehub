import { REPUTATION } from '../config/reputation';
import { toDate, type TimestampLike } from './dates';
import type { Language } from './translations';

/** Every flight time is shown — and entered — in Georgia's time, wherever the viewer is. */
export const FLY_TIME_ZONE = REPUTATION.fly.timeZone;

const locale = (lang: Language) => (lang === 'en' ? 'en-GB' : 'ka-GE');

/** "Sun 7 Dec, 10:00" in Asia/Tbilisi. Empty for an unreadable value. */
export const formatEventTime = (value: TimestampLike, lang: Language): string => {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat(locale(lang), {
    timeZone: FLY_TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(d);
};

/** "10:00" in Asia/Tbilisi. */
export const formatEventClock = (value: TimestampLike, lang: Language): string => {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat(locale(lang), { timeZone: FLY_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
};

/** Offset of Asia/Tbilisi at `utcMs`, in minutes east of UTC (Georgia has no DST today, but do not assume it). */
const offsetMinutes = (utcMs: number): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: FLY_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - utcMs) / 60_000);
};

/**
 * A `<input type="date">` + `<input type="time">` pair read as Tbilisi wall-clock
 * time → epoch ms. Null for malformed input.
 */
export const tbilisiWallTimeToMillis = (date: string, time: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m || !h) return null;
  const naive = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(h[1]), Number(h[2]));
  if (!Number.isFinite(naive)) return null;
  const guess = naive - offsetMinutes(naive) * 60_000;
  return naive - offsetMinutes(guess) * 60_000;
};

/** Epoch ms → the `{date, time}` strings a Tbilisi wall clock shows. */
export const millisToTbilisiWallTime = (ms: number): { date: string; time: string } => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: FLY_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
};
