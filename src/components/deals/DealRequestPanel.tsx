import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Handshake } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { dealErrorKey, getMyDeal, requestDeal } from '../../services/dealsService';
import type { Deal, Listing, User } from '../../types';

interface DealRequestPanelProps {
  listing: Pick<Listing, 'id' | 'sellerUid' | 'status'>;
  currentUser: User | null;
  onLoginClick: () => void;
}

/**
 * "I want to buy": the buyer opens a deal request. Once the seller accepts
 * (listing → reserved), both see each other's private contact on the deals
 * page. Nobody sees a number without an accepted deal.
 */
const DealRequestPanel: React.FC<DealRequestPanelProps> = ({ listing, currentUser, onLoginClick }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [deal, setDeal] = useState<Deal | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const isSeller = currentUser?.id === listing.sellerUid;

  useEffect(() => {
    if (!currentUser || isSeller) { setDeal(null); return; }
    let cancelled = false;
    getMyDeal(listing.id, currentUser.id).then((found) => { if (!cancelled) setDeal(found); });
    return () => { cancelled = true; };
  }, [currentUser, isSeller, listing.id]);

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
      await requestDeal(listing.id);
      setDeal(await getMyDeal(listing.id, currentUser.id));
      showToast(t('deal_requested_toast'), 'success');
    } catch (error) {
      showToast(t(dealErrorKey(error)), 'error');
    } finally {
      setBusy(false);
    }
  };

  const status = deal?.status;
  const live = status === 'requested' || status === 'accepted' || status === 'completed';

  return (
    <div className="space-y-2">
      {live ? (
        <Link
          to="/deals"
          className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-surface-2 py-3.5 text-sm font-bold text-white"
        >
          <Handshake size={18} aria-hidden="true" /> {t(`deal_status_${status}`)}
        </Link>
      ) : listing.status !== 'active' ? null : (
        <button
          type="button"
          disabled={busy || deal === undefined}
          onClick={() => { void ask(); }}
          className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-emerald-600 py-3.5 text-sm font-bold text-white shadow-lg hover:bg-emerald-500 disabled:opacity-60"
        >
          <Handshake size={18} aria-hidden="true" />
          {busy ? t('state_loading') : t(status === 'cancelled' ? 'deal_request_again' : 'listing_want_buy')}
        </button>
      )}
      <p className="text-center text-xs text-ink-3">{t('deal_request_hint')}</p>
    </div>
  );
};

export default DealRequestPanel;
