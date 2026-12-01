import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { LISTING_CATEGORIES } from '../../contracts/listingCategories';
import { MARKETPLACE } from '../../config/marketplace';
import {
  MARKETPLACE_POLICY, isMarketplaceOpen, restrictionsForCategory, type MarketplaceCategoryId,
} from '../../config/marketplace-policy';
import { LISTING_REGIONS, reviewListing } from '../../config/marketplaceReview';
import { isListingCategory } from '../../contracts/listingCategories';
import { CategoryNotices } from './PolicyNotices';
import { getBuild } from '../../services/buildsService';
import {
  listingAction, listingErrorKey, removeListingPhoto, saveListing, uploadListingPhoto, watchListing,
} from '../../services/listingsService';
import type { Listing, ListingCondition, ListingFields, User } from '../../types';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, FIELD, LABEL, categoryKey, conditionKey, regionKey, statusKey } from './tradeUi';

const RouteFallback: React.FC = () => <div aria-busy="true" className="min-h-[50vh]" />;

/** The policy's prohibited rules, shown before the seller sends anything. */
const ProhibitedList: React.FC = () => {
  const { t, language } = useLanguage();
  return (
    <details className="rounded-xl border border-white/10 bg-surface-2 p-3 text-xs text-ink-2 sm:col-span-2">
      <summary className="cursor-pointer text-sm font-bold text-ink">{t('policy_prohibited_title')}</summary>
      <ul className="mt-2 space-y-2">
        {MARKETPLACE_POLICY.prohibited.map((r) => (
          <li key={r.id}><p className="font-bold text-ink">{r.title[language]}</p><p>{r.description[language]}</p></li>
        ))}
      </ul>
      <Link to="/marketplace/rules" className="mt-2 inline-block font-bold text-accent hover:underline">{t('policy_rules_link')}</Link>
    </details>
  );
};

interface ListingEditorProps {
  currentUser: User | null;
  authPending?: boolean;
  onLoginRequest: () => void;
}

const L = MARKETPLACE.listing;

interface Draft {
  title: string;
  description: string;
  lang: 'ka' | 'en';
  category: string;
  brand: string;
  model: string;
  condition: ListingCondition | '';
  price: string;
  negotiable: boolean;
  region: string;
  buildId: string | null;
  buildTitle: string;
}

const emptyDraft = (lang: 'ka' | 'en'): Draft => ({
  title: '', description: '', lang, category: '', brand: '', model: '', condition: '', price: '',
  negotiable: false, region: '', buildId: null, buildTitle: '',
});

const fromListing = (l: Listing): Draft => ({
  title: l.title, description: l.description ?? '', lang: l.lang, category: l.category, brand: l.brand ?? '',
  model: l.model ?? '', condition: l.condition, price: String(l.price), negotiable: l.negotiable, region: l.region,
  buildId: l.buildId ?? null, buildTitle: '',
});

/** Client-side check mirroring the server's cleanFields; the server decides. */
const toFields = (d: Draft): ListingFields | null => {
  const price = Number(d.price);
  if (!d.title.trim() || d.title.length > L.titleMax || d.description.length > L.descriptionMax) return null;
  if (!d.category || !d.condition || !d.region || !Number.isInteger(price) || price < 0 || price > L.maxPriceGel) return null;
  return {
    title: d.title.trim(), description: d.description.trim(), lang: d.lang, category: d.category,
    brand: d.brand.trim(), model: d.model.trim(), condition: d.condition, price, negotiable: d.negotiable,
    region: d.region, buildId: d.buildId,
  };
};

/**
 * Create or edit a listing. A new listing is saved as a draft first (the
 * server needs its id to accept photos), then photos are added and it is
 * published. `?build=<id>` prefills a draft from one of the seller's builds.
 */
const ListingEditor: React.FC<ListingEditorProps> = ({ currentUser, authPending, onLoginRequest }) => {
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const { listingId } = useParams<{ listingId: string }>();
  const [params] = useSearchParams();
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(language));
  const [listing, setListing] = useState<Listing | null | undefined>(listingId ? undefined : null);
  const [busy, setBusy] = useState(false);
  const [declared, setDeclared] = useState(false);
  const [uploading, setUploading] = useState(0);
  const loadedFor = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photosRef = useRef<HTMLElement>(null);
  const location = useLocation();
  // Set when a new draft was just saved: bring the seller straight to the photos.
  const focusPhotos = (location.state as { focusPhotos?: boolean } | null)?.focusPhotos === true;
  const listingLoaded = Boolean(listing);
  useEffect(() => {
    if (!focusPhotos || !listingLoaded || !photosRef.current) return;
    photosRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    photosRef.current.focus({ preventScroll: true });
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [focusPhotos, listingLoaded, navigate, location.pathname, location.search]);

  // Live listing: photos arrive from the server pipeline a few seconds after upload.
  useEffect(() => {
    if (!listingId || !currentUser) return undefined;
    return watchListing(listingId, (l) => {
      setListing(l);
      if (l && loadedFor.current !== l.id) { loadedFor.current = l.id; setDraft(fromListing(l)); }
    }, () => setListing(null));
  }, [listingId, currentUser]);

  // Prefill from a build the seller owns.
  const buildParam = params.get('build');
  useEffect(() => {
    if (listingId || !buildParam || !currentUser) return undefined;
    let cancelled = false;
    getBuild(buildParam).then((b) => {
      if (cancelled || !b || b.ownerUid !== currentUser.id) return;
      setDraft((d) => ({
        ...d, title: d.title || b.title.slice(0, L.titleMax), description: d.description || (b.description ?? '').slice(0, L.descriptionMax),
        lang: b.lang, category: d.category || 'complete-drone', buildId: b.id, buildTitle: b.title,
      }));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [listingId, buildParam, currentUser]);

  if (authPending) return <RouteFallback />;
  if (!currentUser) {
    return (
      <div className={`${CARD} p-8 text-center`}>
        <p className="text-sm text-ink-2">{t('listing_sign_in')}</p>
        <button type="button" className={`${BTN_PRIMARY} mt-4`} onClick={onLoginRequest}>{t('action_sign_in')}</button>
      </div>
    );
  }
  if (!listingId && !isMarketplaceOpen()) {
    return <p className={`${CARD} p-6 text-sm text-ink-2`}>{t('listing_closed_notice')}</p>;
  }
  if (listingId && listing === undefined) return <RouteFallback />;
  if (listingId && (listing === null || listing?.sellerUid !== currentUser.id)) return <Navigate to="/market/mine" replace />;
  if (listing && (listing.status === 'sold' || listing.status === 'removed')) return <Navigate to={`/market/listing/${listing.id}`} replace />;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const fields = toFields(draft);
  const photos = listing?.photos ?? [];
  const category = isListingCategory(draft.category) ? (draft.category as MarketplaceCategoryId) : null;
  // Same check the server runs; here it only warns — the server decides.
  const review = category ? reviewListing(category, draft.title, draft.description) : null;
  const restrictedHere = category ? restrictionsForCategory(category) : [];
  const declarationCurrent = listing?.declaration?.policyVersion === MARKETPLACE_POLICY.version;
  const room = L.maxPhotos - photos.length - uploading;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fields) { showToast(t('listing_err_form'), 'error'); return; }
    setBusy(true);
    try {
      const result = await saveListing(fields, { accepted: true, policyVersion: MARKETPLACE_POLICY.version }, listingId);
      showToast(t(result.status === 'pending-review' ? 'listing_sent_to_review' : listingId ? 'listing_saved' : 'listing_saved_add_photos'), 'success');
      setDeclared(false);
      if (!listingId) navigate(`/market/listing/${result.listingId}/edit`, { replace: true, state: { focusPhotos: true } });
    } catch (error) {
      showToast(t(listingErrorKey(error)), 'error');
    } finally {
      setBusy(false);
    }
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files || !listingId) return;
    const batch = Array.from(files).slice(0, Math.max(0, room));
    setUploading((n) => n + batch.length);
    await Promise.all(batch.map(async (file) => {
      try { await uploadListingPhoto(currentUser.id, listingId, file); }
      catch (error) { showToast(t(listingErrorKey(error)), 'error'); }
    }));
    // The pipeline appends each photo; give it a moment, then stop showing "processing".
    window.setTimeout(() => setUploading((n) => Math.max(0, n - batch.length)), 8000);
    if (fileInput.current) fileInput.current.value = '';
  };

  const dropPhoto = async (index: number) => {
    if (!listingId) return;
    try { await removeListingPhoto(listingId, index); }
    catch (error) { showToast(t(listingErrorKey(error)), 'error'); }
  };

  const publish = async () => {
    if (!listingId || !listing) return;
    setBusy(true);
    try {
      const { status } = await listingAction(listingId, listing.status === 'expired' ? 'relist' : 'publish');
      if (status === 'pending-review') showToast(t('listing_sent_to_review'), 'success');
      navigate(`/market/listing/${listingId}`);
    } catch (error) {
      showToast(t(listingErrorKey(error)), 'error');
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold text-ink">{listingId ? t('listing_edit_title') : t('listing_new_title')}</h1>
        {listing && <span className="rounded-md border border-white/10 px-2 py-0.5 text-xs font-bold text-ink-2">{t(statusKey(listing.status))}</span>}
      </header>

      {listing?.status === 'pending-review' && (
        <p role="status" className="rounded-xl border border-white/10 bg-surface-2 p-3 text-sm text-ink-2">
          {t(listing.moderation?.reason === 'reports' ? 'listing_pending_review' : 'listing_pending_policy')}
        </p>
      )}

      <form onSubmit={(e) => { void save(e); }} className={`${CARD} grid gap-4 p-5 sm:grid-cols-2`}>
        <ProhibitedList />
        <label className="sm:col-span-2">
          <span className={LABEL}>{t('listing_title')}</span>
          <input className={FIELD} required maxLength={L.titleMax} value={draft.title} onChange={(e) => set('title', e.target.value)} />
        </label>
        <label>
          <span className={LABEL}>{t('listing_category')}</span>
          <select className={FIELD} required value={draft.category} onChange={(e) => set('category', e.target.value)}>
            <option value="" disabled>{t('listing_choose')}</option>
            {LISTING_CATEGORIES.map((c) => <option key={c} value={c}>{t(categoryKey(c))}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('listing_condition')}</span>
          <select className={FIELD} required value={draft.condition} onChange={(e) => set('condition', e.target.value as ListingCondition)}>
            <option value="" disabled>{t('listing_choose')}</option>
            {MARKETPLACE.conditions.map((c) => <option key={c} value={c}>{t(conditionKey(c))}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('listing_brand')}</span>
          <input className={FIELD} maxLength={80} value={draft.brand} onChange={(e) => set('brand', e.target.value)} />
        </label>
        <label>
          <span className={LABEL}>{t('listing_model')}</span>
          <input className={FIELD} maxLength={80} value={draft.model} onChange={(e) => set('model', e.target.value)} />
        </label>
        <label>
          <span className={LABEL}>{t('listing_price_gel')}</span>
          <input className={FIELD} required type="number" inputMode="numeric" min={0} max={L.maxPriceGel} step={1}
            value={draft.price} onChange={(e) => set('price', e.target.value)} />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-2">
          <input type="checkbox" checked={draft.negotiable} onChange={(e) => set('negotiable', e.target.checked)} />
          {t('listing_negotiable')}
        </label>
        <label>
          <span className={LABEL}>{t('listing_region')}</span>
          <select className={FIELD} required value={draft.region} onChange={(e) => set('region', e.target.value)}>
            <option value="" disabled>{t('listing_choose')}</option>
            {LISTING_REGIONS.map((r) => <option key={r} value={r}>{t(regionKey(r))}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('listing_lang')}</span>
          <select className={FIELD} value={draft.lang} onChange={(e) => set('lang', e.target.value as 'ka' | 'en')}>
            <option value="ka">{t('build_lang_ka')}</option>
            <option value="en">{t('build_lang_en')}</option>
          </select>
        </label>
        <label className="sm:col-span-2">
          <span className={LABEL}>{t('listing_description')}</span>
          <textarea className={`${FIELD} h-40 py-2`} maxLength={L.descriptionMax} value={draft.description} onChange={(e) => set('description', e.target.value)} />
          <span className="mt-1 block text-right text-xs tabular-nums text-ink-3">{draft.description.length} / {L.descriptionMax}</span>
        </label>
        {draft.buildId && (
          <p className="flex items-center justify-between gap-3 text-sm text-ink-2 sm:col-span-2">
            <span>{t('listing_linked_build')}: <Link to={`/builds/${draft.buildId}`} className="font-bold text-accent hover:underline">{draft.buildTitle || draft.buildId}</Link></span>
            <button type="button" className={BTN_OUTLINE} onClick={() => setDraft((d) => ({ ...d, buildId: null, buildTitle: '' }))}>{t('listing_unlink_build')}</button>
          </p>
        )}
        {category && (
          <div className="space-y-2 sm:col-span-2">
            {restrictedHere.map((r) => (
              <p key={r.id} role="note" className="rounded-xl border border-white/10 p-3 text-xs text-ink-2">
                <span className="font-bold text-ink">{r.title[language]}.</span> {r.description[language]}
              </p>
            ))}
            <CategoryNotices category={category} />
          </div>
        )}
        {review?.reason && (
          <p role="status" className="rounded-xl border border-white/10 bg-surface-2 p-3 text-xs text-ink-2 sm:col-span-2">{t('listing_will_be_reviewed')}</p>
        )}
        <label className="flex items-start gap-2 text-sm text-ink-2 sm:col-span-2">
          <input type="checkbox" required checked={declared} onChange={(e) => setDeclared(e.target.checked)} className="mt-1" />
          <span>{MARKETPLACE_POLICY.sellerDeclaration[language]}</span>
        </label>
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={BTN_PRIMARY} disabled={busy || !fields || !declared}>{busy ? t('state_loading') : listingId ? t('action_save') : t('listing_save_draft')}</button>
          <Link to={listingId ? `/market/listing/${listingId}` : '/market'} className={BTN_OUTLINE}>{t('action_cancel')}</Link>
        </div>
      </form>

      {!listingId && (
        <section aria-labelledby="listing-photos-later" className={`${CARD} space-y-2 p-5`}>
          <h2 id="listing-photos-later" className="text-base font-extrabold text-ink">{t('listing_photos')}</h2>
          <p className="text-sm text-ink-2">{t('listing_photos_after_save')}</p>
        </section>
      )}

      {listingId && listing && (
        <section ref={photosRef} tabIndex={-1} aria-labelledby="listing-photos" className={`${CARD} space-y-3 p-5 focus:outline-none`}>
          <div className="flex items-center justify-between">
            <h2 id="listing-photos" className="text-base font-extrabold text-ink">{t('listing_photos')}</h2>
            <span className="text-xs tabular-nums text-ink-3">{photos.length} / {L.maxPhotos}</span>
          </div>
          <p className="text-xs text-ink-3">{t('listing_photos_hint')}</p>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {photos.map((p, i) => (
              <li key={p} className="relative overflow-hidden rounded-lg border border-white/10">
                <img src={p} alt="" className="aspect-square w-full object-cover" />
                <button type="button" onClick={() => { void dropPhoto(i); }} aria-label={t('listing_photo_remove', { n: i + 1 })}
                  className="absolute right-1 top-1 rounded-md bg-black/70 px-2 py-0.5 text-xs font-bold text-white hover:bg-black">{t('action_remove')}</button>
              </li>
            ))}
            {Array.from({ length: uploading }, (_, i) => (
              <li key={`u${i}`} className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-white/10 text-xs text-ink-3">{t('listing_photo_processing')}</li>
            ))}
          </ul>
          {room > 0 && (
            <label className={`${BTN_OUTLINE} cursor-pointer`}>
              {t('listing_add_photos')}
              <input ref={fileInput} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void addPhotos(e.target.files); }} />
            </label>
          )}
          {(listing.status === 'draft' || listing.status === 'expired') && (
            <div className="border-t border-white/10 pt-3">
              <button type="button" className={BTN_PRIMARY} disabled={busy || photos.length < L.minPhotos || !declarationCurrent} onClick={() => { void publish(); }}>
                {listing.status === 'expired' ? t('listing_relist') : t('listing_publish')}
              </button>
              {photos.length < L.minPhotos && <p className="mt-2 text-xs text-ink-3">{t('listing_err_photo')}</p>}
              {!declarationCurrent && <p className="mt-2 text-xs text-ink-3">{t('listing_err_declaration')}</p>}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default ListingEditor;
