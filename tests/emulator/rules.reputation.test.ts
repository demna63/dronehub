import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { serverTimestamp } from 'firebase/firestore';
import { createRulesEnv, seed } from './rulesEnv';

let env: RulesTestEnvironment;

beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const moderator = (uid: string) => env.authenticatedContext(uid, { moderator: true }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

const profile = (uid: string, extra: Record<string, unknown> = {}) => ({
  id: uid, name: uid, avatar: '', reputation: 0, isAdmin: false, role: 'pilot',
  bio: '', location: '', gear: [], ...extra,
});

const listing = (authorId: string) => ({
  authorId, title: 'Mavic 3', content: 'used', category: 'marketplace',
  telemetryScore: 50, telemetry: { utility: 0, skill: 0, vision: 0, count: 0 },
  // What the app writes; the posts create rule pins it to request.time.
  createdAt: serverTimestamp(),
});

// =============================================================================
describe('users: server-owned reputation fields', () => {
  beforeEach(async () => { await seed(env, { 'users/alice': profile('alice') }); });

  it.each([
    ['stats', { fly: { checkIns: 99 } }],
    ['stats.learn (dotted)', null],
    ['trustLevel', 3],
    ['restricted', false],
    ['restrictedReason', ''],
    ['phoneVerified', true],
  ])('the owner cannot write %s', async (field, value) => {
    const db = as('alice');
    const write = field === 'stats.learn (dotted)'
      ? db.doc('users/alice').update({ 'stats.learn.builds': 50 })
      : db.doc('users/alice').update({ [field]: value });
    await assertFails(write);
  });

  it.each(['stats', 'trustLevel', 'restricted', 'restrictedReason'])(
    'a new profile cannot arrive with %s',
    async (field) => {
      await env.clearFirestore();
      await assertFails(as('alice').doc('users/alice').set({ ...profile('alice'), [field]: field === 'stats' ? {} : 1 }));
    },
  );

  it('accepts a coarse region, known disciplines and a radio', async () => {
    await assertSucceeds(as('alice').doc('users/alice').update({
      region: 'imereti',
      disciplines: ['freestyle', 'long-range'],
      radio: { model: 'Radiomaster Boxer', protocol: 'elrs' },
    }));
  });

  it.each([
    ['an address as region', { region: 'Rustaveli Ave 12, Tbilisi' }],
    ['an unknown discipline', { disciplines: ['drag-racing'] }],
    ['an unknown protocol', { radio: { protocol: 'wifi' } }],
    ['extra radio keys', { radio: { model: 'x', serial: '123' } }],
  ])('refuses %s', async (_label, patch) => {
    await assertFails(as('alice').doc('users/alice').update(patch));
  });
});

// =============================================================================
describe('users/{uid}/private/contact', () => {
  beforeEach(async () => {
    await seed(env, {
      'users/seller': profile('seller'),
      'users/seller/private/contact': { phone: '+995555000000', telegram: '@seller' },
      'users/seller/contactGrants/buyer': { dealId: 'd1' },
    });
  });

  it('the owner reads and writes it', async () => {
    await assertSucceeds(as('seller').doc('users/seller/private/contact').get());
    await assertSucceeds(as('seller').doc('users/seller/private/contact').set({ phone: '+995 1', telegram: '' }));
  });

  it('a user the server granted (active deal) reads it', async () => {
    await assertSucceeds(as('buyer').doc('users/seller/private/contact').get());
  });

  it('anyone else cannot — signed in or not', async () => {
    await assertFails(as('stranger').doc('users/seller/private/contact').get());
    await assertFails(anon().doc('users/seller/private/contact').get());
  });

  it('nobody can grant themselves access', async () => {
    await assertFails(as('stranger').doc('users/seller/contactGrants/stranger').set({ dealId: 'fake' }));
  });

  it('cannot hold anything but phone and telegram', async () => {
    await assertFails(as('seller').doc('users/seller/private/contact').set({ phone: '1', idNumber: '01001' }));
  });
});

// =============================================================================
describe('restricted accounts', () => {
  beforeEach(async () => {
    await seed(env, {
      'users/bad': profile('bad', { restricted: true, restrictedReason: 'scam reports' }),
      'users/good': profile('good'),
    });
  });

  it('nobody creates a marketplace POST any more — classifieds are listings/* (callables only)', async () => {
    await assertFails(as('bad').collection('posts').add(listing('bad')));
    await assertFails(as('good').collection('posts').add(listing('good')));
  });

  it('an ordinary post cannot be turned into a marketplace post', async () => {
    await seed(env, { 'posts/p1': { ...listing('good'), category: 'fpv' } });
    await assertFails(as('good').doc('posts/p1').update({ category: 'marketplace' }));
    await assertSucceeds(as('good').doc('posts/p1').update({ title: 'Edited' }));
  });

  it('nobody puts a phone number on a post', async () => {
    await assertFails(as('good').collection('posts').add({ ...listing('good'), category: 'fpv', phone: '+995555000000' }));
  });

  it('can still write an ordinary post', async () => {
    await assertSucceeds(as('bad').collection('posts').add({ ...listing('bad'), category: 'fpv' }));
  });

  it('cannot write a review', async () => {
    await seed(env, {
      'deals/d1': {
        listingId: 'l1', buyerUid: 'bad', sellerUid: 'good', participants: ['bad', 'good'],
        status: 'completed', confirmedBy: { buyer: true, seller: true },
      },
    });
    await assertFails(as('bad').doc('reviews/d1_bad').set({
      dealId: 'd1', authorUid: 'bad', subjectUid: 'good', rating: 1, body: '',
    }));
  });
});

// =============================================================================
describe('deals are server-only', () => {
  const request = (extra: Record<string, unknown> = {}) => ({
    listingId: 'l1', buyerUid: 'buyer', sellerUid: 'seller', participants: ['buyer', 'seller'],
    status: 'requested', confirmedBy: { buyer: false, seller: false }, ...extra,
  });

  it('no client creates, accepts, confirms or completes a deal', async () => {
    await assertFails(as('buyer').doc('deals/l1_buyer').set(request()));
    await seed(env, { 'deals/d1': request() });
    await assertFails(as('seller').doc('deals/d1').update({ status: 'accepted' }));
    await assertFails(as('buyer').doc('deals/d1').update({ confirmedBy: { buyer: true, seller: false } }));
    await assertFails(as('buyer').doc('deals/d1').update({ status: 'completed' }));
    await assertFails(as('buyer').doc('deals/d1').delete());
  });

  it('only the two parties read it', async () => {
    await seed(env, { 'deals/d1': request() });
    await assertSucceeds(as('seller').doc('deals/d1').get());
    await assertSucceeds(as('buyer').collection('deals').where('participants', 'array-contains', 'buyer').get());
    await assertFails(as('stranger').doc('deals/d1').get());
  });
});

// =============================================================================
describe('reviews', () => {
  const deal = (confirmedBy: Record<string, boolean>) => ({
    listingId: 'l1', buyerUid: 'buyer', sellerUid: 'seller', participants: ['buyer', 'seller'],
    status: confirmedBy.buyer && confirmedBy.seller ? 'completed' : 'accepted', confirmedBy,
  });
  const review = (author: string, subject: string, extra: Record<string, unknown> = {}) => ({
    dealId: 'd1', authorUid: author, subjectUid: subject, rating: 5, body: 'smooth', ...extra,
  });

  beforeEach(async () => {
    await seed(env, { 'users/buyer': profile('buyer'), 'users/seller': profile('seller') });
  });

  it('each side reviews the other once a deal is confirmed by both', async () => {
    await seed(env, { 'deals/d1': deal({ buyer: true, seller: true }) });
    await assertSucceeds(as('buyer').doc('reviews/d1_buyer').set(review('buyer', 'seller')));
    await assertSucceeds(as('seller').doc('reviews/d1_seller').set(review('seller', 'buyer')));
  });

  it('refuses a review on a deal only one side confirmed', async () => {
    await seed(env, { 'deals/d1': deal({ buyer: true, seller: false }) });
    await assertFails(as('buyer').doc('reviews/d1_buyer').set(review('buyer', 'seller')));
  });

  it('refuses a second review of the same deal by the same side', async () => {
    await seed(env, {
      'deals/d1': deal({ buyer: true, seller: true }),
      'reviews/d1_buyer': review('buyer', 'seller'),
    });
    await assertFails(as('buyer').doc('reviews/d1_buyer').set(review('buyer', 'seller', { rating: 1 })));
    await assertFails(as('buyer').collection('reviews').add(review('buyer', 'seller')));
  });

  it('refuses a review of yourself', async () => {
    await seed(env, { 'deals/d1': deal({ buyer: true, seller: true }) });
    await assertFails(as('buyer').doc('reviews/d1_buyer').set(review('buyer', 'buyer')));
  });

  it('refuses a review by someone outside the deal', async () => {
    await seed(env, { 'deals/d1': deal({ buyer: true, seller: true }) });
    await assertFails(as('stranger').doc('reviews/d1_stranger').set(review('stranger', 'seller')));
  });

  it('refuses an out-of-range rating or a pre-counted review', async () => {
    await seed(env, { 'deals/d1': deal({ buyer: true, seller: true }) });
    await assertFails(as('buyer').doc('reviews/d1_buyer').set(review('buyer', 'seller', { rating: 6 })));
    await assertFails(as('buyer').doc('reviews/d1_buyer').set(review('buyer', 'seller', { counted: true })));
  });
});

// =============================================================================
describe('reports', () => {
  const report = (uid: string) => ({
    reporterUid: uid, targetType: 'listing', targetId: 'l1', reason: 'scam', details: '', status: 'open',
  });

  it('a user files a report; only a moderator reads or resolves it', async () => {
    await assertSucceeds(as('alice').doc('reports/listing_l1_alice').set(report('alice')));
    await assertFails(as('alice').doc('reports/listing_l1_alice').get());
    await assertSucceeds(moderator('mod').doc('reports/listing_l1_alice').get());
    await assertSucceeds(moderator('mod').doc('reports/listing_l1_alice').update({ status: 'resolved', resolvedBy: 'mod' }));
  });

  it('one report per member per target: the id is fixed, a second one is refused', async () => {
    await assertFails(as('alice').doc('reports/r1').set(report('alice')));
    await assertFails(as('alice').doc('reports/listing_l1_bob').set(report('alice')));
    await assertSucceeds(as('alice').doc('reports/listing_l1_alice').set(report('alice')));
    await assertFails(as('alice').doc('reports/listing_l1_alice').set(report('alice')));
  });

  it('a thread can be reported only by its participants', async () => {
    await seed(env, { 'threads/t1': { participants: ['alice', 'seller'], unread: {} } });
    const r = (uid: string) => ({ ...report(uid), targetType: 'thread', targetId: 't1' });
    await assertSucceeds(as('alice').doc('reports/thread_t1_alice').set(r('alice')));
    await assertFails(as('carol').doc('reports/thread_t1_carol').set(r('carol')));
  });

  it('the restriction reason and the moderation log are moderator-only', async () => {
    await seed(env, {
      'moderation/bob': { restricted: true, reason: 'spam' },
      'moderationLog/l1': { targetUid: 'bob', action: 'restrict' },
    });
    await assertFails(as('alice').doc('moderation/bob').get());
    await assertFails(as('bob').doc('moderation/bob').get());
    await assertFails(as('alice').doc('moderationLog/l1').get());
    await assertSucceeds(moderator('mod').doc('moderation/bob').get());
    await assertFails(moderator('mod').doc('moderation/bob').set({ restricted: false }));
  });

  it('a profile field cannot stand in for the moderator claim', async () => {
    await seed(env, { 'users/alice': profile('alice', { role: 'moderator' }), 'reports/r1': report('bob') });
    await assertFails(as('alice').doc('reports/r1').get());
  });
});
