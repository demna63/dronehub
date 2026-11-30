import type { FunctionsError } from 'firebase/functions';

/** Translation key for a failed check-in; the server sends a machine reason. */
export const checkInErrorKey = (error: unknown): string => {
  const reason = (error as FunctionsError & { details?: { reason?: string } })?.details?.reason;
  switch (reason) {
    case 'outside-window': return 'event_checkin_err_window';
    case 'too-far': return 'event_checkin_err_far';
    case 'too-early': return 'event_checkin_err_early';
    case 'own-event': return 'event_checkin_err_own';
    case 'event-cancelled': return 'event_checkin_err_cancelled';
    case 'bad-position': return 'event_checkin_err_position';
    default: return 'event_checkin_err_generic';
  }
};
