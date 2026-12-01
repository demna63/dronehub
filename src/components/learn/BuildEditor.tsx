import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react';
import NotFound from '../NotFound';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { FIRMWARES, FRAME_TYPES } from '../../contracts/buildSpec';
import { PART_CATEGORIES } from '../../contracts/partsTaxonomy';
import {
  MAX_PARTS, MAX_PHOTOS, MAX_TUNES, PHOTO_MAX_BYTES, createBuild, getBuild, updateBuild, uploadBuildPhoto, uploadBuildTune,
  type BuildDraft,
} from '../../services/buildsService';
import { compressImageFile } from '../../services/storageService';
import { EMPTY_SPEC_FORM, partsFromRows, specFromForm, specToForm, type PartRow, type SpecForm } from '../../utils/buildForm';
import { checkTune } from '../../utils/tune';
import type { BuildTune, LearnBuild, User } from '../../types';

const INPUT = 'w-full rounded-[10px] border border-white/10 bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent/50 focus:outline-none';
const LABEL = 'mb-1 block text-xs font-bold text-ink-3';
const SECTION = 'space-y-3 rounded-2xl border border-line bg-surface p-5';
const OUTLINE = 'inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-white/[0.12] px-3 text-sm font-bold text-ink hover:bg-white/5 disabled:opacity-60';
const PRIMARY = 'inline-flex h-10 items-center rounded-[10px] bg-accent-fill px-5 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60';

const emptyRow = (): PartRow => ({ category: 'frame', brand: '', model: '', note: '' });

/**
 * /builds/new and /builds/:buildId/edit. Saving a draft creates the document
 * first, so photos and tunes (which live in its Storage folder) can follow.
 */
const BuildEditor: React.FC<{ currentUser: User | null; onLoginRequest: () => void }> = ({ currentUser, onLoginRequest }) => {
  const { buildId: routeId } = useParams();
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [buildId, setBuildId] = useState<string | null>(routeId ?? null);
  const [loaded, setLoaded] = useState<LearnBuild | null | undefined>(routeId ? undefined : null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [lang, setLang] = useState<'ka' | 'en'>(language === 'en' ? 'en' : 'ka');
  const [discipline, setDiscipline] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'unlisted'>('public');
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [spec, setSpec] = useState<SpecForm>(EMPTY_SPEC_FORM);
  const [rows, setRows] = useState<PartRow[]>([emptyRow(), emptyRow(), emptyRow()]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [tunes, setTunes] = useState<BuildTune[]>([]);
  const [tuneKind, setTuneKind] = useState<BuildTune['kind']>('pid-cli');
  const [tuneText, setTuneText] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!routeId) return;
    let cancelled = false;
    void getBuild(routeId).then((b) => {
      if (cancelled) return;
      setLoaded(b);
      if (!b) return;
      setTitle(b.title); setDescription(b.description ?? ''); setLang(b.lang); setDiscipline(b.discipline ?? '');
      setVisibility(b.visibility); setStatus(b.status); setSpec(specToForm(b.spec)); setPhotos(b.photos ?? []); setTunes(b.tunes ?? []);
      setRows((b.parts ?? []).length > 0 ? (b.parts ?? []).map((p) => ({ category: p.category, brand: p.brand, model: p.model, note: p.note ?? '' })) : [emptyRow()]);
    });
    return () => { cancelled = true; };
  }, [routeId]);

  if (!currentUser) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="text-sm text-ink-2">{t('build_sign_in')}</p>
        <button type="button" onClick={onLoginRequest} className={`${PRIMARY} mt-4`}>{t('action_sign_in')}</button>
      </div>
    );
  }
  if (loaded === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (routeId && (loaded === null || loaded.ownerUid !== currentUser.id)) return <NotFound />;
  if (currentUser.restricted) return <p className="py-16 text-center text-sm text-ink-2">{t('learn_restricted')}</p>;

  const setSpecField = (key: keyof SpecForm, value: string) => setSpec((f) => ({ ...f, [key]: value }));

  const collect = (nextStatus: 'draft' | 'published'): BuildDraft | null => {
    const s = specFromForm(spec);
    const p = partsFromRows(rows);
    const errs = [...s.errors.map((e) => `spec:${e}`), ...p.badRows.map((i) => `part:${i}`)];
    if (title.trim().length === 0) errs.push('title');
    setErrors(errs);
    if (errs.length > 0) return null;
    return {
      title: title.trim(), description: description.trim(), lang, ...(discipline ? { discipline } : {}),
      photos, parts: p.parts, tunes, visibility, status: nextStatus, ...(s.spec ? { spec: s.spec } : {}),
    };
  };

  const save = async (nextStatus: 'draft' | 'published') => {
    const draft = collect(nextStatus);
    if (!draft) { showToast(t('build_fix_errors'), 'error'); return; }
    setBusy(true);
    try {
      if (buildId) {
        await updateBuild(buildId, draft);
      } else {
        const id = await createBuild(currentUser.id, draft);
        setBuildId(id);
        navigate(`/builds/${id}/edit`, { replace: true });
      }
      setStatus(nextStatus);
      showToast(t(nextStatus === 'published' ? 'build_published' : 'build_draft_saved'), 'success');
      if (nextStatus === 'published' && buildId) navigate(`/builds/${buildId}`);
    } catch {
      showToast(t('build_save_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  /** Photos and tunes are saved straight onto the existing document. */
  const persist = async (patch: Partial<BuildDraft>) => { if (buildId) await updateBuild(buildId, patch); };

  const addPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !buildId) return;
    if (!file.type.startsWith('image/')) { showToast(t('build_photo_invalid'), 'error'); return; }
    setBusy(true);
    try {
      const compressed = await compressImageFile(file);
      const blob = compressed.file ?? file;
      if (blob.size > PHOTO_MAX_BYTES) { showToast(t('build_photo_invalid'), 'error'); return; }
      const url = await uploadBuildPhoto(currentUser.id, buildId, blob, file.name);
      const next = [...photos, url].slice(0, MAX_PHOTOS);
      setPhotos(next);
      await persist({ photos: next });
    } catch {
      showToast(t('build_photo_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const removePhoto = async (url: string) => {
    const next = photos.filter((p) => p !== url);
    setPhotos(next);
    try { await persist({ photos: next }); } catch { showToast(t('build_save_failed'), 'error'); }
  };

  const addTune = async () => {
    if (!buildId) return;
    const check = checkTune(tuneText);
    if (!check.ok) { showToast(t(`tune_err_${check.error}`), 'error'); return; }
    setBusy(true);
    try {
      const entry = await uploadBuildTune(currentUser.id, buildId, tuneKind, tuneText, check.firmwareVersion);
      const next = [...tunes, entry].slice(-MAX_TUNES);
      setTunes(next);
      await persist({ tunes: next });
      setTuneText('');
      showToast(t('tune_added'), 'success');
    } catch {
      showToast(t('tune_add_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadTuneFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 200 * 1024) { showToast(t('tune_err_too-large'), 'error'); return; }
    setTuneText(await file.text());
  };

  const removeTune = async (path: string) => {
    const next = tunes.filter((x) => x.storagePath !== path);
    setTunes(next);
    try { await persist({ tunes: next }); } catch { showToast(t('build_save_failed'), 'error'); }
  };

  const specErr = (path: string) => errors.includes(`spec:${path}`);
  const field = (key: keyof SpecForm, label: string, path: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className={LABEL}>{label}</span>
      <input className={`${INPUT} ${specErr(path) ? 'border-bad' : ''}`} aria-invalid={specErr(path)} value={spec[key]}
        onChange={(e) => setSpecField(key, e.target.value)} {...props} />
    </label>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-extrabold text-ink">{t(routeId ? 'build_edit' : 'build_new')}</h1>
        {buildId && <Link to={`/builds/${buildId}`} className="text-sm font-bold text-accent hover:underline">{t('build_view')}</Link>}
      </header>

      <section className={SECTION} aria-labelledby="be-basics">
        <h2 id="be-basics" className="text-base font-extrabold text-ink">{t('build_basics')}</h2>
        <label className="block">
          <span className={LABEL}>{t('field_title')}</span>
          <input className={`${INPUT} ${errors.includes('title') ? 'border-bad' : ''}`} required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className={LABEL}>{t('build_lang')}</span>
            <select className={INPUT} value={lang} onChange={(e) => setLang(e.target.value as 'ka' | 'en')}>
              <option value="ka">{t('build_lang_ka')}</option>
              <option value="en">{t('build_lang_en')}</option>
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('spot_field_disciplines')}</span>
            <select className={INPUT} value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
              <option value="">—</option>
              {REPUTATION.disciplines.map((id) => <option key={id} value={id}>{t(`discipline_${id}`)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('build_visibility')}</span>
            <select className={INPUT} value={visibility} onChange={(e) => setVisibility(e.target.value as 'public' | 'unlisted')}>
              <option value="public">{t('build_visibility_public')}</option>
              <option value="unlisted">{t('build_visibility_unlisted')}</option>
            </select>
          </label>
        </div>
        <label className="block">
          <span className={LABEL}>{t('field_description')}</span>
          <textarea className={`${INPUT} min-h-[90px]`} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </section>

      <section className={SECTION} aria-labelledby="be-spec">
        <h2 id="be-spec" className="text-base font-extrabold text-ink">{t('build_spec_title')}</h2>
        <p className="text-xs text-ink-3">{t('build_spec_hint')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className={LABEL}>{t('spec_firmware')}</span>
            <select className={INPUT} value={spec.firmware} onChange={(e) => setSpecField('firmware', e.target.value)}>
              {FIRMWARES.map((f) => <option key={f} value={f}>{f === 'inav' ? 'INAV' : 'Betaflight'}</option>)}
            </select>
          </label>
          {field('firmwareVersion', t('spec_firmware_version'), 'firmwareVersion', { placeholder: '4.5.1' })}
          <label className="block">
            <span className={LABEL}>{t('spec_frame_type')}</span>
            <select className={INPUT} value={spec.frameType} onChange={(e) => setSpecField('frameType', e.target.value)}>
              {FRAME_TYPES.map((f) => <option key={f} value={f}>{t(`frame_type_${f}`)}</option>)}
            </select>
          </label>
          {field('sizeInch', t('spec_size_inch'), 'frame.sizeInch', { inputMode: 'decimal', placeholder: '5' })}
          {field('weightG', t('spec_weight_g'), 'frame.weightG', { inputMode: 'numeric', placeholder: '650' })}
          {field('stator', t('spec_stator'), 'motor.stator', { placeholder: '2207' })}
          {field('kv', t('spec_kv'), 'motor.kv', { inputMode: 'numeric', placeholder: '1950' })}
          {field('propDiameter', t('spec_prop_diameter'), 'prop.diameterInch', { inputMode: 'decimal', placeholder: '5.1' })}
          {field('propPitch', t('spec_prop_pitch'), 'prop.pitch', { inputMode: 'decimal', placeholder: '3.6' })}
          {field('blades', t('spec_prop_blades'), 'prop.blades', { inputMode: 'numeric' })}
          {field('cells', t('spec_cells'), 'battery.cells', { inputMode: 'numeric', placeholder: '6' })}
          {field('mah', t('spec_mah'), 'battery.mah', { inputMode: 'numeric', placeholder: '1300' })}
          {field('mcu', t('spec_mcu'), 'fc.mcu', { placeholder: 'STM32F722' })}
          {field('gyro', t('spec_gyro'), 'fc.gyro', { placeholder: 'ICM42688P' })}
          {field('escProtocol', t('spec_esc_protocol'), 'esc.protocol', { placeholder: 'DSHOT600' })}
          {field('pwmKhz', t('spec_pwm_khz'), 'esc.pwmKhz', { inputMode: 'numeric', placeholder: '48' })}
          {field('vtxModel', t('spec_vtx_model'), 'vtx.model')}
          {field('vtxRegion', t('spec_vtx_region'), 'vtx.region', { placeholder: 'EU' })}
        </div>
      </section>

      <section className={SECTION} aria-labelledby="be-parts">
        <h2 id="be-parts" className="text-base font-extrabold text-ink">{t('build_parts_title')}</h2>
        <p className="text-xs text-ink-3">{t('build_parts_hint')}</p>
        <ul className="space-y-2">
          {rows.map((row, i) => (
            <li key={i} className={`grid gap-2 sm:grid-cols-[9rem_1fr_1fr_1fr_auto] ${errors.includes(`part:${i}`) ? 'rounded-lg ring-1 ring-bad' : ''}`}>
              <select aria-label={t('part_category')} className={INPUT} value={row.category} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))}>
                {PART_CATEGORIES.map((c) => <option key={c} value={c}>{t(`part_category_${c}`)}</option>)}
              </select>
              <input aria-label={t('part_brand')} placeholder={t('part_brand')} maxLength={80} className={INPUT} value={row.brand} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, brand: e.target.value } : x)))} />
              <input aria-label={t('part_model')} placeholder={t('part_model')} maxLength={80} className={INPUT} value={row.model} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, model: e.target.value } : x)))} />
              <input aria-label={t('part_note')} placeholder={t('part_note')} maxLength={200} className={INPUT} value={row.note} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
              <button type="button" aria-label={t('part_remove')} onClick={() => setRows((r) => r.filter((_, j) => j !== i))} className="flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-3 hover:bg-white/5">
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {rows.length < MAX_PARTS && (
          <button type="button" className={OUTLINE} onClick={() => setRows((r) => [...r, emptyRow()])}><Plus size={14} aria-hidden="true" /> {t('part_add')}</button>
        )}
      </section>

      <section className={SECTION} aria-labelledby="be-photos">
        <h2 id="be-photos" className="text-base font-extrabold text-ink">{t('build_photos_title', { count: photos.length, max: MAX_PHOTOS })}</h2>
        {!buildId ? <p className="text-xs text-ink-3">{t('build_save_first')}</p> : (
          <div className="flex flex-wrap gap-2">
            {photos.map((url) => (
              <div key={url} className="relative h-24 w-24 overflow-hidden rounded-lg border border-line">
                <img src={url} alt="" className="h-full w-full object-cover" />
                <button type="button" aria-label={t('spot_photo_remove')} onClick={() => { void removePhoto(url); }} className="absolute right-1 top-1 rounded-full bg-bg/80 p-0.5 text-ink hover:bg-bg">
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <label className="flex h-24 w-24 cursor-pointer items-center justify-center rounded-lg border border-dashed border-white/20 text-ink-3 hover:bg-white/5">
                <span className="sr-only">{t('spot_photo_add')}</span>
                <ImagePlus size={20} aria-hidden="true" />
                <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(e) => { void addPhoto(e); }} />
              </label>
            )}
          </div>
        )}
      </section>

      <section className={SECTION} aria-labelledby="be-tunes">
        <h2 id="be-tunes" className="text-base font-extrabold text-ink">{t('build_tunes_title')}</h2>
        {!buildId ? <p className="text-xs text-ink-3">{t('build_save_first')}</p> : (
          <>
            <p className="text-xs text-ink-3">{t('build_tunes_hint')}</p>
            <ul className="space-y-1">
              {tunes.map((x) => (
                <li key={x.storagePath} className="flex items-center justify-between gap-2 text-sm text-ink">
                  <span>{t(`tune_kind_${x.kind}`)}{x.firmwareVersion ? ` · ${x.firmwareVersion}` : ''}</span>
                  <button type="button" className="text-xs font-bold text-ink-3 hover:text-ink" onClick={() => { void removeTune(x.storagePath); }}>{t('tune_remove')}</button>
                </li>
              ))}
            </ul>
            {tunes.length < MAX_TUNES && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select aria-label={t('tune_kind')} className={`${INPUT} w-auto`} value={tuneKind} onChange={(e) => setTuneKind(e.target.value as BuildTune['kind'])}>
                    <option value="pid-cli">{t('tune_kind_pid-cli')}</option>
                    <option value="vtx-table">{t('tune_kind_vtx-table')}</option>
                  </select>
                  <label className={`${OUTLINE} cursor-pointer`}>
                    {t('tune_load_file')}
                    <input type="file" accept=".txt,text/plain" className="sr-only" onChange={(e) => { void loadTuneFile(e); }} />
                  </label>
                </div>
                <textarea aria-label={t('tune_paste')} placeholder={t('tune_paste')} className={`${INPUT} min-h-[120px] font-mono text-xs`} value={tuneText} onChange={(e) => setTuneText(e.target.value)} />
                <button type="button" className={OUTLINE} disabled={busy || tuneText.trim() === ''} onClick={() => { void addTune(); }}>{t('tune_add')}</button>
              </div>
            )}
          </>
        )}
      </section>

      {errors.length > 0 && <p role="alert" className="text-sm text-bad">{t('build_fix_errors')}</p>}
      <p className="text-xs text-ink-3">{t('build_count_hint')}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} onClick={() => { void save('draft'); }} className={OUTLINE}>{t('build_save_draft')}</button>
        <button type="button" disabled={busy} onClick={() => { void save('published'); }} className={PRIMARY}>{t(status === 'published' ? 'build_save_changes' : 'build_publish')}</button>
      </div>
    </div>
  );
};

export default BuildEditor;
