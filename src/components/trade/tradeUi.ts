import { listingCategoryLabelKey } from '../../contracts/listingCategories';
import type { Language } from '../../utils/translations';

/** Shared classes and formatters for the TRADE screens. */
export const BTN = 'inline-flex h-10 items-center justify-center rounded-[10px] px-4 text-sm font-bold transition-colors disabled:opacity-50';
export const BTN_PRIMARY = `${BTN} bg-accent-fill text-white hover:bg-accent-fill-hover active:bg-accent-fill-active`;
export const BTN_OUTLINE = `${BTN} border border-white/10 text-ink-2 hover:bg-white/5`;
export const BTN_DANGER = `${BTN} border border-bad/40 text-bad hover:bg-bad/10`;
export const FIELD = 'h-10 w-full rounded-[10px] border border-white/10 bg-surface-2 px-3 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none';
export const LABEL = 'mb-1 block text-xs font-bold text-ink-2';
export const CARD = 'rounded-2xl border border-line bg-surface';

/** Whole GEL, grouped for the reader's language: "1 250 ₾". */
export const formatGel = (price: number, language: Language): string =>
  `${new Intl.NumberFormat(language === 'ka' ? 'ka-GE' : 'en-GB', { maximumFractionDigits: 0 }).format(price)} ₾`;

export const categoryKey = listingCategoryLabelKey;
export const conditionKey = (id: string): string => `listing_condition_${id}`;
export const regionKey = (id: string): string => `region_${id}`;
export const statusKey = (id: string): string => `listing_status_${id.replace(/-/g, '_')}`;
