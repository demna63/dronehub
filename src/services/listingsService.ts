import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { MARKETPLACE } from '../config/marketplace';
import type { Listing, ListingFields, ListingStatus } from '../types';

/**
 * TRADE listings. Reads are direct (rules: public while active/reserved/sold,
 * otherwise seller/moderator only); every write is a callable in
 * functions/trade/listings.js, photos go through the server image pipeline.
 */

const LISTINGS = 'listings';
export const PAGE_SIZE = 24;

const asListing = (id: string, data: Record<string, unknown>): Listing =>
  ({ id, photos: [], ...data }) as unknown as Listing;

export type ListingSort = 'newest' | 'price-asc' | 'price-desc';

export interface ListingFilters {
  category?: string;
  condition?: string;
  region?: string;
  minPrice?: number;
  maxPrice?: number;
  trustedOnly?: boolean;
  sort: ListingSort;
}

/**
 * A price range is an inequality on `price`, and Firestore requires the first
 * orderBy to be that field — so a range always sorts by price (cheapest first
 * unless the user asked for the reverse). Each equality filter has its own
 * (field, sort) composite index; Firestore merges them for combinations.
 */
export const effectiveSort = (f: ListingFilters): ListingSort =>
  (f.minPrice !== undefined || f.maxPrice !== undefined) && f.sort === 'newest' ? 'price-asc' : f.sort;

export const listingQueryConstraints = (f: ListingFilters): QueryConstraint[] => {
  const c: QueryConstraint[] = [where('status', '==', 'active')];
  if (f.category) c.push(where('category', '==', f.category));
  if (f.condition) c.push(where('condition', '==', f.condition));
  if (f.region) c.push(where('region', '==', f.region));
  if (f.trustedOnly) c.push(where('sellerTrusted', '==', true));
  if (f.minPrice !== undefined) c.push(where('price', '>=', f.minPrice));
  if (f.maxPrice !== undefined) c.push(where('price', '<=', f.maxPrice));
  const sort = effectiveSort(f);
  if (sort === 'newest') c.push(orderBy('sortAt', 'desc'));
  else c.push(orderBy('price', sort === 'price-asc' ? 'asc' : 'desc'));
  return c;
};

export interface ListingPage {
  items: Listing[];
  cursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

/** One page of active listings; pass the previous page's cursor for the next. */
export const fetchListingsPage = async (f: ListingFilters, cursor: QueryDocumentSnapshot | null = null): Promise<ListingPage> => {
  const constraints = [...listingQueryConstraints(f), ...(cursor ? [startAfter(cursor)] : []), limit(PAGE_SIZE + 1)];
  const snap = await getDocs(query(collection(db, LISTINGS), ...constraints));
  const docs = snap.docs.slice(0, PAGE_SIZE);
  return {
    items: docs.map((d) => asListing(d.id, d.data())),
    cursor: docs.length > 0 ? docs[docs.length - 1] : null,
    hasMore: snap.docs.length > PAGE_SIZE,
  };
};

export const getListing = async (listingId: string): Promise<Listing | null> => {
  const snap = await getDoc(doc(db, LISTINGS, listingId)).catch(() => null);
  return snap?.exists() ? asListing(snap.id, snap.data()) : null;
};

/** Live view of one listing (the editor watches photos arrive from the pipeline). */
export const watchListing = (
  listingId: string,
  onChange: (listing: Listing | null) => void,
  onError: () => void,
): Unsubscribe => onSnapshot(
  doc(db, LISTINGS, listingId),
  (snap) => onChange(snap.exists() ? asListing(snap.id, snap.data()) : null),
  onError,
);

/** Moderators' queue: listings waiting for a decision (policy hit or reports), oldest first. */
export const listPendingListings = async (): Promise<Listing[]> => {
  const snap = await getDocs(query(collection(db, LISTINGS), where('status', '==', 'pending-review'), limit(100)));
  return snap.docs
    .map((d) => asListing(d.id, d.data()))
    .sort((a, b) => (toMillis(a.moderation?.createdAt) - toMillis(b.moderation?.createdAt)));
};

const toMillis = (v: unknown): number => (v && typeof (v as { toMillis?: () => number }).toMillis === 'function' ? (v as { toMillis: () => number }).toMillis() : 0);

export const listMyListings = async (uid: string): Promise<Listing[]> => {
  const snap = await getDocs(query(collection(db, LISTINGS), where('sellerUid', '==', uid), orderBy('updatedAt', 'desc'), limit(100)));
  return snap.docs.map((d) => asListing(d.id, d.data()));
};

// ---------------------------------------------------------------------------
// Callables
// ---------------------------------------------------------------------------

const callable = async <Req, Res>(name: string, data: Req): Promise<Res> => {
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<Req, Res>(name);
  return (await call(data)).data;
};

export interface SellerDeclaration { accepted: true; policyVersion: number }

/** Every save carries the seller's declaration for the policy version the seller was shown. */
export const saveListing = (fields: ListingFields, declaration: SellerDeclaration, listingId?: string) =>
  callable<{ listingId?: string; fields: ListingFields; declaration: SellerDeclaration }, { listingId: string; status: ListingStatus }>(
    'saveListing', { listingId, fields, declaration },
  );

export type ListingActionName = 'publish' | 'bump' | 'relist' | 'withdraw' | 'markSold' | 'remove';

export const listingAction = (listingId: string, action: ListingActionName) =>
  callable<{ listingId: string; action: ListingActionName }, { status: ListingStatus }>('listingAction', { listingId, action });

export const removeListingPhoto = (listingId: string, index: number) =>
  callable<{ listingId: string; index: number }, unknown>('removeListingPhoto', { listingId, index });

const safeName = (name: string) => name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-60) || 'photo';

/**
 * Puts a photo in the write-only inbox. The server strips EXIF/GPS, resizes it
 * to ≤1600 px WebP, appends it to the listing and deletes this original — the
 * photo shows up on the listing a few seconds later (watchListing).
 */
export const uploadListingPhoto = async (uid: string, listingId: string, file: File): Promise<void> => {
  if (!file.type.startsWith('image/')) throw new Error('not-image');
  if (file.size > MARKETPLACE.photo.uploadMaxMb * 1024 * 1024) throw new Error('too-large');
  const { uploadWithoutUrl } = await import('../lib/firebase/storage');
  await uploadWithoutUrl(`listing-uploads/${uid}/${listingId}/${Date.now()}_${safeName(file.name)}`, file, file.type);
};

/** Translation key for a refused listing call (the server sends a machine reason). */
export const listingErrorKey = (error: unknown): string => {
  const reason = (error as { details?: { reason?: string } })?.details?.reason ?? (error as Error)?.message;
  switch (reason) {
    case 'marketplace-closed': return 'listing_err_closed';
    case 'listing-limit': return 'listing_err_limit';
    case 'needs-photo': return 'listing_err_photo';
    case 'bump-too-soon': return 'listing_err_bump';
    case 'restricted': return 'listing_err_restricted';
    case 'category-not-allowed':
    case 'bad-category': return 'listing_err_category';
    case 'listing-reserved': return 'listing_err_reserved';
    case 'declaration-required': return 'listing_err_declaration';
    case 'declaration-outdated': return 'listing_err_declaration_outdated';
    case 'bad-title': return 'listing_err_title';
    case 'bad-price': return 'listing_err_price';
    case 'bad-region': return 'listing_err_region';
    case 'not-image': return 'listing_err_not_image';
    case 'too-large': return 'listing_err_too_large';
    default: return 'listing_err_generic';
  }
};
