import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Handshake } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { getMyDeal, requestDeal } from '../../services/dealsService';
import type { Deal, Post, User } from '../../types';

interface DealRequestPanelProps {
  item: Post;
  currentUser: User | null;
  onLoginClick: () => void;
}

/**
 * Replaces the public "show phone" button. A buyer asks the seller for
 * contact; once the seller accepts, both see each other's private contact on
 * the deals page. Nobody sees a number without a deal.
 */
const DealRequestPanel: React.FC<DealRequestPanelProps> = ({ item, currentUser, onLoginClick }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [deal, setDeal] = useState<Deal | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const isSeller = currentUser?.id === item.authorId;

  useEffect(() => {
    if (!currentUser || isSeller) { setDeal(null); return; }
    let cancelled = false;
    getMyDeal(item.id, currentUser.id).then((found) => { if (!cancelled) setDeal(found); });
    return () => { cancelled = true; };
  }, [currentUser, isSeller, item.id]);

  if (isSeller) {
    return (
      <Link to="/deals" className="flex w-full items-center justify-center gap-2 rounded-[10px] border border-white/10 py-3.5 text-sm font-bold text-ink-2 hover:bg-white/5">
        <Handshake size={18} aria-hidden="true" /> {t('deal_my_requests')}
      </Link>
    );
  }

  const ask = async () => {
    if (!currentUser) { onLoginClick(); return; }
    setBusy(true);
    try {
      await requestDeal(item.id, item.authorId, currentUser.id);
      setDeal(await getMyDeal(item.id, currentUser.id));
      showToast(t('deal_requested_toast'), 'success');
    } catch {
      showToast(t('deal_request_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const status = deal?.status;
  const live = status === 'requested' || status === 'active' || status === 'completed';

  return (
    <div className="space-y-2">
      {live ? (
        <Link
          to="/deals"
          className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-surface-2 py-3.5 text-sm font-bold text-white"
        >
          <Handshake size={18} aria-hidden="true" /> {t(`deal_status_${status}`)}
        </Link>
      ) : (
        <button
          type="button"
          disabled={busy || deal === undefined}
          onClick={() => { void ask(); }}
          className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-emerald-600 py-3.5 text-sm font-bold text-white shadow-lg hover:bg-emerald-500 disabled:opacity-60"
        >
          <Handshake size={18} aria-hidden="true" />
          {busy ? t('state_loading') : t(status === 'cancelled' ? 'deal_request_again' : 'deal_request_contact')}
        </button>
      )}
      <p className="text-center text-xs text-ink-3">{t('deal_request_hint')}</p>
    </div>
  );
};

export default DealRequestPanel;
