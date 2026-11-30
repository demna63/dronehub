import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { ArrowLeft, CheckCircle2, Clock, MapPin } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import {
  cancelEvent,
  checkInToEvent,
  confirmAttendance,
  currentPosition,
  getEvent,
  listRsvps,
  setRsvp,
} from '../../services/eventsService';
import { checkInErrorKey } from '../../utils/checkInErrors';
import { formatClockTime, formatShortDate } from '../../utils/dates';
import type { EventRsvp, FlightEvent, RsvpStatus, User } from '../../types';
import Avatar from '../Avatar';
import NotFound from '../NotFound';

interface EventPageProps {
  currentUser: User | null;
  onLoginRequest: () => void;
}

interface PilotCard { name: string; avatar: string }

const RSVP_OPTIONS: readonly RsvpStatus[] = ['going', 'maybe', 'declined'];

const BUTTON = 'h-10 rounded-[10px] px-4 text-sm font-bold transition-colors disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-accent-fill text-white hover:bg-accent-fill-hover`;
const OUTLINE = `${BUTTON} border border-white/[0.08] text-ink-2 hover:bg-white/5`;

/**
 * One group flight: RSVP, check in at the spot, and — for the organiser —
 * confirm who came. Every check-in goes through a callable; the page never
 * writes `checkedIn` itself (firestore.rules would refuse it).
 */
const EventPage: React.FC<EventPageProps> = ({ currentUser, onLoginRequest }) => {
  const { eventId = '' } = useParams<{ eventId: string }>();
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const [event, setEvent] = useState<FlightEvent | null | undefined>(undefined);
  const [spotName, setSpotName] = useState<string>('');
  const [rsvps, setRsvps] = useState<EventRsvp[]>([]);
  const [pilots, setPilots] = useState<Record<string, PilotCard>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const load = useCallback(async () => {
    const found = await getEvent(eventId).catch(() => null);
    setEvent(found);
    if (!found) return;
    const [spot, list] = await Promise.all([
      getDoc(doc(db, 'spots', found.spotId)).catch(() => null),
      listRsvps(eventId).catch(() => [] as EventRsvp[]),
    ]);
    setSpotName(spot?.exists() ? String(spot.get('name') ?? '') : '');
    setRsvps(list);
  }, [eventId]);

  useEffect(() => { void load(); }, [load]);

  // Names need a signed-in reader (users/{uid} is not public).
  useEffect(() => {
    if (!currentUser || !event) return;
    const uids = [event.hostUid, ...rsvps.map((r) => r.uid)].filter((uid) => !(uid in pilots));
    if (uids.length === 0) return;
    let cancelled = false;
    Promise.all(uids.map(async (uid) => {
      const snap = await getDoc(doc(db, 'users', uid)).catch(() => null);
      return [uid, { name: String(snap?.get('name') ?? ''), avatar: String(snap?.get('avatar') ?? '') }] as const;
    })).then((entries) => {
      if (!cancelled) setPilots((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
    return () => { cancelled = true; };
  }, [currentUser, event, rsvps, pilots]);

  if (event === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (event === null) return <NotFound />;

  const isHost = currentUser?.id === event.hostUid;
  const mine = currentUser ? rsvps.find((r) => r.uid === currentUser.id) : undefined;
  const cancelled = event.status === 'cancelled';
  const going = rsvps.filter((r) => r.status === 'going' || r.checkedIn);

  const changeRsvp = async (status: RsvpStatus) => {
    if (!currentUser) { onLoginRequest(); return; }
    setBusy(`rsvp:${status}`);
    try {
      await setRsvp(event.id, currentUser.id, status, Boolean(mine));
      await load();
    } catch {
      showToast(t('event_rsvp_failed'), 'error');
    } finally {
      setBusy(null);
    }
  };

  const checkIn = async () => {
    if (!currentUser) { onLoginRequest(); return; }
    setBusy('checkin');
    try {
      const position = await currentPosition();
      const result = await checkInToEvent(event.id, position.lat, position.lng);
      showToast(t(result.status === 'counted' ? 'event_checkin_done' : 'event_checkin_already'), 'success');
      await load();
    } catch (error) {
      const key = error instanceof Error && error.message.startsWith('event_') ? error.message : checkInErrorKey(error);
      showToast(t(key), 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (attendeeUid: string) => {
    setBusy(`confirm:${attendeeUid}`);
    try {
      await confirmAttendance(event.id, attendeeUid);
      showToast(t('event_confirm_done'), 'success');
      await load();
    } catch (error) {
      showToast(t(checkInErrorKey(error)), 'error');
    } finally {
      setBusy(null);
    }
  };

  const doCancel = async () => {
    setBusy('cancel');
    try {
      await cancelEvent(event.id);
      setConfirmingCancel(false);
      await load();
    } catch {
      showToast(t('event_cancel_failed'), 'error');
    } finally {
      setBusy(null);
    }
  };

  const nameOf = (uid: string) => pilots[uid]?.name || t('event_pilot_fallback');

  return (
    <article className="space-y-6 pb-16">
      <Link to="/events" className="inline-flex items-center gap-2 text-sm font-bold text-ink-3 hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" /> {t('events_title')}
      </Link>

      <header className="rounded-2xl border border-line bg-surface p-6">
        {cancelled && (
          <p className="mb-2 inline-block rounded-md border border-white/10 px-2 py-0.5 text-xs font-bold text-ink-3">
            {t('event_cancelled_badge')}
          </p>
        )}
        <h1 className="text-2xl font-extrabold text-ink">{event.title}</h1>
        <ul className="mt-3 space-y-1 text-sm text-ink-2">
          <li className="flex items-center gap-2">
            <Clock size={14} aria-hidden="true" />
            {formatShortDate(event.startsAt, language)} · {formatClockTime(event.startsAt, language)}
            {' · '}{t('event_duration_hours', { count: event.durationMin / 60 })}
          </li>
          <li className="flex items-center gap-2">
            <MapPin size={14} aria-hidden="true" />
            <Link to={`/map?spot=${encodeURIComponent(event.spotId)}`} className="underline-offset-2 hover:underline">
              {spotName || t('event_spot_unknown')}
            </Link>
          </li>
          {currentUser && (
            <li className="text-ink-3">{t('event_hosted_by', { name: nameOf(event.hostUid) })}</li>
          )}
        </ul>
        {event.description && <p className="mt-4 whitespace-pre-wrap text-sm text-ink-2">{event.description}</p>}
      </header>

      {!cancelled && (
        <section aria-labelledby="event-actions" className="rounded-2xl border border-line bg-surface p-6">
          <h2 id="event-actions" className="sr-only">{t('event_actions_heading')}</h2>
          {!isHost && (
            <>
              <div role="group" aria-label={t('event_rsvp_label')} className="flex flex-wrap gap-2">
                {RSVP_OPTIONS.map((status) => (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={mine?.status === status}
                    disabled={busy !== null}
                    onClick={() => { void changeRsvp(status); }}
                    className={mine?.status === status ? PRIMARY : OUTLINE}
                  >
                    {t(`event_rsvp_${status}`)}
                  </button>
                ))}
              </div>
              <div className="mt-4 border-t border-white/5 pt-4">
                {mine?.checkedIn ? (
                  <p className="flex items-center gap-2 text-sm font-bold text-emerald-400">
                    <CheckCircle2 size={16} aria-hidden="true" /> {t('event_checked_in')}
                  </p>
                ) : (
                  <>
                    <button type="button" disabled={busy !== null} onClick={() => { void checkIn(); }} className={PRIMARY}>
                      {busy === 'checkin' ? t('state_loading') : t('event_checkin')}
                    </button>
                    <p className="mt-2 text-xs text-ink-3">{t('event_checkin_hint')}</p>
                  </>
                )}
              </div>
            </>
          )}

          {isHost && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-2">{t('event_host_hint')}</p>
              {confirmingCancel ? (
                <span className="flex gap-2">
                  <button type="button" disabled={busy !== null} onClick={() => { void doCancel(); }} className={`${BUTTON} bg-red-600 text-white hover:bg-red-500`}>
                    {t('event_cancel_confirm')}
                  </button>
                  <button type="button" onClick={() => setConfirmingCancel(false)} className={OUTLINE}>{t('action_cancel')}</button>
                </span>
              ) : (
                <button type="button" onClick={() => setConfirmingCancel(true)} className={OUTLINE}>{t('event_cancel')}</button>
              )}
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="event-pilots" className="rounded-2xl border border-line bg-surface p-6">
        <h2 id="event-pilots" className="text-base font-extrabold text-ink">
          {t('event_going_count', { count: going.length })}
        </h2>
        {!currentUser && going.length > 0 && (
          <p className="mt-2 text-xs text-ink-3">{t('event_names_need_sign_in')}</p>
        )}
        {currentUser && going.length > 0 && (
          <ul className="mt-4 space-y-2">
            {going.map((rsvp) => (
              <li key={rsvp.uid} className="flex items-center justify-between gap-3">
                <Link to={`/u/${rsvp.uid}`} className="flex min-w-0 items-center gap-3 hover:underline">
                  <Avatar src={pilots[rsvp.uid]?.avatar} name={nameOf(rsvp.uid)} size={32} />
                  <span className="truncate text-sm text-ink">{nameOf(rsvp.uid)}</span>
                </Link>
                {rsvp.checkedIn ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs font-bold text-emerald-400">
                    <CheckCircle2 size={14} aria-hidden="true" /> {t('event_checked_in')}
                  </span>
                ) : isHost && !cancelled ? (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => { void confirm(rsvp.uid); }}
                    className={`${OUTLINE} h-8 shrink-0 px-3 text-xs`}
                  >
                    {busy === `confirm:${rsvp.uid}` ? t('state_loading') : t('event_confirm_attendance')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
};

export default EventPage;
