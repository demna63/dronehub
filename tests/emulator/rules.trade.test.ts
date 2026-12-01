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
