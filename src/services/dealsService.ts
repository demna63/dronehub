import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Deal, DealStatus, PrivateContact } from '../types';

/**
 * TRADE: deals, reviews and private contact.
 *
 * Deal transitions are callables (dealAction); the client writes only its own
 * review once the deal is completed, and its own private contact. Counting
 * and contact access are the server's (functions/reputation/trade.js).
 */

export const dealIdFor = (listingId: string, buyerUid: string): string => `${listingId}_${buyerUid}`;

export const roleIn = (deal: Pick<Deal, 'buyerUid'>, uid: string): 'buyer' | 'seller' =>
  deal.buyerUid === uid ? 'buyer' : 'seller';

export const counterpartOf = (deal: Pick<Deal, 'buyerUid' | 'sellerUid'>, uid: string): string =>
  deal.buyerUid === uid ? deal.sellerUid : deal.buyerUid;

const asDeal = (id: string, data: Record<string, unknown>): Deal => ({ id, ...data }) as Deal;

/** The caller's deal on a listing, if any. Only a party can read it, so a miss is null. */
export const getMyDeal = async (listingId: string, buyerUid: string): Promise<Deal | null> => {
  const snap = await getDoc(doc(db, 'deals', dealIdFor(listingId, buyerUid))).catch(() => null);
  return snap?.exists() ? asDeal(snap.id, snap.data()) : null;
};

export const listMyDeals = async (uid: string): Promise<Deal[]> => {
  const snap = await getDocs(query(collection(db, 'deals'), where('participants', 'array-contains', uid)));
  return snap.docs.map((d) => asDeal(d.id, d.data()));
};

export type DealActionName = 'request' | 'accept' | 'decline' | 'cancel' | 'confirm';

export interface DealActionResult { dealId: string; status: DealStatus; listingStatus: string }

/**
 * Every deal transition goes through the dealAction callable, which applies
 * the state machine (functions/trade/dealMachine.js) to the deal and its
 * listing in one transaction. `request` takes the listing id; the rest the deal id.
 */
export const dealAction = async (action: DealActionName, target: { listingId?: string; dealId?: string }): Promise<DealActionResult> => {
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<{ action: string; listingId?: string; dealId?: string }, DealActionResult>('dealAction');
  return (await call({ action, ...target })).data;
};

export const requestDeal = (listingId: string) => dealAction('request', { listingId });
export const acceptDeal = (dealId: string) => dealAction('accept', { dealId });
export const declineDeal = (dealId: string) => dealAction('decline', { dealId });
export const cancelDeal = (dealId: string) => dealAction('cancel', { dealId });
export const confirmDeal = (dealId: string) => dealAction('confirm', { dealId });

/** Translation key for a refused transition (the server sends a machine reason). */
export const dealErrorKey = (error: unknown): string => {
  const reason = (error as { details?: { reason?: string } })?.details?.reason;
  switch (reason) {
    case 'listing-reserved': return 'deal_err_reserved';
    case 'listing-unavailable': return 'deal_err_unavailable';
    case 'own-listing': return 'deal_err_own';
    case 'restricted': return 'deal_err_restricted';
    case 'already-confirmed': return 'deal_err_already_confirmed';
    default: return 'deal_action_failed';
  }
};

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export const reviewIdFor = (dealId: string, authorUid: string): string => `${dealId}_${authorUid}`;

export const hasReviewed = async (dealId: string, authorUid: string): Promise<boolean> => {
  const snap = await getDoc(doc(db, 'reviews', reviewIdFor(dealId, authorUid))).catch(() => null);
  return Boolean(snap?.exists());
};

export const submitReview = (deal: Deal, authorUid: string, rating: number, body: string): Promise<void> =>
  setDoc(doc(db, 'reviews', reviewIdFor(deal.id, authorUid)), {
    dealId: deal.id,
    authorUid,
    subjectUid: counterpartOf(deal, authorUid),
    rating,
    body: body.trim(),
    createdAt: serverTimestamp(),
  });

// ---------------------------------------------------------------------------
// Private contact
// ---------------------------------------------------------------------------

/** Someone's contact — readable by its owner, or by a party to a live deal. */
export const getContact = async (uid: string): Promise<PrivateContact | null> => {
  const snap = await getDoc(doc(db, 'users', uid, 'private', 'contact')).catch(() => null);
  if (!snap?.exists()) return null;
  return { phone: String(snap.get('phone') ?? ''), telegram: String(snap.get('telegram') ?? '') };
};

export const saveMyContact = (uid: string, contact: PrivateContact): Promise<void> =>
  setDoc(doc(db, 'users', uid, 'private', 'contact'), {
    phone: (contact.phone ?? '').trim().slice(0, 32),
    telegram: (contact.telegram ?? '').trim().slice(0, 64),
    updatedAt: serverTimestamp(),
  });
