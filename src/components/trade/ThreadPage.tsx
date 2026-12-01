import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { MARKETPLACE } from '../../config/marketplace';
import { getListing } from '../../services/listingsService';
import { markThreadRead, messageFits, sendMessage, watchMessages, watchThread } from '../../services/threadsService';
import { formatClockTime, formatShortDate } from '../../utils/dates';
import DealRequestPanel from '../deals/DealRequestPanel';
import ReportButton from '../moderation/ReportButton';
import { CategoryNotices, SafetyNotice } from './PolicyNotices';
import SellerCard from './SellerCard';
import type { Listing, TradeMessage, TradeThread, User } from '../../types';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, FIELD, formatGel } from './tradeUi';

interface ThreadPageProps {
  currentUser: User | null;
  authPending?: boolean;
  onLoginRequest: () => void;
}

/** One message. The body is text — React escapes it; no markup is ever rendered. */
export const MessageBubble: React.FC<{ message: TradeMessage; mine: boolean }> = ({ message, mine }) => {
  const { language } = useLanguage();
  return (
    <li className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${mine ? 'bg-accent-fill text-white' : 'bg-surface-2 text-ink'}`}>
        <p className="whitespace-pre-wrap break-words">{message.body}</p>
        {message.createdAt && <p className={`mt-1 text-right text-[11px] ${mine ? 'text-white/70' : 'text-ink-3'}`}>{formatClockTime(message.createdAt, language)}</p>}
      </div>
    </li>
  );
};

/** A buyer–seller conversation: messages, the listing, the seller's signals, the deal. */
const ThreadPage: React.FC<ThreadPageProps> = ({ currentUser, authPending, onLoginRequest }) => {
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const { threadId = '' } = useParams<{ threadId: string }>();
  const [thread, setThread] = useState<TradeThread | null | undefined>(undefined);
  const [messages, setMessages] = useState<TradeMessage[]>([]);
  const [listing, setListing] = useState<Listing | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const uid = currentUser?.id;

  useEffect(() => {
    if (!uid) return undefined;
    const stopThread = watchThread(threadId, setThread, () => setThread(null));
    const stopMessages = watchMessages(threadId, setMessages, () => setMessages([]));
    return () => { stopThread(); stopMessages(); };
  }, [threadId, uid]);

  const listingId = thread?.listingId;
  useEffect(() => {
    if (!listingId) return undefined;
    let cancelled = false;
    getListing(listingId).then((l) => { if (!cancelled) setListing(l); });
    return () => { cancelled = true; };
  }, [listingId]);

  // Reading the thread clears my unread counter.
  const myUnread = uid && thread ? Number(thread.unread?.[uid]) || 0 : 0;
  useEffect(() => {
    if (uid && myUnread > 0) void markThreadRead(threadId, uid).catch(() => undefined);
  }, [uid, threadId, myUnread]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  if (authPending || (uid && thread === undefined)) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (!currentUser) {
    return (
      <div className={`${CARD} p-8 text-center`}>
        <p className="text-sm text-ink-2">{t('inbox_sign_in')}</p>
        <button type="button" className={`${BTN_PRIMARY} mt-4`} onClick={onLoginRequest}>{t('action_sign_in')}</button>
      </div>
    );
  }
  if (!thread) {
    return (
      <div className={`${CARD} p-8 text-center`}>
        <p className="text-sm text-ink-2">{t('thread_not_found')}</p>
        <Link to="/inbox" className={`${BTN_OUTLINE} mt-4`}>{t('route_inbox')}</Link>
      </div>
    );
  }

  const iAmBuyer = thread.buyerUid === currentUser.id;
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageFits(body)) return;
    setBusy(true);
    try {
      await sendMessage(thread.id, currentUser.id, body);
      setBody('');
    } catch {
      showToast(t('thread_err_send'), 'error');
    } finally {
      setBusy(false);
    }
  };

  let lastDay = '';
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section aria-label={t('route_inbox')} className={`${CARD} flex min-h-[60vh] flex-col`}>
        <header className="border-b border-white/10 p-4">
          <Link to="/inbox" className="text-xs font-bold text-ink-3 hover:text-ink">{t('route_inbox')}</Link>
          <h1 className="mt-1 truncate text-lg font-extrabold text-ink">
            <Link to={`/market/listing/${thread.listingId}`} className="hover:underline">{listing?.title || thread.listingTitle}</Link>
          </h1>
          {listing && <p className="text-sm font-bold tabular-nums text-ink-2">{formatGel(listing.price, language)}</p>}
        </header>
        <ol className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
          {messages.map((m) => {
            const day = m.createdAt ? formatShortDate(m.createdAt, language) : '';
            const divider = day && day !== lastDay;
            lastDay = day || lastDay;
            return (
              <React.Fragment key={m.id}>
                {divider && <li className="py-1 text-center text-xs text-ink-3">{day}</li>}
                <MessageBubble message={m} mine={m.senderUid === currentUser.id} />
              </React.Fragment>
            );
          })}
          <div ref={endRef} />
        </ol>
        <form onSubmit={(e) => { void send(e); }} className="flex items-end gap-2 border-t border-white/10 p-3">
          <label className="flex-1">
            <span className="sr-only">{t('thread_placeholder')}</span>
            <textarea className={`${FIELD} h-20 py-2`} maxLength={MARKETPLACE.messageMax} value={body} placeholder={t('thread_placeholder')}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(e); } }} />
          </label>
          <button type="submit" className={BTN_PRIMARY} disabled={busy || !messageFits(body)}>{t('thread_send')}</button>
        </form>
      </section>

      <aside className="space-y-4">
        <SafetyNotice />
        {listing && <CategoryNotices category={listing.category} restrictedRuleIds={listing.restrictedRuleIds} />}
        {iAmBuyer
          ? <SellerCard uid={thread.sellerUid} signedIn label={t('trade_seller')} />
          : <SellerCard uid={thread.buyerUid} signedIn label={t('trade_buyer')} />}
        {listing && iAmBuyer && (
          <div className={`${CARD} p-4`}><DealRequestPanel listing={listing} currentUser={currentUser} onLoginClick={onLoginRequest} /></div>
        )}
        {!iAmBuyer && <Link to="/deals" className={`${BTN_OUTLINE} w-full`}>{t('nav_deals')}</Link>}
        <ReportButton label={t('report_to_moderator')} currentUser={currentUser} targetType="thread" targetId={thread.id} onLoginClick={onLoginRequest} />
      </aside>
    </div>
  );
};

export default ThreadPage;
