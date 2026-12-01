import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { MARKETPLACE_POLICY, restrictionFor } from '../../config/marketplace-policy';
import { getListing, listingAction, listingErrorKey, type ListingActionName } from '../../services/listingsService';
import { messageFits, startThread, threadErrorKey, threadIdFor } from '../../services/threadsService';
import { MARKETPLACE } from '../../config/marketplace';
import { toDate } from '../../utils/dates';
import DealRequestPanel from '../deals/DealRequestPanel';
import ReportButton from '../moderation/ReportButton';
import AntiScamNotice from './AntiScamNotice';
import SellerCard from './SellerCard';
import type { Listing, User } from '../../types';
import { BTN_DANGER, BTN_OUTLINE, BTN_PRIMARY, CARD, FIELD, categoryKey, conditionKey, formatGel, regionKey, statusKey } from './tradeUi';

interface ListingPageProps {
  currentUser: User | null;
  onLoginRequest: () => void;
}

const DAY = 86_400_000;

/** Photos: one large image, thumbnails to switch. */
const Gallery: React.FC<{ photos: string[]; title: string }> = ({ photos, title }) => {
  const { t } = useLanguage();
  const [index, setIndex] = useState(0);
  if (photos.length === 0) {
    return <div className={`${CARD} flex aspect-[4/3] items-center justify-center text-sm text-ink-3`}>{t('listing_no_photo')}</div>;
  }
  const current = photos[Math.min(index, photos.length - 1)];
  return (
    <div className="space-y-2">
      <div className={`${CARD} overflow-hidden`}>
        <img src={current} alt={title} className="aspect-[4/3] w-full object-contain bg-black" />
      </div>
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto">
          {photos.map((p, i) => (
            <button key={p} type="button" onClick={() => setIndex(i)} aria-label={t('listing_photo_n', { n: i + 1 })} aria-pressed={i === index}
              className={`h-16 w-20 shrink-0 overflow-hidden rounded-lg border ${i === index ? 'border-accent' : 'border-white/10'}`}>
              <img src={p} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/** Buyer: write to the seller. The first message opens the thread (server-side caps). */
const ContactSeller: React.FC<{ listing: Listing; currentUser: User | null; onLoginRequest: () => void }> = ({ listing, currentUser, onLoginRequest }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [existing, setExisting] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!currentUser) return undefined;
    let cancelled = false;
    const id = threadIdFor(listing.id, currentUser.id);
    getDoc(doc(db, 'threads', id)).then((s) => { if (!cancelled && s.exists()) setExisting(id); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [currentUser, listing.id]);

  if (existing) return <Link to={`/inbox/${existing}`} className={`${BTN_OUTLINE} w-full`}>{t('listing_open_thread')}</Link>;
  if (listing.status !== 'active' && listing.status !== 'reserved') return null;
  if (!open) {
    return (
      <button type="button" className={`${BTN_OUTLINE} w-full`} onClick={() => (currentUser ? setOpen(true) : onLoginRequest())}>
        {t('listing_message')}
      </button>
    );
  }
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageFits(body)) return;
    setBusy(true);
    try {
      const { threadId } = await startThread(listing.id, body);
      navigate(`/inbox/${threadId}`);
    } catch (error) {
      showToast(t(threadErrorKey(error)), 'error');
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => { void send(e); }} className="space-y-2">
      <label className="block">
        <span className="sr-only">{t('listing_message')}</span>
        <textarea className={`${FIELD} h-28 py-2`} maxLength={MARKETPLACE.messageMax} value={body} autoFocus
          placeholder={t('thread_placeholder')} onChange={(e) => setBody(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button type="submit" className={`${BTN_PRIMARY} flex-1`} disabled={busy || !messageFits(body)}>{busy ? t('state_loading') : t('thread_send')}</button>
        <button type="button" className={BTN_OUTLINE} onClick={() => setOpen(false)}>{t('action_cancel')}</button>
      </div>
    </form>
  );
};

/** Seller controls. Irreversible steps use the inline two-step confirm. */
const SellerControls: React.FC<{ listing: Listing; onChanged: () => void }> = ({ listing, onChanged }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<ListingActionName | null>(null);

  const run = async (action: ListingActionName) => {
    setBusy(true);
    try {
      await listingAction(listing.id, action);
      setConfirming(null);
      onChanged();
    } catch (error) {
      showToast(t(listingErrorKey(error)), 'error');
    } finally {
      setBusy(false);
    }
  };
  const lastBump = toDate(listing.bumpedAt ?? listing.publishedAt ?? null)?.getTime() ?? 0;
  const bumpReady = Date.now() - lastBump >= MARKETPLACE.listing.bumpEveryDays * DAY;
  const twoStep = (action: ListingActionName, label: string) => (confirming === action ? (
    <span className="flex gap-2">
      <button type="button" className={BTN_DANGER} disabled={busy} onClick={() => { void run(action); }}>{t('action_confirm')}</button>
      <button type="button" className={BTN_OUTLINE} onClick={() => setConfirming(null)}>{t('action_cancel')}</button>
    </span>
  ) : (
    <button type="button" className={BTN_OUTLINE} disabled={busy} onClick={() => setConfirming(action)}>{label}</button>
  ));

  const closed = listing.status === 'sold' || listing.status === 'removed';
  return (
    <section aria-label={t('listing_manage')} className={`${CARD} space-y-3 p-4`}>
      <p className="text-xs font-bold text-ink-3">{t('listing_manage')}</p>
      <div className="flex flex-wrap gap-2">
        {!closed && <Link to={`/market/listing/${listing.id}/edit`} className={BTN_OUTLINE}>{t('action_edit')}</Link>}
        {listing.status === 'draft' && <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => { void run('publish'); }}>{t('listing_publish')}</button>}
        {listing.status === 'expired' && <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => { void run('relist'); }}>{t('listing_relist')}</button>}
        {listing.status === 'active' && (
          <>
            <button type="button" className={BTN_OUTLINE} disabled={busy || !bumpReady} title={bumpReady ? undefined : t('listing_err_bump')}
              onClick={() => { void run('bump'); }}>{t('listing_bump')}</button>
            <button type="button" className={BTN_OUTLINE} disabled={busy} onClick={() => { void run('withdraw'); }}>{t('listing_withdraw')}</button>
            {twoStep('markSold', t('listing_mark_sold'))}
          </>
        )}
        {listing.status === 'reserved' && <Link to="/deals" className={BTN_OUTLINE}>{t('nav_deals')}</Link>}
        {!closed && listing.status !== 'reserved' && twoStep('remove', t('listing_remove'))}
      </div>
      {listing.status === 'removed' && listing.removedReason === 'pending-review' && <p className="text-xs text-ink-3">{t('listing_pending_review')}</p>}
    </section>
  );
};

/** One listing: photos, price, details, seller, safety note, contact and deal. */
const ListingPage: React.FC<ListingPageProps> = ({ currentUser, onLoginRequest }) => {
  const { t, language } = useLanguage();
  const { listingId = '' } = useParams<{ listingId: string }>();
  const [listing, setListing] = useState<Listing | null | undefined>(undefined);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getListing(listingId).then((l) => { if (!cancelled) setListing(l); });
    return () => { cancelled = true; };
    // currentUser: a seller's own draft becomes readable once auth settles.
  }, [listingId, version, currentUser?.id]);

  if (listing === undefined) return <div className={`${CARD} h-96`} aria-busy="true" />;
  if (listing === null) {
    return (
      <div className={`${CARD} p-8 text-center`}>
        <p className="text-sm text-ink-2">{t('listing_not_found')}</p>
        <Link to="/market" className={`${BTN_OUTLINE} mt-4`}>{t('route_market')}</Link>
      </div>
    );
  }

  const isSeller = currentUser?.id === listing.sellerUid;
  const restriction = restrictionFor(listing.category);
  const lipo = listing.category === 'battery' ? MARKETPLACE_POLICY.shippingWarnings.lipo[language] : '';
  // A migrated draft may still lack category/condition/region until the seller picks them.
  const facts: Array<[string, string]> = [
    ...(listing.condition ? [[t('listing_condition'), t(conditionKey(listing.condition))] as [string, string]] : []),
    ...(listing.category ? [[t('listing_category'), t(categoryKey(listing.category))] as [string, string]] : []),
    ...(listing.region ? [[t('listing_region'), t(regionKey(listing.region))] as [string, string]] : []),
    ...(listing.brand ? [[t('listing_brand'), listing.brand] as [string, string]] : []),
    ...(listing.model ? [[t('listing_model'), listing.model] as [string, string]] : []),
  ];

  return (
    <article className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <Gallery photos={listing.photos} title={listing.title} />
        <header>
          {listing.status !== 'active' && (
            <p className="mb-2 inline-block rounded-md border border-white/10 px-2 py-0.5 text-xs font-bold text-ink-2">{t(statusKey(listing.status))}</p>
          )}
          <h1 lang={listing.lang} className="text-2xl font-extrabold text-ink">{listing.title}</h1>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink">
            {formatGel(listing.price, language)}
            {listing.negotiable && <span className="ml-2 text-sm font-bold text-ink-3">{t('listing_negotiable')}</span>}
          </p>
        </header>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          {facts.map(([k, v]) => (
            <div key={k}><dt className="text-xs text-ink-3">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>
          ))}
        </dl>
        {listing.description && <p lang={listing.lang} className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-2">{listing.description}</p>}
        {listing.buildId && (
          <Link to={`/builds/${listing.buildId}`} className={`${BTN_OUTLINE}`}>{t('listing_view_build')}</Link>
        )}
        {restriction?.warning[language] && <p role="note" className="rounded-xl border border-white/10 p-3 text-xs text-ink-2">{restriction.warning[language]}</p>}
        {lipo && <p role="note" className="rounded-xl border border-white/10 p-3 text-xs text-ink-2">{lipo}</p>}
      </div>

      <aside className="space-y-4">
        {isSeller ? (
          <SellerControls listing={listing} onChanged={() => setVersion((v) => v + 1)} />
        ) : (
          <div className={`${CARD} space-y-3 p-4`}>
            <DealRequestPanel listing={listing} currentUser={currentUser} onLoginClick={onLoginRequest} />
            <ContactSeller listing={listing} currentUser={currentUser} onLoginRequest={onLoginRequest} />
          </div>
        )}
        <SellerCard uid={listing.sellerUid} fallbackName={listing.sellerName} fallbackAvatar={listing.sellerAvatar}
          fallbackTrusted={listing.sellerTrusted} signedIn={Boolean(currentUser)} />
        <AntiScamNotice />
        {!isSeller && <ReportButton currentUser={currentUser} targetType="listing" targetId={listing.id} onLoginClick={onLoginRequest} />}
      </aside>
    </article>
  );
};

export default ListingPage;
