import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Car, ExternalLink, MapPin, Plug } from 'lucide-react';
import NotFound from '../NotFound';
import SafetyNotice from './SafetyNotice';
import SpotForm from './SpotForm';
import SpotNotes from './SpotNotes';
import CreateEventModal from '../events/CreateEventModal';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { spotTypeOf } from '../../constants/spots';
import { usePointWeather, VERDICT_STYLE } from '../../hooks/useFlightWeather';
import { useIsModerator } from '../../hooks/useIsModerator';
import { usePilotNames } from '../../hooks/usePilotNames';
import { deleteSpot, getSpot } from '../../services/spotsService';
import { listSpotEvents } from '../../services/eventsService';
import { formatEventTime } from '../../utils/tbilisiTime';
import { safePhotoUrls } from '../../utils/safeUrl';
import type { FlightEvent, FlySpot, User } from '../../types';

const CHIP = 'rounded-full border border-white/10 px-2.5 py-0.5 text-xs font-bold text-ink-2';
const OUTLINE = 'h-9 rounded-[10px] border border-white/[0.12] px-3 text-sm font-bold text-ink hover:bg-white/5 disabled:opacity-60';

interface SpotPageProps {
  currentUser: User | null;
  onLoginRequest: () => void;
}

/** /spots/:spotId — everything a pilot needs before driving out: hazards, permission, notes, upcoming flights. */
const SpotPage: React.FC<SpotPageProps> = ({ currentUser, onLoginRequest }) => {
  const { spotId = '' } = useParams();
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isModerator = useIsModerator(currentUser?.id);
  const [spot, setSpot] = useState<FlySpot | null | undefined>(undefined);
  const [events, setEvents] = useState<FlightEvent[]>([]);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [planning, setPlanning] = useState(false);
  const weather = usePointWeather(spot?.lat ?? null, spot?.lng ?? null);
  const names = usePilotNames(spot ? [spot.authorId] : [], Boolean(currentUser));

  const load = useCallback(async () => {
    try {
      const found = await getSpot(spotId);
      setSpot(found);
      if (found?.moderationStatus === 'approved') setEvents(await listSpotEvents(spotId).catch(() => []));
    } catch {
      setSpot(null);
    }
  }, [spotId]);
  // Re-read when auth settles: a members-only or pending spot becomes visible.
  useEffect(() => { void load(); }, [load, currentUser?.id]);

  if (spot === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (spot === null) return <NotFound />;

  const mine = currentUser?.id === spot.authorId;
  const approved = spot.moderationStatus === 'approved';
  const canPlan = approved && Boolean(currentUser) && (currentUser?.trustLevel ?? 0) >= REPUTATION.fly.minTrustToHostEvent && !currentUser?.restricted;
  const verdict = VERDICT_STYLE[weather.verdict];

  const remove = async () => {
    setBusy(true);
    try {
      await deleteSpot(spot.id);
      showToast(t('spot_deleted'), 'success');
      navigate('/map');
    } catch {
      showToast(t('spot_delete_failed'), 'error');
      setBusy(false);
    }
  };

  return (
    <article className="mx-auto max-w-3xl space-y-6 pb-16">
      <header className="space-y-2">
        <Link to={`/map?spot=${spot.id}`} className="text-xs font-bold text-accent hover:underline">{t('spot_back_to_map')}</Link>
        <h1 className="text-2xl font-extrabold text-ink">{spot.name}</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={CHIP} style={{ borderColor: spotTypeOf(spot.type)?.color }}>{t(`spot_type_${spot.type}`)}</span>
          {spot.access === 'closed' && <span className={`${CHIP} border-bad/50 text-bad`}>{t('spot_access_closed')}</span>}
          {spot.visibility === 'members' && <span className={CHIP}>{t('spot_visibility_members')}</span>}
          {!approved && <span className={`${CHIP} border-warn/50 text-warn`}>{t(`spot_status_${spot.moderationStatus}`)}</span>}
        </div>
        <p className="text-xs text-ink-3">
          {t('spot_added_by')}{' '}
          <Link to={`/u/${spot.authorId}`} className="font-bold text-ink-2 hover:underline">{names[spot.authorId]?.name || t('spot_note_pilot')}</Link>
        </p>
      </header>

      {safePhotoUrls(spot.photos).length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {safePhotoUrls(spot.photos).map((url) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block aspect-[4/3] overflow-hidden rounded-xl border border-line">
              <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
            </a>
          ))}
        </div>
      )}

      <SafetyNotice spot={spot} />

      <section aria-labelledby="spot-about" className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        <h2 id="spot-about" className="sr-only">{t('spot_about')}</h2>
        {spot.description && <p className="whitespace-pre-wrap text-sm text-ink">{spot.description}</p>}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-bold text-ink-3">{t('spot_field_permission')}</dt>
            <dd className="text-ink">{t(`spot_permission_${spot.permission}`)}</dd>
          </div>
          {(spot.disciplines ?? []).length > 0 && (
            <div>
              <dt className="text-xs font-bold text-ink-3">{t('spot_field_disciplines')}</dt>
              <dd className="text-ink">{(spot.disciplines ?? []).map((id) => t(`discipline_${id}`)).join(', ')}</dd>
            </div>
          )}
          <div className="sm:col-span-2">
            <dt className="text-xs font-bold text-ink-3">{t('spot_field_hazards')}</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {(spot.hazards ?? []).length === 0
                ? <span className="text-ink-3">{t('spot_no_hazards')}</span>
                : (spot.hazards ?? []).map((id) => <span key={id} className={`${CHIP} border-warn/40`}>{t(`hazard_${id}`)}</span>)}
            </dd>
          </div>
        </dl>
        {spot.warnings && <p className="whitespace-pre-wrap rounded-[10px] border border-line bg-bg px-3 py-2 text-[13px] text-ink-2">{spot.warnings}</p>}
        <div className="flex flex-wrap gap-4 text-xs text-ink-2">
          {spot.parking && <span className="flex items-center gap-1"><Car size={14} aria-hidden="true" />{t('spot_parking')}</span>}
          {spot.power && <span className="flex items-center gap-1"><Plug size={14} aria-hidden="true" />{t('spot_power')}</span>}
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${spot.lat},${spot.lng}`} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1 font-bold text-accent hover:underline">
            <MapPin size={14} aria-hidden="true" />{t('spot_directions')}<ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
        <div className="rounded-[10px] border border-line bg-bg px-3 py-2.5">
          <p className={`inline-flex rounded-md px-2 py-0.5 text-xs font-extrabold ${weather.loading ? 'bg-surface-2 text-ink-2' : verdict.className}`}>
            {weather.loading ? t('state_loading') : t(verdict.labelKey)}
          </p>
          {weather.weather && (
            <p className="mt-1.5 text-[13px] text-ink-2">
              {t('spot_weather_line', { temp: weather.weather.temp, wind: weather.weather.wind, gusts: weather.weather.gusts, rain: weather.weather.rain })}
            </p>
          )}
        </div>
      </section>

      <section aria-labelledby="spot-events" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="spot-events" className="text-base font-extrabold text-ink">{t('spot_upcoming_flights')}</h2>
          {canPlan && <button type="button" className={OUTLINE} onClick={() => setPlanning(true)}>{t('spot_plan_flight')}</button>}
        </div>
        {events.length === 0 ? (
          <p className="text-sm text-ink-3">{t('spot_no_upcoming')}</p>
        ) : (
          <ul className="space-y-2">
            {events.map((event) => (
              <li key={event.id}>
                <Link to={`/events/${event.id}`} className="block rounded-xl border border-line bg-surface p-3 hover:bg-white/5">
                  <span className="block text-sm font-bold text-ink">{event.title}</span>
                  <span className="block text-xs text-ink-3">{formatEventTime(event.startsAt, language)} · {t('fly_tbilisi_time')}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SpotNotes spotId={spot.id} canAdd={approved} currentUser={currentUser} isModerator={isModerator} onLoginRequest={onLoginRequest} />

      {(mine || isModerator) && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {mine && <button type="button" className={OUTLINE} onClick={() => setEditing(true)}>{t('spot_edit')}</button>}
          {confirmDelete ? (
            <>
              <button type="button" disabled={busy} onClick={() => { void remove(); }} className="h-9 rounded-[10px] bg-red-600 px-3 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-60">{t('spot_delete_confirm')}</button>
              <button type="button" className={OUTLINE} onClick={() => setConfirmDelete(false)}>{t('action_cancel')}</button>
            </>
          ) : (
            <button type="button" className={OUTLINE} onClick={() => setConfirmDelete(true)}>{t('spot_delete')}</button>
          )}
        </div>
      )}

      {canPlan && currentUser && (
        <CreateEventModal isOpen={planning} currentUser={currentUser} initialSpot={spot}
          onClose={() => setPlanning(false)} onCreated={(id) => { setPlanning(false); navigate(`/events/${id}`); }} />
      )}

      {mine && currentUser && (
        <SpotForm isOpen={editing} onClose={() => setEditing(false)} currentUser={currentUser} position={null} spot={spot} onSaved={() => { void load(); }} />
      )}
    </article>
  );
};

export default SpotPage;
