import type { FunctionsError } from 'firebase/functions';

/** Translation key for a failed FLY callable; the server sends a machine reason. */
export const checkInErrorKey = (error: unknown): string => {
  const reason = (error as FunctionsError & { details?: { reason?: string } })?.details?.reason;
  switch (reason) {
    case 'outside-window': return 'event_checkin_err_window';
    case 'too-far': return 'event_checkin_err_far';
    case 'too-early': return 'event_checkin_err_early';
    case 'own-event': return 'event_checkin_err_own';
    case 'event-cancelled': return 'event_checkin_err_cancelled';
    case 'bad-position': return 'event_checkin_err_position';
    case 'too-late': return 'event_checkin_err_window';
    case 'not-host': return 'event_err_not_host';
    case 'event-closed': return 'event_err_closed';
    case 'already-checked-in': return 'event_err_checked_in';
    case 'not-started': return 'event_err_not_started';
    case 'not-a-pilot': return 'event_checkin_err_generic';
    default: return 'event_checkin_err_generic';
  }
};
