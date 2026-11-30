import React, { useEffect, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import Modal from '../Modal';
import SafetyNotice from './SafetyNotice';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { SPOT_TYPES } from '../../constants/spots';
import { apiService } from '../../services/apiService';
import { compressImageFile } from '../../services/storageService';
import { createSpot, updateSpot } from '../../services/spotsService';
import type { FlySpot, FlySpotDraft, User } from '../../types';

const FLY = REPUTATION.fly;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const INPUT = 'w-full rounded-[10px] border border-white/10 bg-bg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-3 focus:border-accent/50 focus:outline-none';
const LABEL = 'mb-1 block text-xs font-bold text-ink-3';
const CHIP = 'rounded-full border px-3 py-1 text-xs font-bold transition-colors';
const chipClass = (on: boolean) => `${CHIP} ${on ? 'border-accent bg-accent/15 text-accent' : 'border-white/10 text-ink-2 hover:bg-white/5'}`;

export interface SpotFormProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  /** Position picked on the map (new spot) — ignored when editing. */
  position: { lat: number; lng: number } | null;
  /** The spot being edited; absent for a new one. */
  spot?: FlySpot | null;
  onSaved: (spotId: string, moderationStatus: FlySpot['moderationStatus']) => void;
}

const emptyDraft = (position: { lat: number; lng: number } | null): FlySpotDraft => ({
  name: '', description: '', warnings: '', lat: position?.lat ?? 0, lng: position?.lng ?? 0,
  type: 'field', disciplines: [], hazards: [], permission: 'unknown', access: 'open',
  visibility: 'public', photos: [], parking: false, power: false,
});

const draftOf = (spot: FlySpot): FlySpotDraft => ({
  name: spot.name, description: spot.description ?? '', warnings: spot.warnings ?? '', lat: spot.lat, lng: spot.lng,
  type: spot.type, disciplines: spot.disciplines ?? [], hazards: spot.hazards ?? [], permission: spot.permission,
  access: spot.access, visibility: spot.visibility, photos: spot.photos ?? [], parking: spot.parking ?? false,
  power: spot.power ?? false,
});

const toggle = (list: readonly string[] | undefined, id: string): string[] =>
  (list ?? []).includes(id) ? (list ?? []).filter((x) => x !== id) : [...(list ?? []), id];

/**
 * Create or edit a FLY spot. Trust 1+ publishes directly; trust 0 is told the
 * pin waits for a moderator. Photos go to the owner-writable `spots/{uid}/`.
 */
const SpotForm: React.FC<SpotFormProps> = ({ isOpen, onClose, currentUser, position, spot, onSaved }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [draft, setDraft] = useState<FlySpotDraft>(() => (spot ? draftOf(spot) : emptyDraft(position)));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const trust = currentUser.trustLevel ?? 0;
  const willBePending = !spot && trust < FLY.minTrustToPublishSpot;

  useEffect(() => {
    if (isOpen) setDraft(spot ? draftOf(spot) : emptyDraft(position));
  }, [isOpen, spot, position]);

  const set = <K extends keyof FlySpotDraft>(key: K, value: FlySpotDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const addPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type) || file.size > MAX_PHOTO_BYTES) {
      showToast(t('spot_photo_invalid'), 'error');
      return;
    }
    if ((draft.photos?.length ?? 0) >= FLY.spotMaxPhotos) return;
    setUploading(true);
    try {
      const uploaded = await apiService.uploadImageWithMeta(await compressImageFile(file), `spots/${currentUser.id}`);
      setDraft((d) => ({ ...d, photos: [...(d.photos ?? []), uploaded.url].slice(0, FLY.spotMaxPhotos) }));
    } catch {
      showToast(t('spot_photo_failed'), 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    setBusy(true);
    try {
      const clean: FlySpotDraft = { ...draft, name: draft.name.trim(), description: draft.description?.trim(), warnings: draft.warnings?.trim() };
      if (spot) {
        await updateSpot(spot.id, clean);
        onSaved(spot.id, spot.moderationStatus);
      } else {
        const id = await createSpot(currentUser.id, trust, clean);
        onSaved(id, willBePending ? 'pending' : 'approved');
        showToast(t(willBePending ? 'spot_saved_pending' : 'spot_saved'), 'success');
      }
      onClose();
    } catch {
      showToast(t(spot ? 'spot_update_failed' : 'spot_add_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const photos = draft.photos ?? [];

  return (
    <Modal isOpen={isOpen} onClose={onClose} busy={busy} title={t(spot ? 'spot_edit_title' : 'spot_add_title')} size="max-w-xl">
      <form onSubmit={(e) => { void submit(e); }} className="space-y-4">
        {willBePending && <p className="rounded-[10px] border border-line bg-bg px-3 py-2 text-[13px] text-ink-2">{t('spot_pending_notice')}</p>}

        <label className="block">
          <span className={LABEL}>{t('spot_field_name')}</span>
          <input className={INPUT} required maxLength={200} value={draft.name} onChange={(e) => set('name', e.target.value)} />
        </label>

        <fieldset>
          <legend className={LABEL}>{t('spot_field_type')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {SPOT_TYPES.map((type) => (
              <button key={type.id} type="button" aria-pressed={draft.type === type.id} className={chipClass(draft.type === type.id)} onClick={() => set('type', type.id)}>
                {t(type.labelKey)}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className={LABEL}>{t('spot_field_disciplines')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {REPUTATION.disciplines.map((id) => {
              const on = (draft.disciplines ?? []).includes(id);
              return (
                <button key={id} type="button" aria-pressed={on} className={chipClass(on)} onClick={() => set('disciplines', toggle(draft.disciplines, id))}>
                  {t(`discipline_${id}`)}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className={LABEL}>{t('spot_field_hazards')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {FLY.spotHazards.map((id) => {
              const on = (draft.hazards ?? []).includes(id);
              return (
                <button key={id} type="button" aria-pressed={on} className={chipClass(on)} onClick={() => set('hazards', toggle(draft.hazards, id))}>
                  {t(`hazard_${id}`)}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className={LABEL}>{t('spot_field_permission')}</span>
            <select className={INPUT} value={draft.permission} onChange={(e) => set('permission', e.target.value)}>
              {FLY.spotPermissions.map((id) => <option key={id} value={id}>{t(`spot_permission_${id}`)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('spot_field_access')}</span>
            <select className={INPUT} value={draft.access} onChange={(e) => set('access', e.target.value as FlySpot['access'])}>
              <option value="open">{t('spot_access_open')}</option>
              <option value="closed">{t('spot_access_closed')}</option>
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('spot_field_visibility')}</span>
            <select className={INPUT} value={draft.visibility} onChange={(e) => set('visibility', e.target.value as FlySpot['visibility'])}>
              {FLY.spotVisibility.map((id) => <option key={id} value={id}>{t(`spot_visibility_${id}`)}</option>)}
            </select>
          </label>
        </div>

        <SafetyNotice spot={{ type: draft.type, permission: draft.permission }} />

        <label className="block">
          <span className={LABEL}>{t('spot_field_description')}</span>
          <textarea className={`${INPUT} min-h-[80px]`} maxLength={2000} value={draft.description} onChange={(e) => set('description', e.target.value)} />
        </label>
        <label className="block">
          <span className={LABEL}>{t('spot_field_warnings')}</span>
          <textarea className={`${INPUT} min-h-[60px]`} maxLength={1000} value={draft.warnings} onChange={(e) => set('warnings', e.target.value)} />
        </label>

        <div className="flex gap-4 text-sm text-ink-2">
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.parking} onChange={(e) => set('parking', e.target.checked)} />{t('spot_parking')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.power} onChange={(e) => set('power', e.target.checked)} />{t('spot_power')}</label>
        </div>

        <div>
          <span className={LABEL}>{t('spot_field_photos', { count: photos.length, max: FLY.spotMaxPhotos })}</span>
          <div className="flex flex-wrap gap-2">
            {photos.map((url) => (
              <div key={url} className="relative h-20 w-20 overflow-hidden rounded-lg border border-line">
                <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />
                <button type="button" aria-label={t('spot_photo_remove')} onClick={() => set('photos', photos.filter((p) => p !== url))}
                  className="absolute right-1 top-1 rounded-full bg-bg/80 p-0.5 text-ink hover:bg-bg">
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
            {photos.length < FLY.spotMaxPhotos && (
              <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-lg border border-dashed border-white/20 text-ink-3 hover:bg-white/5">
                <span className="sr-only">{t('spot_photo_add')}</span>
                <ImagePlus size={20} aria-hidden="true" />
                <input type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" disabled={uploading} onChange={(e) => { void addPhoto(e); }} />
              </label>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-[10px] border border-white/[0.12] px-4 text-sm font-bold text-ink hover:bg-white/5">{t('action_cancel')}</button>
          <button type="submit" disabled={busy || uploading || !draft.name.trim()} className="h-10 rounded-[10px] bg-accent-fill px-5 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60">
            {busy ? t('state_loading') : t(spot ? 'spot_save_changes' : 'spot_submit')}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default SpotForm;
