import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { serverTimestamp } from 'firebase/firestore';
import { createRulesEnv, seed } from './rulesEnv';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const mod = () => env.authenticatedContext('mod', { moderator: true }).firestore();
const listing = (status: string, extra: Record<string, unknown> = {}) => ({
  sellerUid: 'seller', title: 'Goggles', status, price: 100, category: 'goggles', photos: ['https://x/1.webp'], ...extra,
});

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    'config/marketplace': { reviewed: true, version: 1 },
    'listings/active': listing('active'),
    'listings/draft': listing('draft'),
    'listings/removed': listing('removed'),
    'listings/pending': listing('pending-review', { moderation: { reason: 'restricted-category', flags: [] } }),
  });
});

describe('listings', () => {
  it('live listings are public; drafts and removed ones only the seller and moderators', async () => {
    await assertSucceeds(anon().doc('listings/active').get());
    await assertFails(anon().doc('listings/draft').get());
    await assertSucceeds(as('seller').doc('listings/draft').get());
    await assertSucceeds(mod().doc('listings/removed').get());
    await assertSucceeds(anon().collection('listings').where('status', '==', 'active').get());
    await assertFails(anon().collection('listings').get());
    await assertSucceeds(as('seller').collection('listings').where('sellerUid', '==', 'seller').get());
  });

  it('no client writes a listing — not even the seller, not even with the marketplace open', async () => {
    await assertFails(as('seller').collection('listings').add(listing('active')));
    await assertFails(as('seller').doc('listings/draft').update({ status: 'active' }));
    await assertFails(as('seller').doc('listings/active').update({ price: 1 }));
    await assertFails(as('seller').doc('listings/active').delete());
  });

  it('a listing waiting for moderation is hidden from the public; seller and moderators see it', async () => {
    await assertFails(anon().doc('listings/pending').get());
    await assertFails(as('stranger').doc('listings/pending').get());
    await assertSucceeds(as('seller').doc('listings/pending').get());
    await assertSucceeds(mod().collection('listings').where('status', '==', 'pending-review').get());
    await assertFails(as('stranger').collection('listings').where('status', '==', 'pending-review').get());
  });

  // The policy (declaration + version, domestic region, the gate) is enforced
  // in saveListing/listingAction (functions.listings.test.ts). The rules make
  // that the ONLY path: no client field write gets past them.
  it.each([
    ['a listing with a valid declaration, region and the marketplace open', () => as('seller').collection('listings').add(
      listing('draft', { region: 'tbilisi', declaration: { policyVersion: 1 } }))],
    ['status active over a server-set pending-review', () => as('seller').doc('listings/pending').update({ status: 'active' })],
    ['its own moderation field', () => as('seller').doc('listings/active').update({ moderation: { reason: 'reports', flags: [] } })],
    ['clearing moderation on a pending listing', () => as('seller').doc('listings/pending').update({ moderation: null })],
    ['a declaration', () => as('seller').doc('listings/draft').update({ declaration: { policyVersion: 1 } })],
    ['a region outside the enum', () => as('seller').doc('listings/draft').update({ region: 'outside-georgia' })],
  ])('the client cannot write %s', async (_l, write) => {
    await assertFails(write());
  });

  it('config/marketplace is readable and never client-writable', async () => {
    await assertSucceeds(anon().doc('config/marketplace').get());
    await assertFails(as('seller').doc('config/marketplace').set({ reviewed: true, version: 1 }));
  });
});

describe('Storage: listing photos', () => {
  const store = (uid: string | null) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).storage();
  const put = (ref: { put: (d: Uint8Array, m: object) => PromiseLike<unknown> }, size: number, contentType: string) =>
    Promise.resolve(ref.put(new Uint8Array(size), { contentType }));

  beforeEach(async () => { await env.clearStorage(); });

  it('the seller drops an image into their private inbox, which nobody can read', async () => {
    await assertSucceeds(put(store('seller').ref('listing-uploads/seller/l1/a.jpg'), 1024, 'image/jpeg'));
    await assertFails(store('seller').ref('listing-uploads/seller/l1/a.jpg').getMetadata());
    await assertFails(store(null).ref('listing-uploads/seller/l1/a.jpg').getMetadata());
  });

  it.each([
    ["someone else's inbox", 'mallory', 'listing-uploads/seller/l1/a.jpg', 1024, 'image/jpeg'],
    ['a non-image', 'seller', 'listing-uploads/seller/l1/a.html', 1024, 'text/html'],
    ['over 15 MB', 'seller', 'listing-uploads/seller/l1/a.jpg', 15 * 1024 * 1024 + 1, 'image/jpeg'],
    ['straight into the public folder', 'seller', 'listings/seller/l1/a.webp', 1024, 'image/webp'],
  ])('refuses %s', async (_l, uid, path, size, type) => {
    await assertFails(put(store(uid).ref(path), size, type));
  });
});

describe('threads', () => {
  const thread = { listingId: 'active', buyerUid: 'buyer', sellerUid: 'seller', participants: ['buyer', 'seller'], unread: { buyer: 2, seller: 3 } };
  beforeEach(async () => {
    await seed(env, {
      'users/bad': { id: 'bad', restricted: true },
      'threads/t1': thread,
      'threads/t2': { ...thread, buyerUid: 'bad', participants: ['bad', 'seller'], unread: { bad: 0, seller: 0 } },
      'threads/t1/messages/m1': { senderUid: 'buyer', body: 'hi' },
    });
  });
  const msg = (senderUid: string, extra: Record<string, unknown> = {}) => ({ senderUid, body: 'Is it available?', createdAt: serverTimestamp(), ...extra });

  it("only the two participants read a thread and its messages", async () => {
    await assertSucceeds(as('buyer').doc('threads/t1').get());
    await assertSucceeds(as('seller').doc('threads/t1/messages/m1').get());
    await assertFails(as('stranger').doc('threads/t1').get());
    await assertFails(as('stranger').doc('threads/t1/messages/m1').get());
    await assertFails(as('stranger').collection('threads').where('participants', 'array-contains', 'buyer').get());
    await assertSucceeds(as('buyer').collection('threads').where('participants', 'array-contains', 'buyer').get());
  });

  it('participants write messages as themselves; nobody else, no extra fields, ≤2000 chars', async () => {
    await assertSucceeds(as('seller').collection('threads/t1/messages').add(msg('seller')));
    await assertFails(as('stranger').collection('threads/t1/messages').add(msg('stranger')));
    await assertFails(as('buyer').collection('threads/t1/messages').add(msg('seller')));
    await assertFails(as('buyer').collection('threads/t1/messages').add(msg('buyer', { fanout: true })));
    await assertFails(as('buyer').collection('threads/t1/messages').add(msg('buyer', { body: 'x'.repeat(2001) })));
    await assertFails(as('bad').collection('threads/t2/messages').add(msg('bad')));
  });

  it('a participant clears only their own unread counter', async () => {
    await assertSucceeds(as('buyer').doc('threads/t1').update({ 'unread.buyer': 0 }));
    await assertFails(as('buyer').doc('threads/t1').update({ 'unread.seller': 0 }));
    await assertFails(as('buyer').doc('threads/t1').update({ 'unread.buyer': 5 }));
    await assertFails(as('buyer').doc('threads/t1').update({ lastMessagePreview: 'x' }));
    await assertFails(as('buyer').collection('threads').add(thread));
  });
});
