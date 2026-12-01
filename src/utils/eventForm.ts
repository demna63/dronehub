import { REPUTATION } from '../config/reputation';
import { tbilisiWallTimeToMillis } from './tbilisiTime';

const FLY = REPUTATION.fly;
const HOUR = 3_600_000;

export type EventFormError = 'bad-time' | 'start-in-past' | 'too-long' | 'bad-capacity' | null;

export interface EventTimes { startsAtMs: number; endsAtMs: number }

/**
 * Date + start + end, all Tbilisi wall-clock. An end at or before the start
 * means the next day (a night session). Mirrors the rules: start in the
 * future, end after start, at most fly.eventMaxDurationHours.
 */
export const eventTimesFromForm = (
  date: string, start: string, end: string, nowMs = Date.now(),
): { times: EventTimes | null; error: EventFormError } => {
  const startsAtMs = tbilisiWallTimeToMillis(date, start);
  let endsAtMs = tbilisiWallTimeToMillis(date, end);
  if (startsAtMs === null || endsAtMs === null) return { times: null, error: 'bad-time' };
  if (endsAtMs <= startsAtMs) endsAtMs += 24 * HOUR;
  if (startsAtMs <= nowMs) return { times: null, error: 'start-in-past' };
  if (endsAtMs - startsAtMs > FLY.eventMaxDurationHours * HOUR) return { times: null, error: 'too-long' };
  return { times: { startsAtMs, endsAtMs }, error: null };
};

/** '' = no limit; otherwise an integer within fly.eventCapacity. */
export const parseCapacity = (value: string): { capacity: number | null; ok: boolean } => {
  if (value.trim() === '') return { capacity: null, ok: true };
  const n = Number(value);
  const ok = Number.isInteger(n) && n >= FLY.eventCapacity.min && n <= FLY.eventCapacity.max;
  return { capacity: ok ? n : null, ok };
};
