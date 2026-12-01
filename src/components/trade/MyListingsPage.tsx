import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../PageHeader';
import ListingCard from './ListingCard';
import { useLanguage } from '../../contexts/useLanguage';
import { isMarketplaceOpen } from '../../config/marketplace-policy';
import { activeListingLimit } from '../../config/marketplace';
import { listMyListings } from '../../services/listingsService';
import type { Listing, ListingStatus, User } from '../../types';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, statusKey } from './tradeUi';

interface MyListingsPageProps {
  currentUser: User | null;
  authPending?: boolean;
  onLoginRequest: () => void;
}

const ORDER: readonly ListingStatus[] = ['pending-review', 'active', 'reserved', 'draft', 'expired', 'sold', 'removed'];

/** "My listings": every status, grouped, with the live-listing allowance. */
const MyListingsPage: React.FC<MyListingsPageProps> = ({ currentUser, authPending, onLoginRequest }) => {
  const { t } = useLanguage();
  const [items, setItems] = useState<Listing[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!currentUser) return undefined;
    let cancelled = false;
    listMyListings(currentUser.id)
      .then((l) => { if (!cancelled) setItems(l); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [currentUser]);

  if (authPending) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (!currentUser) {
    return (
      <div className={`${CARD} p-8 text-center`}>
        <p className="text-sm text-ink-2">{t('listing_sign_in')}</p>
        <button type="button" className={`${BTN_PRIMARY} mt-4`} onClick={onLoginRequest}>{t('action_sign_in')}</button>
      </div>
    );
  }

  const live = (items ?? []).filter((l) => l.status === 'active' || l.status === 'reserved' || l.status === 'pending-review').length;
  const limit = activeListingLimit(typeof currentUser.trustLevel === 'number' ? currentUser.trustLevel : 0);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('listing_my')}
        subtitle={t('listing_my_allowance', { live, limit })}
        action={(
          <div className="flex gap-2">
            <Link to="/deals" className={BTN_OUTLINE}>{t('nav_deals')}</Link>
            {isMarketplaceOpen() && <Link to="/market/new" className={BTN_PRIMARY}>{t('market_add_listing')}</Link>}
          </div>
        )}
      />
      {error && <p className="text-sm text-bad">{t('listing_load_failed')}</p>}
      {items !== null && items.length === 0 && <p className={`${CARD} p-8 text-center text-sm text-ink-3`}>{t('listing_my_empty')}</p>}
      {ORDER.map((status) => {
        const group = (items ?? []).filter((l) => l.status === status);
        if (group.length === 0) return null;
        return (
          <section key={status} aria-labelledby={`mine-${status}`}>
            <h2 id={`mine-${status}`} className="mb-2 text-sm font-extrabold text-ink-2">{t(statusKey(status))} · {group.length}</h2>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {group.map((l) => <li key={l.id} className="flex"><ListingCard listing={l} showStatus /></li>)}
            </ul>
          </section>
        );
      })}
    </div>
  );
};

export default MyListingsPage;
