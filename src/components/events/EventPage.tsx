import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarPlus, CheckCircle2, Clock, Gauge, MapPin, Users } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { usePilotNames } from '../../hooks/usePilotNames';
import {
  cancelEvent,
  checkInToEvent,
  completeEvent,
  confirmAttendance,
  currentPosition,
  getEvent,
  listRsvps,
  rsvpToEvent,
  updateEventDetails,
} from '../../services/eventsService';
import { getSpot } from '../../services/spotsService';
import { checkInErrorKey } from '../../utils/checkInErrors';
import { toDate } from '../../utils/dates';
import { checkInOpen, hasStarted, isFull, isOrganiser, waitlistOf, waitlistPosition } from '../../utils/flyEvent';
import { buildIcs, downloadIcs } from '../../utils/ics';
import { formatEventClock, formatEventTime } from '../../utils/tbilisiTime';
import type { EventRsvp, FlightEvent, FlySpot, User } from '../../types';
import Avatar from '../Avatar';
import NotFound from '../NotFound';
import SafetyNotice from '../fly/SafetyNotice';

interface EventPageProps {
  currentUser: User | null;
  onLoginRequest: () => void;
}

const BUTTON = 'h-10 rounded-[10px] px-4 text-sm font-bold transition-colors disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-accent-fill text-white hover:bg-accent-fill-hover`;
const OUTLINE = `${BUTTON} border border-white/[0.08] text-ink-2 hover:bg-white/5`;
const SMALL = `${OUTLINE} h-8 shrink-0 px-3 text-xs`;
const DANGER = `${BUTTON} bg-red-600 text-white hover:bg-red-500`;

/**
 * One group flight: RSVP with capacity and waitlist, check in at the spot, and
 * — for the host and co-hosts — confirm who came and close the flight. Every
 * RSVP, check-in and completion goes through a callable; the page writes only
 * the host's own text, co-hosts and cancellation.
 */
const EventPage: React.FC<EventPageProps> = ({ currentUser, onLoginRequest }) => {
  const { eventId = '' } = useParams<{ eventId: string }>();
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const [event, setEvent] = useState<FlightEvent | null | undefined>(undefined);
  const [spot, setSpot] = useState<FlySpot | null>(null);
  const [rsvps, setRsvps] = useState<EventRsvp[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'cancel' | 'complete' | null>(null);
  const signedIn = Boolean(currentUser);

  const load = useCallback(async () => {
    const found = await getEvent(eventId).catch(() => null);
    setEvent(found);
    if (!found) return;
    const [s, list] = await Promise.all([
      getSpot(found.spotId).catch(() => null),
      signedIn ? listRsvps(eventId).catch(() => [] as EventRsvp[]) : Promise.resolve([] as EventRsvp[]),
    ]);
    setSpot(s);
    setRsvps(list);
  }, [eventId, signedIn]);

  useEffect(() => { void load(); }, [load]);

  const names = usePilotNames(
    event ? [event.hostUid, ...(event.coHostUids ?? []), ...rsvps.map((r) => r.uid)] : [],
    signedIn,
  );

  if (event === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (event === null) return <NotFound />;

  const me = currentUser?.id;
  const isHost = me === event.hostUid;
  const organiser = isOrganiser(event, me);
  const mine = me ? rsvps.find((r) => r.uid === me) : undefined;
  const scheduled = event.status === 'scheduled';
  const windowOpen = checkInOpen(event);
  const going = rsvps.filter((r) => r.status === 'going');
  const waitlist = waitlistOf(rsvps);
  const coHosts = event.coHostUids ?? [];
  const nameOf = (uid: string) => names[uid]?.name || t('event_pilot_fallback');

  const run = async (key: string, action: () => Promise<unknown>, okKey?: string) => {
    setBusy(key);
    try {
      await action();
      if (okKey) showToast(t(okKey), 'success');
      await load();
    } catch (error) {
      const k = error instanceof Error && error.message.startsWith('event_') ? error.message : checkInErrorKey(error);
      showToast(t(k), 'error');
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  };

  const rsvp = (goingNow: boolean) => {
    if (!currentUser) { onLoginRequest(); return; }
    void run('rsvp', async () => {
      const result = await rsvpToEvent(event.id, goingNow);
      if (result.status === 'waitlist') showToast(t('event_rsvp_waitlisted'), 'success');
    });
  };

  const checkIn = () => {
    if (!currentUser) { onLoginRequest(); return; }
    // Location is asked for here, on the tap, and nowhere else.
    void run('checkin', async () => {
      const position = await currentPosition();
      const result = await checkInToEvent(event.id, position.lat, position.lng);
      showToast(t(result.status === 'counted' ? 'event_checkin_done' : 'event_checkin_already'), 'success');
    });
  };

  const setCoHost = (uid: string, on: boolean) => {
    const next = on ? [...coHosts, uid] : coHosts.filter((u) => u !== uid);
    void run(`cohost:${uid}`, () => updateEventDetails(event.id, { coHostUids: next }));
  };

  const exportIcs = () => {
    const start = toDate(event.startsAt)?.getTime();
    const end = toDate(event.endsAt)?.getTime();
    if (start === undefined || end === undefined) return;
    const url = `https://dronehub.ge/events/${event.id}`;
    downloadIcs(`dronehub-${event.id}.ics`, buildIcs({
      uid: `${event.id}@dronehub.ge`, title: event.title, description: [event.description, url].filter(Boolean).join('\n\n'),
      startMs: start, endMs: end, location: spot?.name, geo: spot ? { lat: spot.lat, lng: spot.lng } : undefined, url,
    }));
  };

  const myWaitPos = me ? waitlistPosition(rsvps, me) : null;
  const full = isFull(event);

  return (
    <article className="space-y-6 pb-16">
      <Link to="/events" className="inline-flex items-center gap-2 text-sm font-bold text-ink-3 hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" /> {t('events_title')}
      </Link>

      <header className="rounded-2xl border border-line bg-surface p-6">
        {!scheduled && (
          <p className="mb-2 inline-block rounded-md border border-white/10 px-2 py-0.5 text-xs font-bold text-ink-3">
            {t(event.status === 'cancelled' ? 'event_cancelled_badge' : 'event_completed_badge')}
          </p>
        )}
        <h1 className="text-2xl font-extrabold text-ink">{event.title}</h1>
        <ul className="mt-3 space-y-1 text-sm text-ink-2">
          <li className="flex items-center gap-2">
            <Clock size={14} aria-hidden="true" />
            {formatEventTime(event.startsAt, language)}–{formatEventClock(event.endsAt, language)} · {t('fly_tbilisi_time')}
          </li>
          <li className="flex items-center gap-2">
            <MapPin size={14} aria-hidden="true" />
            <Link to={`/spots/${encodeURIComponent(event.spotId)}`} className="underline-offset-2 hover:underline">{spot?.name || t('event_spot_unknown')}</Link>
          </li>
          <li className="flex items-center gap-2"><Gauge size={14} aria-hidden="true" />{t(`event_level_${event.level}`)}</li>
          <li className="flex items-center gap-2">
            <Users size={14} aria-hidden="true" />
            {typeof event.capacity === 'number'
              ? t('event_seats', { going: event.goingCount ?? 0, capacity: event.capacity })
              : t('event_going_count', { count: event.goingCount ?? 0 })}
            {(event.waitlistCount ?? 0) > 0 && ` · ${t('event_waitlist_count', { count: event.waitlistCount ?? 0 })}`}
          </li>
          {signedIn && (
            <li className="text-ink-3">
              {t('event_hosted_by', { name: nameOf(event.hostUid) })}
              {coHosts.length > 0 && ` · ${t('event_cohosts', { names: coHosts.map(nameOf).join(', ') })}`}
            </li>
          )}
        </ul>
        {event.description && <p className="mt-4 whitespace-pre-wrap text-sm text-ink-2">{event.description}</p>}
        <button type="button" onClick={exportIcs} className={`${OUTLINE} mt-4 inline-flex items-center gap-2`}>
          <CalendarPlus size={16} aria-hidden="true" /> {t('event_add_to_calendar')}
        </button>
      </header>

      <SafetyNotice spot={spot} />

      {scheduled && (
        <section aria-labelledby="event-actions" className="space-y-4 rounded-2xl border border-line bg-surface p-6">
          <h2 id="event-actions" className="sr-only">{t('event_actions_heading')}</h2>

          {!isHost && (
            <div className="flex flex-wrap items-center gap-3">
              {mine?.status === 'going' ? (
                <>
                  <p className="text-sm font-bold text-ok">{t('event_you_are_going')}</p>
                  {!mine.checkedIn && <button type="button" disabled={busy !== null} onClick={() => rsvp(false)} className={OUTLINE}>{t('event_rsvp_cancel')}</button>}
                </>
              ) : mine?.status === 'waitlist' ? (
                <>
                  <p className="text-sm font-bold text-ink">{t('event_on_waitlist', { position: myWaitPos ?? '—' })}</p>
                  <button type="button" disabled={busy !== null} onClick={() => rsvp(false)} className={OUTLINE}>{t('event_waitlist_leave')}</button>
                </>
              ) : (
                <button type="button" disabled={busy !== null} onClick={() => rsvp(true)} className={PRIMARY}>
                  {busy === 'rsvp' ? t('state_loading') : t(full ? 'event_join_waitlist' : 'event_rsvp_going')}
                </button>
              )}
            </div>
          )}

          {!isHost && windowOpen && (
            <div className="border-t border-white/5 pt-4">
              {mine?.checkedIn ? (
                <p className="flex items-center gap-2 text-sm font-bold text-ok"><CheckCircle2 size={16} aria-hidden="true" /> {t('event_checked_in')}</p>
              ) : (
                <>
                  <button type="button" disabled={busy !== null} onClick={checkIn} className={PRIMARY}>
                    {busy === 'checkin' ? t('state_loading') : t('event_checkin')}
                  </button>
                  <p className="mt-2 text-xs text-ink-3">{t('event_checkin_hint')}</p>
                </>
              )}
            </div>
          )}

          {isHost && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="w-full text-sm text-ink-2">{t('event_host_hint')}</p>
              {confirming === 'complete' ? (
                <>
                  <button type="button" disabled={busy !== null} onClick={() => { void run('complete', () => completeEvent(event.id), 'event_completed'); }} className={PRIMARY}>{t('event_complete_confirm')}</button>
                  <button type="button" onClick={() => setConfirming(null)} className={OUTLINE}>{t('action_cancel')}</button>
                </>
              ) : confirming === 'cancel' ? (
                <>
                  <button type="button" disabled={busy !== null} onClick={() => { void run('cancel', () => cancelEvent(event.id)); }} className={DANGER}>{t('event_cancel_confirm')}</button>
                  <button type="button" onClick={() => setConfirming(null)} className={OUTLINE}>{t('action_cancel')}</button>
                </>
              ) : (
                <>
                  {hasStarted(event) && <button type="button" onClick={() => setConfirming('complete')} className={OUTLINE}>{t('event_complete')}</button>}
                  <button type="button" onClick={() => setConfirming('cancel')} className={OUTLINE}>{t('event_cancel')}</button>
                </>
              )}
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="event-pilots" className="rounded-2xl border border-line bg-surface p-6">
        <h2 id="event-pilots" className="text-base font-extrabold text-ink">{t('event_going_count', { count: event.goingCount ?? going.length })}</h2>
        {!signedIn && <p className="mt-2 text-xs text-ink-3">{t('event_names_need_sign_in')}</p>}
        {signedIn && going.length === 0 && <p className="mt-2 text-sm text-ink-3">{t('event_nobody_yet')}</p>}
        {signedIn && going.length > 0 && (
          <ul className="mt-4 space-y-2">
            {going.map((r) => (
              <li key={r.uid} className="flex flex-wrap items-center justify-between gap-2">
                <Link to={`/u/${r.uid}`} className="flex min-w-0 items-center gap-3 hover:underline">
                  <Avatar src={names[r.uid]?.avatar} name={nameOf(r.uid)} size={32} />
                  <span className="truncate text-sm text-ink">{nameOf(r.uid)}</span>
                  {coHosts.includes(r.uid) && <span className="text-xs font-bold text-accent">{t('event_cohost_badge')}</span>}
                </Link>
                <span className="flex items-center gap-2">
                  {r.checkedIn ? (
                    <span className="flex items-center gap-1 text-xs font-bold text-ok"><CheckCircle2 size={14} aria-hidden="true" /> {t('event_checked_in')}</span>
                  ) : organiser && r.uid !== me && windowOpen && event.status !== 'cancelled' ? (
                    <button type="button" disabled={busy !== null} onClick={() => { void run(`confirm:${r.uid}`, () => confirmAttendance(event.id, r.uid), 'event_confirm_done'); }} className={SMALL}>
                      {busy === `confirm:${r.uid}` ? t('state_loading') : t('event_confirm_attendance')}
                    </button>
                  ) : null}
                  {isHost && scheduled && (coHosts.includes(r.uid) ? (
                    <button type="button" disabled={busy !== null} onClick={() => setCoHost(r.uid, false)} className={SMALL}>{t('event_cohost_remove')}</button>
                  ) : coHosts.length < REPUTATION.fly.eventMaxCoHosts ? (
                    <button type="button" disabled={busy !== null} onClick={() => setCoHost(r.uid, true)} className={SMALL}>{t('event_cohost_add')}</button>
                  ) : null)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {signedIn && waitlist.length > 0 && (
          <>
            <h3 className="mt-6 text-sm font-extrabold text-ink">{t('event_waitlist_count', { count: waitlist.length })}</h3>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink-2">
              {waitlist.map((r) => <li key={r.uid}><Link to={`/u/${r.uid}`} className="hover:underline">{nameOf(r.uid)}</Link></li>)}
            </ol>
          </>
        )}
      </section>
    </article>
  );
};

export default EventPage;
