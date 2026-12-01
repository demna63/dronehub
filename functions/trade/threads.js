/**
 * Buyer ↔ seller threads. One thread per listing and buyer
 * (threads/{listingId}_{buyerUid}); only its two participants read or write it.
 *
 * - startThread (callable): the first message. Enforces the per-trust daily
 *   cap on NEW threads (trust 0: 5/day), restricted accounts, own listing.
 * - Later messages are written by the participants directly (rules), and
 *   onThreadMessageCreated fans them out: lastMessageAt, preview and the
 *   other side's unread +1 — once per message (`fanout` marker).
 */
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { trustLevelOf } = require('../reputation/core');
const { MARKET, newThreadLimit, fail } = require('./policy');

const DAY = 86_400_000;
const PREVIEW = 120;
const TX = { maxAttempts: 15 };

const cleanBody = (body) => {
  const s = typeof body === 'string' ? body.replace(/\r\n/g, '\n').trim() : '';
  if (!s || s.length > MARKET.messageMax) throw fail('invalid-argument', 'bad-body');
  return s;
};

const startThread = (db, { uid, listingId, body, nowMs }) => db.runTransaction(async (tx) => {
  const now = nowMs ?? Date.now();
  const text = cleanBody(body);
  if (typeof listingId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(listingId)) throw fail('invalid-argument', 'bad-listingId');
  const threadId = `${listingId}_${uid}`;
  const threadRef = db.doc(`threads/${threadId}`);
  const [listing, user, thread] = await Promise.all([
    tx.get(db.doc(`listings/${listingId}`)), tx.get(db.doc(`users/${uid}`)), tx.get(threadRef),
  ]);
  if (!listing.exists || !['active', 'reserved'].includes(listing.get('status'))) throw fail('failed-precondition', 'listing-unavailable');
  const sellerUid = listing.get('sellerUid');
  if (sellerUid === uid) throw fail('failed-precondition', 'own-listing');
  if (!user.exists) throw fail('failed-precondition', 'no-profile');
  if (user.get('restricted') === true) throw fail('permission-denied', 'restricted');

  const ts = Timestamp.fromMillis(now);
  if (!thread.exists) {
    const since = Timestamp.fromMillis(now - DAY);
    const recent = await tx.get(db.collection('threads').where('buyerUid', '==', uid).where('createdAt', '>=', since));
    if (recent.size >= newThreadLimit(trustLevelOf(user.data()))) throw fail('resource-exhausted', 'thread-limit');
    tx.create(threadRef, {
      listingId, listingTitle: String(listing.get('title') || '').slice(0, 120), buyerUid: uid, sellerUid,
      participants: [uid, sellerUid], createdAt: ts, lastMessageAt: ts,
      lastMessagePreview: text.slice(0, PREVIEW), lastSenderUid: uid, unread: { [uid]: 0, [sellerUid]: 1 },
    });
  } else {
    tx.update(threadRef, {
      lastMessageAt: ts, lastMessagePreview: text.slice(0, PREVIEW), lastSenderUid: uid,
      [`unread.${sellerUid}`]: FieldValue.increment(1),
    });
  }
  // Written here with its fan-out already applied, so the trigger skips it.
  tx.create(threadRef.collection('messages').doc(), { senderUid: uid, body: text, createdAt: ts, fanout: true });
  return { threadId, created: !thread.exists };
}, TX);

/** Fan-out for a message a participant wrote directly. Idempotent. */
const fanOutMessage = (db, { threadId, messageId }) => db.runTransaction(async (tx) => {
  const threadRef = db.doc(`threads/${threadId}`);
  const msgRef = threadRef.collection('messages').doc(messageId);
  const [thread, msg] = await Promise.all([tx.get(threadRef), tx.get(msgRef)]);
  if (!thread.exists || !msg.exists) return 'missing';
  if (msg.get('fanout') === true) return 'already';
  const sender = msg.get('senderUid');
  const other = (thread.get('participants') || []).find((p) => p !== sender);
  tx.update(msgRef, { fanout: true });
  tx.update(threadRef, {
    lastMessageAt: msg.get('createdAt') || FieldValue.serverTimestamp(),
    lastMessagePreview: String(msg.get('body') || '').slice(0, PREVIEW),
    lastSenderUid: sender,
    ...(other ? { [`unread.${other}`]: FieldValue.increment(1) } : {}),
  });
  return 'fanned-out';
}, TX);

module.exports = { startThread, fanOutMessage };
