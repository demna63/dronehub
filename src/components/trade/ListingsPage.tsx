import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import PageHeader from '../PageHeader';
import ListingCard from './ListingCard';
import { useLanguage } from '../../contexts/useLanguage';
import { useInfiniteScroll } from '../../hooks/useInfiniteScroll';
import { LISTING_CATEGORIES } from '../../contracts/listingCategories';
import { MARKETPLACE } from '../../config/marketplace';
import { LISTING_REGIONS } from '../../config/marketplaceReview';
import { isMarketplaceOpen } from '../../config/marketplace-policy';
import { effectiveSort, fetchListingsPage, type ListingFilters, type ListingSort } from '../../services/listingsService';
import type { Listing, User } from '../../types';
import { BTN_OUTLINE, BTN_PRIMARY, FIELD, LABEL, categoryKey, conditionKey, regionKey } from './tradeUi';

interface ListingsPageProps {
  currentUser: User | null;
  onLoginRequest: () => void;
}

const SORTS: readonly ListingSort[] = ['newest', 'price-asc', 'price-desc'];
const GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

const intOrUndefined = (v: string | null): number | undefined => {
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
};

/**
 * Classifieds list. Filters live in the URL (shareable, back-button safe);
 * the category also has its own path, /market/category/:id. Cursor-paged.
 */
const ListingsPage: React.FC<ListingsPageProps> = ({ currentUser, onLoginRequest }) => {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const { categoryId } = useParams<{ categoryId: string }>();
  const [params, setParams] = useSearchParams();

  const filters: ListingFilters = useMemo(() => ({
    category: categoryId && (LISTING_CATEGORIES as readonly string[]).includes(categoryId) ? categoryId : undefined,
    condition: MARKETPLACE.conditions.includes(params.get('condition') ?? '') ? params.get('condition') ?? undefined : undefined,
    region: LISTING_REGIONS.includes(params.get('region') ?? '') ? params.get('region') ?? undefined : undefined,
    minPrice: intOrUndefined(params.get('min')),
    maxPrice: intOrUndefined(params.get('max')),
    trustedOnly: params.get('trusted') === '1',
    sort: (SORTS as readonly string[]).includes(params.get('sort') ?? '') ? params.get('sort') as ListingSort : 'newest',
  }), [categoryId, params]);
  const filterKey = JSON.stringify(filters);

  const [items, setItems] = useState<Listing[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async (reset: boolean) => {
    const gen = reset ? ++generation.current : generation.current;
    setLoading(true);
    setError(false);
    try {
      const page = await fetchListingsPage(filters, reset ? null : cursor);
      if (gen !== generation.current) return;
      setItems((prev) => (reset ? page.items : [...prev, ...page.items]));
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } catch {
      if (gen === generation.current) setError(true);
    } finally {
      if (gen === generation.current) setLoading(false);
    }
    // `filters` is captured through filterKey; cursor only matters for "more".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, cursor]);

  useEffect(() => { void load(true); }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const sentinelRef = useInfiniteScroll<HTMLDivElement>({ hasMore, isLoading: loading, onLoadMore: () => { void load(false); } });

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null || value === '') next.delete(key); else next.set(key, value);
    setParams(next, { replace: true });
  };
  const setCategory = (id: string) => {
    const qs = params.toString();
    navigate(`${id ? `/market/category/${id}` : '/market'}${qs ? `?${qs}` : ''}`, { replace: true });
  };

  const priceRange = filters.minPrice !== undefined || filters.maxPrice !== undefined;
  const open = isMarketplaceOpen();

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('route_market')}
        subtitle={t('market_subtitle')}
        action={(
          <div className="flex gap-2">
            {currentUser && <Link to="/market/mine" className={BTN_OUTLINE}>{t('listing_my')}</Link>}
            {open && (
              currentUser
                ? <Link to="/market/new" className={BTN_PRIMARY}>{t('market_add_listing')}</Link>
                : <button type="button" onClick={onLoginRequest} className={BTN_PRIMARY}>{t('market_add_listing')}</button>
            )}
          </div>
        )}
      />

      {!open && <p className="rounded-xl border border-white/10 bg-surface-2 p-3 text-sm text-ink-2">{t('listing_closed_notice')}</p>}

      <Link to="/marketplace/rules" className="-mt-2 self-start text-xs font-bold text-accent hover:underline">{t('policy_rules_link')}</Link>

      <form role="search" aria-label={t('listing_filters')} onSubmit={(e) => e.preventDefault()}
        className="grid grid-cols-2 gap-3 rounded-2xl border border-line bg-surface p-4 md:grid-cols-4 xl:grid-cols-7">
        <label className="col-span-2 md:col-span-1">
          <span className={LABEL}>{t('listing_category')}</span>
          <select className={FIELD} value={filters.category ?? ''} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t('listing_all')}</option>
            {LISTING_CATEGORIES.map((c) => <option key={c} value={c}>{t(categoryKey(c))}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('listing_condition')}</span>
          <select className={FIELD} value={filters.condition ?? ''} onChange={(e) => setParam('condition', e.target.value)}>
            <option value="">{t('listing_all')}</option>
            {MARKETPLACE.conditions.map((c) => <option key={c} value={c}>{t(conditionKey(c))}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('listing_region')}</span>
          <select className={FIELD} value={filters.region ?? ''} onChange={(e) => setParam('region', e.target.value)}>
            <option value="">{t('listing_all')}</option>
            {LISTING_REGIONS.map((r) => <option key={r} value={r}>{t(regionKey(r))}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('listing_price_min')}</span>
          <input className={FIELD} type="number" inputMode="numeric" min={0} step={1} defaultValue={filters.minPrice ?? ''}
            onBlur={(e) => setParam('min', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setParam('min', e.currentTarget.value); }} />
        </label>
        <label>
          <span className={LABEL}>{t('listing_price_max')}</span>
          <input className={FIELD} type="number" inputMode="numeric" min={0} step={1} defaultValue={filters.maxPrice ?? ''}
            onBlur={(e) => setParam('max', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setParam('max', e.currentTarget.value); }} />
        </label>
        <label>
          <span className={LABEL}>{t('listing_sort')}</span>
          <select className={FIELD} value={effectiveSort(filters)} onChange={(e) => setParam('sort', e.target.value === 'newest' ? null : e.target.value)}>
            {SORTS.map((s) => <option key={s} value={s} disabled={priceRange && s === 'newest'}>{t(`listing_sort_${s.replace('-', '_')}`)}</option>)}
          </select>
        </label>
        <label className="col-span-2 flex items-center gap-2 self-end pb-2 text-sm text-ink-2 md:col-span-1">
          <input type="checkbox" checked={filters.trustedOnly ?? false} onChange={(e) => setParam('trusted', e.target.checked ? '1' : null)} />
          {t('listing_trusted_only')}
        </label>
      </form>
      {priceRange && <p className="-mt-3 text-xs text-ink-3">{t('listing_price_sort_hint')}</p>}

      {error && (
        <div className="rounded-2xl border border-bad/30 bg-surface px-6 py-8 text-center">
          <p className="mb-3 text-sm font-bold text-bad">{t('listing_load_failed')}</p>
          <button type="button" onClick={() => { void load(items.length === 0); }} className={BTN_OUTLINE}>{t('action_retry')}</button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className={GRID} aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[4/5] rounded-2xl border border-line bg-surface" />)}
        </div>
      ) : items.length > 0 ? (
        <ul className={GRID}>
          {items.map((l) => <li key={l.id} className="flex"><ListingCard listing={l} /></li>)}
        </ul>
      ) : !error ? (
        <p className="rounded-2xl border border-line bg-surface px-6 py-10 text-center text-sm text-ink-3">{t('listing_empty')}</p>
      ) : null}

      {hasMore && <div ref={sentinelRef} aria-hidden="true" className="h-px" />}
      {hasMore && (
        <button type="button" onClick={() => { void load(false); }} disabled={loading} className={`${BTN_OUTLINE} self-center`}>
          {loading ? t('state_loading') : t('action_load_more')}
        </button>
      )}
    </div>
  );
};

export default ListingsPage;
