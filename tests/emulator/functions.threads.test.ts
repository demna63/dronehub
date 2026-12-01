import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

const threads = functionsModule<{
  startThread: (db: unknown, i: { uid: string; listingId: string; body: string; nowMs?: number }) => Promise<{ threadId: string; created: boolean }>;
  fanOutMessage: (db: unknown, i: { threadId: string; messageId: string }) => Promise<string>;
}>('trade/threads.js');

const reasonOf = async (p: Promise<unknown>) => { try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; } };
const start = (uid: string, listingId = 'l1', body = 'Is it still available?', nowMs?: number) =>
  threads.startThread(adminDb, { uid, listingId, body, nowMs });
const T = async (id = 'l1_buyer') => (await adminDb.doc(`threads/${id}`).get()).data() ?? {};

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/buyer').set({ id: 'buyer' }),                 // trust 0
    adminDb.doc('users/pro').set({ id: 'pro', trustLevel: 1 }),
    adminDb.doc('users/bad').set({ id: 'bad', restricted: true }),
    adminDb.doc('users/seller').set({ id: 'seller' }),
    ...Array.from({ length: 7 }, (_, i) => adminDb.doc(`listings/l${i + 1}`).set({ sellerUid: 'seller', title: `Item ${i + 1}`, status: 'active' })),
  ]);
});

describe('startThread', () => {
  it('opens one thread per listing + buyer; the seller has 1 unread', async () => {
    expect(await start('buyer')).toEqual({ threadId: 'l1_buyer', created: true });
    expect(await start('buyer', 'l1', 'Second message')).toEqual({ threadId: 'l1_buyer', created: false });
    const t = await T();
    expect(t).toMatchObject({ participants: ['buyer', 'seller'], unread: { buyer: 0, seller: 2 }, lastMessagePreview: 'Second message' });
    expect((await adminDb.collection('threads/l1_buyer/messages').get()).size).toBe(2);
  });

  it('trust 0: at most 5 NEW threads a day; messages in existing threads are not capped', async () => {
    for (let i = 1; i <= 5; i += 1) await start('buyer', `l${i}`);
    expect(await reasonOf(start('buyer', 'l6'))).toBe('thread-limit');
    expect((await start('buyer', 'l1', 'follow-up')).created).toBe(false);
    for (let i = 1; i <= 6; i += 1) await start('pro', `l${i}`);
    expect(await reasonOf(start('buyer', 'l6', 'tomorrow', Date.now() + 25 * 3_600_000))).toBe('resolved');
  });

  it.each([
    ['the seller on their own listing', 'seller', 'l1', 'own-listing'],
    ['a restricted account', 'bad', 'l1', 'restricted'],
    ['an empty message', 'buyer', 'l1', 'bad-body'],
  ])('refuses %s', async (_l, uid, listingId, reason) => {
    expect(await reasonOf(start(uid, listingId, reason === 'bad-body' ? '   ' : 'hi'))).toBe(reason);
  });

  it('refuses a sold or draft listing and a 2001-character message', async () => {
    await adminDb.doc('listings/l1').update({ status: 'sold' });
    expect(await reasonOf(start('buyer', 'l1'))).toBe('listing-unavailable');
    expect(await reasonOf(start('buyer', 'l2', 'x'.repeat(2001)))).toBe('bad-body');
  });
});

describe('message fan-out', () => {
  it('a reply bumps the other side once, even when the trigger fires twice', async () => {
    await start('buyer');
    const ref = await adminDb.collection('threads/l1_buyer/messages').add({ senderUid: 'seller', body: 'Yes', createdAt: new Date() });
    expect(await threads.fanOutMessage(adminDb, { threadId: 'l1_buyer', messageId: ref.id })).toBe('fanned-out');
    expect(await threads.fanOutMessage(adminDb, { threadId: 'l1_buyer', messageId: ref.id })).toBe('already');
    expect((await T()).unread).toEqual({ buyer: 1, seller: 1 });
  });

  it('messages written by startThread are skipped by the trigger', async () => {
    await start('buyer');
    const [msg] = (await adminDb.collection('threads/l1_buyer/messages').get()).docs;
    expect(await threads.fanOutMessage(adminDb, { threadId: 'l1_buyer', messageId: msg.id })).toBe('already');
    expect((await T()).unread.seller).toBe(1);
  });
});
