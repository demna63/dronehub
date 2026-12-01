import React from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../PageHeader';
import Avatar from '../Avatar';
import { useLanguage } from '../../contexts/useLanguage';
import { useMyThreads } from '../../hooks/useMyThreads';
import { usePilotNames } from '../../hooks/usePilotNames';
import { formatShortDate } from '../../utils/dates';
import type { User } from '../../types';
import { BTN_PRIMARY, CARD } from './tradeUi';

interface InboxPageProps {
  currentUser: User | null;
  authPending?: boolean;
  onLoginRequest: () => void;
}

/** Buyer–seller conversations, newest first, with unread counts. */
const InboxPage: React.FC<InboxPageProps> = ({ currentUser, authPending, onLoginRequest }) => {
  const { t, language } = useLanguage();
  const { threads, error } = useMyThreads(currentUser?.id);
  const others = (threads ?? []).map((th) => (th.buyerUid === currentUser?.id ? th.sellerUid : th.buyerUid));
  const names = usePilotNames(others, Boolean(currentUser));

  if (authPending) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (!currentUser) {
    return (
      <div className={`${CARD} p-8 text-center`}>
        <p className="text-sm text-ink-2">{t('inbox_sign_in')}</p>
        <button type="button" className={`${BTN_PRIMARY} mt-4`} onClick={onLoginRequest}>{t('action_sign_in')}</button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title={t('route_inbox')} subtitle={t('inbox_subtitle')} />
      {error && <p className="text-sm text-bad">{t('listing_load_failed')}</p>}
      {threads !== null && threads.length === 0 && <p className={`${CARD} p-8 text-center text-sm text-ink-3`}>{t('inbox_empty')}</p>}
      <ul className="space-y-2">
        {(threads ?? []).map((th) => {
          const other = th.buyerUid === currentUser.id ? th.sellerUid : th.buyerUid;
          const unread = Number(th.unread?.[currentUser.id]) || 0;
          const who = names[other]?.name || t('trade_seller_unknown');
          return (
            <li key={th.id}>
              <Link to={`/inbox/${th.id}`} className={`${CARD} flex items-center gap-3 p-3 transition-colors hover:border-white/20`}>
                <Avatar src={names[other]?.avatar} name={who} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-sm ${unread ? 'font-extrabold text-ink' : 'font-bold text-ink-2'}`}>{th.listingTitle}</span>
                    {th.lastMessageAt && <span className="shrink-0 text-xs text-ink-3">{formatShortDate(th.lastMessageAt, language)}</span>}
                  </p>
                  <p className="truncate text-xs text-ink-3">
                    {who} · {th.lastSenderUid === currentUser.id ? `${t('inbox_you')}: ` : ''}{th.lastMessagePreview}
                  </p>
                </div>
                {unread > 0 && (
                  <span className="rounded-full bg-accent-fill px-2 py-0.5 text-xs font-bold tabular-nums text-white" aria-label={t('inbox_unread', { count: unread })}>{unread}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default InboxPage;
