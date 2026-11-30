import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, Plus, Users } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { listUpcomingEvents } from '../../services/eventsService';
import { formatEventClock, formatEventTime } from '../../utils/tbilisiTime';
import type { FlightEvent, User } from '../../types';
import CreateEventModal from './CreateEventModal';

interface EventsPageProps {
  currentUser: User | null;
  onLoginRequest: () => void;
}

/** FLY: upcoming group flights, plus the last day's, so a late check-in is reachable. */
const EventsPage: React.FC<EventsPageProps> = ({ currentUser, onLoginRequest }) => {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [events, setEvents] = useState<FlightEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setEvents(await listUpcomingEvents());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visible = (events ?? []).filter((e) => e.status === 'scheduled');
  const canHost = Boolean(currentUser) && (currentUser?.trustLevel ?? 0) >= REPUTATION.fly.minTrustToHostEvent && !currentUser?.restricted;

  const startCreate = () => {
    if (!currentUser) { onLoginRequest(); return; }
    if (currentUser.restricted) { showToast(t('fly_restricted'), 'error'); return; }
    if (!canHost) { showToast(t('event_needs_trust'), 'error'); return; }
    setCreating(true);
  };

  return (
    <div className="space-y-6 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('events_title')}</h1>
          <p className="mt-1 text-sm text-ink-3">{t('events_subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={startCreate}
          className="flex h-10 items-center gap-2 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover"
        >
          <Plus size={16} aria-hidden="true" /> {t('event_create_title')}
        </button>
      </header>
      {currentUser && !canHost && !currentUser.restricted && (
        <p className="rounded-[10px] border border-line bg-surface px-3 py-2 text-[13px] text-ink-2">
          {t('event_needs_trust')}{' '}
          <Link to={`/u/${currentUser.id}`} className="font-bold text-accent hover:underline">{t('event_verify_phone_link')}</Link>
        </p>
      )}

      {failed && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {t('events_load_failed')}{' '}
          <button type="button" onClick={() => { void load(); }} className="font-bold underline">{t('action_retry')}</button>
        </div>
      )}

      {events === null && !failed && <div aria-busy="true" className="min-h-[30vh]" />}

      {events !== null && visible.length === 0 && (
        <div className="rounded-2xl border border-dashed border-white/10 py-16 text-center">
          <CalendarDays size={32} className="mx-auto mb-3 text-ink-3" aria-hidden="true" />
          <p className="text-sm font-bold text-ink-2">{t('events_empty')}</p>
          <p className="mt-1 text-xs text-ink-3">{t('events_empty_hint')}</p>
        </div>
      )}

      <ul className="space-y-3">
        {visible.map((event) => (
          <li key={event.id}>
            <Link
              to={`/events/${event.id}`}
              className="block rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-accent/40"
            >
              <p className="text-xs font-bold text-accent">
                {formatEventTime(event.startsAt, language)}–{formatEventClock(event.endsAt, language)} · {t('fly_tbilisi_time')}
              </p>
              <h2 className="mt-1 text-lg font-extrabold text-ink">{event.title}</h2>
              {event.description && <p className="mt-1 line-clamp-2 text-sm text-ink-3">{event.description}</p>}
              <p className="mt-2 flex items-center gap-3 text-xs text-ink-3">
                <span>{t(`event_level_${event.level}`)}</span>
                <span className="flex items-center gap-1">
                  <Users size={12} aria-hidden="true" />
                  {typeof event.capacity === 'number'
                    ? t('event_seats', { going: event.goingCount ?? 0, capacity: event.capacity })
                    : t('event_going_count', { count: event.goingCount ?? 0 })}
                </span>
              </p>
            </Link>
          </li>
        ))}
      </ul>

      {currentUser && (
        <CreateEventModal
          isOpen={creating}
          currentUser={currentUser}
          onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); navigate(`/events/${id}`); }}
        />
      )}
    </div>
  );
};

export default EventsPage;
