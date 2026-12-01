import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { MARKETPLACE } from '../config/marketplace';
import type { TradeMessage, TradeThread } from '../types';

/**
 * Buyer ↔ seller threads. The first message opens the thread through the
 * startThread callable (daily cap for new accounts); later messages are
 * written directly and fanned out by onThreadMessageCreated.
 */

export const threadIdFor = (listingId: string, buyerUid: string): string => `${listingId}_${buyerUid}`;

const asThread = (id: string, data: Record<string, unknown>): TradeThread =>
  ({ id, unread: {}, ...data }) as TradeThread;

export const cleanMessage = (body: string): string => body.replace(/\r\n/g, '\n').trim();

export const messageFits = (body: string): boolean => {
  const clean = cleanMessage(body);
  return clean.length > 0 && clean.length <= MARKETPLACE.messageMax;
};

export const startThread = async (listingId: string, body: string): Promise<{ threadId: string; created: boolean }> => {
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<{ listingId: string; body: string }, { threadId: string; created: boolean }>('startThread');
  return (await call({ listingId, body: cleanMessage(body) })).data;
};

export const sendMessage = async (threadId: string, senderUid: string, body: string): Promise<void> => {
  await addDoc(collection(db, 'threads', threadId, 'messages'), {
    senderUid,
    body: cleanMessage(body),
    createdAt: serverTimestamp(),
  });
};

/** Clears the caller's own unread counter (the only thread field a client may write). */
export const markThreadRead = (threadId: string, uid: string): Promise<void> =>
  updateDoc(doc(db, 'threads', threadId), { [`unread.${uid}`]: 0 });

export const watchMyThreads = (
  uid: string,
  onChange: (threads: TradeThread[]) => void,
  onError: () => void,
): Unsubscribe => onSnapshot(
  query(collection(db, 'threads'), where('participants', 'array-contains', uid), orderBy('lastMessageAt', 'desc'), limit(100)),
  (snap) => onChange(snap.docs.map((d) => asThread(d.id, d.data()))),
  onError,
);

export const watchThread = (
  threadId: string,
  onChange: (thread: TradeThread | null) => void,
  onError: () => void,
): Unsubscribe => onSnapshot(
  doc(db, 'threads', threadId),
  (snap) => onChange(snap.exists() ? asThread(snap.id, snap.data()) : null),
  onError,
);

export const watchMessages = (
  threadId: string,
  onChange: (messages: TradeMessage[]) => void,
  onError: () => void,
): Unsubscribe => onSnapshot(
  query(collection(db, 'threads', threadId, 'messages'), orderBy('createdAt', 'asc'), limit(500)),
  (snap) => onChange(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as TradeMessage)),
  onError,
);

export const unreadTotal = (threads: readonly TradeThread[], uid: string): number =>
  threads.reduce((sum, t) => sum + (Number(t.unread?.[uid]) || 0), 0);

export const threadErrorKey = (error: unknown): string => {
  switch ((error as { details?: { reason?: string } })?.details?.reason) {
    case 'thread-limit': return 'thread_err_limit';
    case 'restricted': return 'thread_err_restricted';
    case 'own-listing': return 'thread_err_own';
    case 'listing-unavailable': return 'thread_err_unavailable';
    case 'bad-body': return 'thread_err_body';
    default: return 'thread_err_generic';
  }
};
