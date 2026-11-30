import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../Modal';
import SafetyNotice from '../fly/SafetyNotice';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { createEvent } from '../../services/eventsService';
import { listApprovedSpots } from '../../services/spotsService';
import { eventTimesFromForm, parseCapacity } from '../../utils/eventForm';
import { millisToTbilisiWallTime } from '../../utils/tbilisiTime';
import type { FlySpot, User } from '../../types';

interface CreateEventModalProps {
  isOpen: boolean;
  currentUser: User;
  onClose: () => void;
  onCreated: (eventId: string) => void;
  /** Opened from a spot page: that spot, fixed. Otherwise pick an approved spot. */
  initialSpot?: FlySpot | null;
}

const FLY = REPUTATION.fly;
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

const FIELD = 'w-full rounded-[10px] border border-white/[0.08] bg-bg px-3 py-2.5 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none';
const LABEL = 'mb-1.5 block text-xs font-bold text-ink-3';

const ERROR_KEY: Record<string, string> = {
  'bad-time': 'event_err_bad_time',
  'start-in-past': 'event_start_in_past',
  'too-long': 'event_err_too_long',
};

/**
 * Schedule a group flight on an approved spot, in Tbilisi time. Time, place and
 * capacity cannot change afterwards (firestore.rules), so the form says so.
 */
const CreateEventModal: React.FC<CreateEventModalProps> = ({ isOpen, currentUser, onClose, onCreated, initialSpot = null }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [spots, setSpots] = useState<FlySpot[]>(initialSpot ? [initialSpot] : []);
  const [spotsFailed, setSpotsFailed] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [spotId, setSpotId] = useState(initialSpot?.id ?? '');
  const [date, setDate] = useState(() => millisToTbilisiWallTime(Date.now() + 24 * 3_600_000).date);
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('13:00');
  const [level, setLevel] = useState<string>('all');
  const [capacity, setCapacity] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen || initialSpot) return;
    let cancelled = false;
    setSpotsFailed(false);
    listApprovedSpots()
      .then((list) => { if (!cancelled) setSpots(list); })
      .catch(() => { if (!cancelled) setSpotsFailed(true); });
    return () => { cancelled = true; };
  }, [isOpen, initialSpot]);

  const { times, error } = useMemo(() => eventTimesFromForm(date, start, end), [date, start, end]);
  const cap = parseCapacity(capacity);
  const spot = spots.find((s) => s.id === spotId) ?? null;
  const canSubmit = title.trim().length > 0 && spot !== null && times !== null && cap.ok && !busy;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !times || !spot) return;
    setBusy(true);
    try {
      const id = await createEvent({
        hostUid: currentUser.id, title, description, spotId: spot.id,
        startsAtMs: times.startsAtMs, endsAtMs: times.endsAtMs, level, capacity: cap.capacity,
      });
      showToast(t('event_created'), 'success');
      onCreated(id);
    } catch {
      showToast(t('event_create_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('event_create_title')} busy={busy} size="max-w-lg">
      <form onSubmit={(e) => { void submit(e); }} className="space-y-4">
        <div>
          <label htmlFor="event-title" className={LABEL}>{t('field_title')}</label>
          <input id="event-title" className={FIELD} required maxLength={TITLE_MAX} value={title}
            placeholder={t('event_title_placeholder')} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div>
          <label htmlFor="event-spot" className={LABEL}>{t('event_field_spot')}</label>
          <select id="event-spot" className={FIELD} value={spotId} disabled={Boolean(initialSpot)} onChange={(e) => setSpotId(e.target.value)}>
            <option value="">{t('event_spot_choose')}</option>
            {spots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {spotsFailed && <p role="alert" className="mt-1 text-xs text-red-400">{t('event_spots_failed')}</p>}
          {!initialSpot && <p className="mt-1 text-xs text-ink-3">{t('event_spot_hint')}</p>}
        </div>

        <fieldset>
          <legend className={LABEL}>{t('event_field_when')} · {t('fly_tbilisi_time')}</legend>
          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="sr-only">{t('event_field_date')}</span>
              <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="block">
              <span className="sr-only">{t('event_field_start')}</span>
              <input type="time" className={FIELD} value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="block">
              <span className="sr-only">{t('event_field_end')}</span>
              <input type="time" className={FIELD} value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          {error && <p role="alert" className="mt-1 text-xs text-red-400">{t(ERROR_KEY[error] ?? 'event_err_bad_time', { hours: FLY.eventMaxDurationHours })}</p>}
        </fieldset>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={LABEL}>{t('event_field_level')}</span>
            <select className={FIELD} value={level} onChange={(e) => setLevel(e.target.value)}>
              {FLY.eventLevels.map((id) => <option key={id} value={id}>{t(`event_level_${id}`)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('event_field_capacity')}</span>
            <input type="number" inputMode="numeric" min={FLY.eventCapacity.min} max={FLY.eventCapacity.max} className={FIELD}
              placeholder={t('event_capacity_none')} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          </label>
        </div>
        {!cap.ok && <p role="alert" className="text-xs text-red-400">{t('event_err_capacity', { min: FLY.eventCapacity.min, max: FLY.eventCapacity.max })}</p>}

        <div>
          <label htmlFor="event-description" className={LABEL}>{t('event_field_description')}</label>
          <textarea id="event-description" className={`${FIELD} min-h-[90px]`} maxLength={DESCRIPTION_MAX} value={description}
            onChange={(e) => setDescription(e.target.value)} />
        </div>

        <SafetyNotice spot={spot} />
        <p className="text-xs text-ink-3">{t('event_fixed_notice')}</p>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-[10px] border border-white/[0.12] px-4 text-sm font-bold text-ink hover:bg-white/5">{t('action_cancel')}</button>
          <button type="submit" disabled={!canSubmit} className="h-10 rounded-[10px] bg-accent-fill px-5 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60">
            {busy ? t('state_loading') : t('event_create_submit')}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default CreateEventModal;
