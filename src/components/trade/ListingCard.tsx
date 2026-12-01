import React from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../contexts/useLanguage';
import type { Listing } from '../../types';
import { CARD, categoryKey, conditionKey, formatGel, regionKey, statusKey } from './tradeUi';

/** One listing in a grid. Text is rendered as text — React escapes it. */
const ListingCard: React.FC<{ listing: Listing; showStatus?: boolean }> = ({ listing, showStatus = false }) => {
  const { t, language } = useLanguage();
  const cover = listing.photos[0];
  return (
    <Link
      to={`/market/listing/${listing.id}`}
      className={`${CARD} group flex w-full flex-col overflow-hidden transition-colors hover:border-white/20`}
    >
      <div className="relative aspect-[4/3] bg-surface-2">
        {cover ? (
          <img src={cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full items-center justify-center text-xs text-ink-3">{t('listing_no_photo')}</span>
        )}
        {(showStatus || listing.status === 'reserved') && listing.status !== 'active' && (
          <span className="absolute left-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs font-bold text-white">{t(statusKey(listing.status))}</span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3.5">
        <p className="text-base font-extrabold tabular-nums text-ink">
          {formatGel(listing.price, language)}
          {listing.negotiable && <span className="ml-2 text-xs font-bold text-ink-3">{t('listing_negotiable')}</span>}
        </p>
        <h3 className="line-clamp-2 text-sm font-bold text-ink-2 group-hover:text-ink">{listing.title}</h3>
        <p className="mt-auto pt-1 text-xs text-ink-3">
          {[
            listing.condition && t(conditionKey(listing.condition)),
            listing.category && t(categoryKey(listing.category)),
            listing.region && t(regionKey(listing.region)),
          ].filter(Boolean).join(' · ')}
        </p>
      </div>
    </Link>
  );
};

export default ListingCard;
