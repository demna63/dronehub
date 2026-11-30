import React, { useEffect, useState } from 'react';
import Modal from '../Modal';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { apiService } from '../../services/apiService';
import { createEvent } from '../../services/eventsService';
import type { Spot, User } from '../../types';

interface CreateEventModalProps {
  isOpen: boolean;
  currentUser: User;
  onClose: () => void;
  onCreated: (eventId: string) => void;
}

const DURATIONS = [60, 120, 180, 240] as const;
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

const FIELD =
  'w-full rounded-[10px] border border-white/[0.08] bg-bg px-3 py-2.5 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none';
const LABEL = 'mb-1.5 block text-xs font-bold text-ink-3';

/** `YYYY-MM-DDTHH:mm` in local time, for <input type="datetime-local">. */
const toLocalInput = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/**
 * Schedule a group flight at an existing map spot. Time and place cannot be
 * changed afterwards (firestore.rules), so the form says so up front.
 */
const CreateEventModal: React.FC<CreateEventModalProps> = ({ isOpen, currentUser, onClose, onCreated }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [spots, setSpots] = useState<Spot[]>([]);
  const [spotsFailed, setSpotsFailed] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [spotId, setSpotId] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [durationMin, setDurationMin] = useState<number>(120);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setSpotsFailed(false);
    apiService.getSpots()
      .then((list) => { if (!cancelled) setSpots([...list].sort((a, b) => a.name.localeCompare(b.name))); })
      .catch(() => { if (!cancelled) setSpotsFailed(true); });
    return () => { cancelled = true; };
  }, [isOpen]);

  const start = startsAt ? new Date(startsAt) : null;
  const startInFuture = Boolean(start && start.getTime() > Date.now());
  const canSubmit = title.trim().length > 0 && spotId !== '' && startInFuture && !busy;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !start) return;
    setBusy(true);
    try {
      const id = await createEvent({
        hostUid: currentUser.id,
        title,
        description,
        spotId,
        startsAt: start,
        durationMin,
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
          <input
            id="event-title"
            className={FIELD}
            value={title}
            maxLength={TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('event_title_placeholder')}
            required
          />
        </div>

        <div>
          <label htmlFor="event-spot" className={LABEL}>{t('event_field_spot')}</label>
          <select id="event-spot" className={FIELD} value={spotId} onChange={(e) => setSpotId(e.target.value)} required>
            <option value="">{t('event_spot_choose')}</option>
            {spots.map((spot) => <option key={spot.id} value={spot.id}>{spot.name}</option>)}
          </select>
          {spotsFailed && <p role="alert" className="mt-1 text-xs text-red-400">{t('event_spots_failed')}</p>}
          <p className="mt-1 text-xs text-ink-3">{t('event_spot_hint')}</p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="event-start" className={LABEL}>{t('event_field_start')}</label>
            <input
              id="event-start"
              type="datetime-local"
              className={FIELD}
              value={startsAt}
              min={toLocalInput(new Date())}
              onChange={(e) => setStartsAt(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="event-duration" className={LABEL}>{t('event_field_duration')}</label>
            <select
              id="event-duration"
              className={FIELD}
              value={durationMin}
              onChange={(e) => setDurationMin(Number(e.target.value))}
            >
              {DURATIONS.map((m) => <option key={m} value={m}>{t('event_duration_hours', { count: m / 60 })}</option>)}
            </select>
          </div>
        </div>
        {startsAt !== '' && !startInFuture && (
          <p role="alert" className="text-xs text-red-400">{t('event_start_in_past')}</p>
        )}

        <div>
          <label htmlFor="event-description" className={LABEL}>{t('event_field_description')}</label>
          <textarea
            id="event-description"
            className={`${FIELD} min-h-[96px] resize-y`}
            value={description}
            maxLength={DESCRIPTION_MAX}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <p className="text-xs text-ink-3">{t('event_fixed_notice')}</p>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-10 rounded-[10px] border border-white/[0.08] px-4 text-sm font-bold text-ink-2 hover:bg-white/5 disabled:opacity-50"
          >
            {t('action_cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="h-10 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-50"
          >
            {busy ? t('state_loading') : t('event_create_submit')}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default CreateEventModal;
