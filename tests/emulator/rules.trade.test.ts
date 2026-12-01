import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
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
    'config/marketplace': { listingsEnabled: true },
    'listings/active': listing('active'),
    'listings/draft': listing('draft'),
    'listings/removed': listing('removed'),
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

  it('config/marketplace is readable and never client-writable', async () => {
    await assertSucceeds(anon().doc('config/marketplace').get());
    await assertFails(as('seller').doc('config/marketplace').set({ listingsEnabled: true }));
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
