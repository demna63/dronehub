import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { CheckCircle2, Handshake } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import {
  acceptDeal,
  cancelDeal,
  confirmDeal,
  counterpartOf,
  dealErrorKey,
  declineDeal,
  getContact,
  hasReviewed,
  listMyDeals,
  requestDeal,
  roleIn,
  saveMyContact,
  submitReview,
} from '../../services/dealsService';
import { toDate } from '../../utils/dates';
import type { Deal, PrivateContact, User } from '../../types';

interface DealsPageProps {
  currentUser: User | null;
  authPending: boolean;
  onLoginRequest: () => void;
}

const BUTTON = 'h-9 rounded-[10px] px-3 text-sm font-bold transition-colors disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-accent-fill text-white hover:bg-accent-fill-hover`;
const OUTLINE = `${BUTTON} border border-white/[0.08] text-ink-2 hover:bg-white/5`;
const FIELD =
  'w-full rounded-[10px] border border-white/[0.08] bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none';

const RATINGS = [1, 2, 3, 4, 5] as const;

// ---------------------------------------------------------------------------

const MyContactCard: React.FC<{ uid: string }> = ({ uid }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [contact, setContact] = useState<PrivateContact>({ phone: '', telegram: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getContact(uid).then((c) => { if (!cancelled && c) setContact(c); });
    return () => { cancelled = true; };
  }, [uid]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await saveMyContact(uid, contact);
      showToast(t('deal_contact_saved'), 'success');
    } catch {
      showToast(t('deal_contact_save_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => { void save(e); }} className="rounded-2xl border border-line bg-surface p-5">
      <h2 className="text-base font-extrabold text-ink">{t('deal_my_contact')}</h2>
      <p className="mt-1 text-xs text-ink-3">{t('market_contact_private_hint')}</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="sr-only" htmlFor="my-phone">{t('field_phone')}</label>
        <input id="my-phone" type="tel" maxLength={32} className={FIELD} placeholder={t('field_phone')}
          value={contact.phone ?? ''} onChange={(e) => setContact((c) => ({ ...c, phone: e.target.value }))} />
        <label className="sr-only" htmlFor="my-telegram">{t('field_telegram')}</label>
        <input id="my-telegram" type="text" maxLength={64} className={FIELD} placeholder={t('field_telegram_placeholder')}
          value={contact.telegram ?? ''} onChange={(e) => setContact((c) => ({ ...c, telegram: e.target.value }))} />
        <button type="submit" disabled={busy} className={PRIMARY}>{busy ? t('state_loading') : t('action_save')}</button>
      </div>
    </form>
  );
};

// ---------------------------------------------------------------------------

interface DealCardProps {
  deal: Deal;
  me: string;
  onChanged: () => void;
}

const DealCard: React.FC<DealCardProps> = ({ deal, me, onChanged }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [listingTitle, setListingTitle] = useState('');
  const [otherName, setOtherName] = useState('');
  const [contact, setContact] = useState<PrivateContact | null | undefined>(undefined);
  const [reviewed, setReviewed] = useState<boolean | undefined>(undefined);
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const role = roleIn(deal, me);
  const other = counterpartOf(deal, me);
  const bothConfirmed = deal.confirmedBy.buyer && deal.confirmedBy.seller;
  const contactVisible = deal.status === 'accepted' || deal.status === 'completed';

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getDoc(doc(db, 'listings', deal.listingId)).catch(() => null),
      getDoc(doc(db, 'users', other)).catch(() => null),
    ]).then(([post, user]) => {
      if (cancelled) return;
      setListingTitle(post?.exists() ? String(post.get('title') ?? '') : '');
      setOtherName(user?.exists() ? String(user.get('name') ?? '') : '');
    });
    return () => { cancelled = true; };
  }, [deal.listingId, other]);

  useEffect(() => {
    if (!contactVisible) { setContact(undefined); return; }
    let cancelled = false;
    // The grant is written by a trigger a moment after the deal is accepted.
    getContact(other).then((c) => { if (!cancelled) setContact(c); });
    return () => { cancelled = true; };
  }, [contactVisible, other, deal.status]);

  useEffect(() => {
    if (!bothConfirmed) return;
    let cancelled = false;
    hasReviewed(deal.id, me).then((done) => { if (!cancelled) setReviewed(done); });
    return () => { cancelled = true; };
  }, [bothConfirmed, deal.id, me]);

  const run = async (action: () => Promise<unknown>, okKey: string) => {
    setBusy(true);
    try {
      await action();
      showToast(t(okKey), 'success');
      onChanged();
    } catch (error) {
      showToast(t(dealErrorKey(error)), 'error');
    } finally {
      setBusy(false);
      setConfirmingCancel(false);
    }
  };

  const sendReview = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rating < 1) return;
    await run(() => submitReview(deal, me, rating, body), 'deal_review_sent');
    setReviewed(true);
  };

  const when = toDate(deal.updatedAt ?? deal.createdAt);

  return (
    <li className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold text-ink-3">{t(role === 'buyer' ? 'deal_role_buyer' : 'deal_role_seller')}</p>
          <Link to={`/market/listing/${deal.listingId}`} className="block truncate text-base font-extrabold text-ink hover:underline">
            {listingTitle || t('deal_listing_fallback')}
          </Link>
          <p className="text-sm text-ink-2">
            <Link to={`/u/${other}`} className="hover:underline">{otherName || t('event_pilot_fallback')}</Link>
            {when && <span className="text-ink-3"> · {when.toLocaleDateString()}</span>}
          </p>
        </div>
        <span className="rounded-md border border-white/10 px-2 py-0.5 text-xs font-bold text-ink-2">
          {t(`deal_status_${deal.status}`)}
        </span>
      </div>

      {contactVisible && (
        <div className="mt-4 rounded-xl bg-bg p-3 text-sm">
          <p className="text-xs font-bold text-ink-3">{t('deal_their_contact')}</p>
          {contact === undefined && <p className="text-ink-3">{t('state_loading')}</p>}
          {contact === null && <p className="text-ink-3">{t('deal_contact_none')}</p>}
          {contact && (
            <p className="mt-1 space-x-3 text-ink">
              {contact.phone && <a href={`tel:${contact.phone}`} className="font-mono hover:underline">{contact.phone}</a>}
              {contact.telegram && <span>{contact.telegram}</span>}
              {!contact.phone && !contact.telegram && <span className="text-ink-3">{t('deal_contact_none')}</span>}
            </p>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {deal.status === 'requested' && role === 'seller' && (
          <>
            <button type="button" disabled={busy} className={PRIMARY}
              onClick={() => { void run(() => acceptDeal(deal.id), 'deal_accepted_toast'); }}>
              {t('deal_accept')}
            </button>
            <button type="button" disabled={busy} className={OUTLINE}
              onClick={() => { void run(() => declineDeal(deal.id), 'deal_declined_toast'); }}>
              {t('deal_decline')}
            </button>
          </>
        )}
        {deal.status === 'requested' && role === 'buyer' && (
          <p className="text-sm text-ink-3">{t('deal_waiting_seller')}</p>
        )}

        {deal.status === 'accepted' && !deal.confirmedBy[role] && (
          <button type="button" disabled={busy} className={PRIMARY}
            onClick={() => { void run(() => confirmDeal(deal.id), 'deal_confirmed_toast'); }}>
            {t('deal_confirm_done')}
          </button>
        )}
        {deal.status === 'accepted' && deal.confirmedBy[role] && !bothConfirmed && (
          <p className="flex items-center gap-1 text-sm text-ink-2">
            <CheckCircle2 size={14} aria-hidden="true" /> {t('deal_waiting_other_confirm')}
          </p>
        )}

        {(deal.status === 'requested' || deal.status === 'accepted') && !bothConfirmed && (
          confirmingCancel ? (
            <span className="flex gap-2">
              <button type="button" disabled={busy} className={`${BUTTON} bg-red-600 text-white hover:bg-red-500`}
                onClick={() => { void run(() => cancelDeal(deal.id), 'deal_cancelled_toast'); }}>
                {t('deal_cancel_confirm')}
              </button>
              <button type="button" className={OUTLINE} onClick={() => setConfirmingCancel(false)}>{t('action_cancel')}</button>
            </span>
          ) : (
            <button type="button" className={OUTLINE} onClick={() => setConfirmingCancel(true)}>{t('deal_cancel')}</button>
          )
        )}

        {deal.status === 'cancelled' && role === 'buyer' && (
          <button type="button" disabled={busy} className={OUTLINE}
            onClick={() => { void run(() => requestDeal(deal.listingId), 'deal_requested_toast'); }}>
            {t('deal_request_again')}
          </button>
        )}
      </div>

      {deal.status === 'completed' && reviewed === false && (
        <form onSubmit={(e) => { void sendReview(e); }} className="mt-4 border-t border-white/5 pt-4">
          <fieldset>
            <legend className="text-sm font-bold text-ink">{t('deal_review_title', { name: otherName || t('event_pilot_fallback') })}</legend>
            <div className="mt-2 flex gap-1" role="radiogroup" aria-label={t('deal_review_rating')}>
              {RATINGS.map((n) => (
                <button key={n} type="button" role="radio" aria-checked={rating === n}
                  aria-label={t('deal_review_stars', { count: n })}
                  onClick={() => setRating(n)}
                  className={`h-9 w-9 rounded-[10px] text-sm font-bold ${rating >= n ? 'bg-accent-fill text-white' : 'border border-white/[0.08] text-ink-3'}`}>
                  {n}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="sr-only" htmlFor={`review-${deal.id}`}>{t('deal_review_body')}</label>
          <textarea id={`review-${deal.id}`} className={`${FIELD} mt-3 min-h-[72px]`} maxLength={1000}
            placeholder={t('deal_review_body')} value={body} onChange={(e) => setBody(e.target.value)} />
          <p className="mt-1 text-xs text-ink-3">{t('deal_review_once')}</p>
          <button type="submit" disabled={busy || rating < 1} className={`${PRIMARY} mt-2`}>{t('deal_review_submit')}</button>
        </form>
      )}
      {bothConfirmed && reviewed === true && (
        <p className="mt-4 text-sm text-ink-3">{t('deal_review_done')}</p>
      )}
    </li>
  );
};

// ---------------------------------------------------------------------------

/** TRADE: the signed-in pilot's deals, their contact card, and reviews. */
const DealsPage: React.FC<DealsPageProps> = ({ currentUser, authPending, onLoginRequest }) => {
  const { t } = useLanguage();
  const [deals, setDeals] = useState<Deal[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!currentUser) return;
    setFailed(false);
    try {
      const list = await listMyDeals(currentUser.id);
      const order = (d: Deal) => toDate(d.updatedAt ?? d.createdAt)?.getTime() ?? 0;
      setDeals([...list].sort((a, b) => order(b) - order(a)));
    } catch {
      setFailed(true);
    }
  }, [currentUser]);

  useEffect(() => { void load(); }, [load]);

  if (authPending) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (!currentUser) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 py-16 text-center">
        <Handshake size={32} className="mx-auto mb-3 text-ink-3" aria-hidden="true" />
        <p className="text-sm font-bold text-ink-2">{t('deals_sign_in')}</p>
        <button type="button" onClick={onLoginRequest} className={`${PRIMARY} mt-4`}>{t('action_sign_in')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-16">
      <header>
        <h1 className="text-2xl font-extrabold text-ink">{t('deals_title')}</h1>
        <p className="mt-1 text-sm text-ink-3">{t('deals_subtitle')}</p>
      </header>

      <MyContactCard uid={currentUser.id} />

      {failed && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {t('deals_load_failed')}{' '}
          <button type="button" onClick={() => { void load(); }} className="font-bold underline">{t('action_retry')}</button>
        </div>
      )}
      {deals === null && !failed && <div aria-busy="true" className="min-h-[20vh]" />}
      {deals !== null && deals.length === 0 && (
        <p className="rounded-2xl border border-dashed border-white/10 py-12 text-center text-sm text-ink-3">{t('deals_empty')}</p>
      )}
      {deals !== null && deals.length > 0 && (
        <ul className="space-y-3">
          {deals.map((deal) => <DealCard key={deal.id} deal={deal} me={currentUser.id} onChanged={() => { void load(); }} />)}
        </ul>
      )}
    </div>
  );
};

export default DealsPage;
