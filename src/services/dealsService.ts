import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Deal, PrivateContact } from '../types';

/**
 * TRADE: deals, reviews and private contact.
 *
 * The client writes only what firestore.rules allows a party to write: open a
 * request, accept / decline / cancel, confirm its OWN half, review once both
 * have confirmed. Completion, counting and contact access are the server's
 * (functions/reputation/trade.js).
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

/** Ask the seller for contact; reopens a cancelled request with confirmations reset. */
export const requestDeal = async (listingId: string, sellerUid: string, buyerUid: string): Promise<void> => {
  const ref = doc(db, 'deals', dealIdFor(listingId, buyerUid));
  const existing = await getDoc(ref).catch(() => null);
  if (existing?.exists()) {
    await updateDoc(ref, {
      status: 'requested',
      confirmedBy: { buyer: false, seller: false },
      updatedAt: serverTimestamp(),
    });
    return;
  }
  await setDoc(ref, {
    listingId,
    buyerUid,
    sellerUid,
    participants: [buyerUid, sellerUid],
    status: 'requested',
    confirmedBy: { buyer: false, seller: false },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
};

export const setDealStatus = (dealId: string, status: 'active' | 'cancelled'): Promise<void> =>
  updateDoc(doc(db, 'deals', dealId), { status, updatedAt: serverTimestamp() });

/** Confirm the caller's own half. The other half is sent unchanged — the rules check that. */
export const confirmMyHalf = (deal: Deal, uid: string): Promise<void> => {
  const role = roleIn(deal, uid);
  return updateDoc(doc(db, 'deals', deal.id), {
    confirmedBy: { ...deal.confirmedBy, [role]: true },
    updatedAt: serverTimestamp(),
  });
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
