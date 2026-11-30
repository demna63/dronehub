import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp } from 'firebase/firestore';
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
});

const inAnHour = () => Timestamp.fromMillis(Date.now() + 3_600_000);

const event = (hostUid: string, extra: Record<string, unknown> = {}) => ({
  hostUid, title: 'Sunday bando', description: '', spotId: 'spot1',
  startsAt: inAnHour(), durationMin: 120, status: 'scheduled', ...extra,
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
      'spots/spot1': { name: 'Bando', lat: 41.7, lng: 44.8, authorId: 'good' },
    });
  });

  it('cannot create a marketplace listing', async () => {
    await assertFails(as('bad').collection('posts').add(listing('bad')));
    await assertSucceeds(as('good').collection('posts').add(listing('good')));
  });

  it('nobody puts a phone number on a public listing', async () => {
    await assertFails(as('good').collection('posts').add({ ...listing('good'), phone: '+995555000000' }));
  });

  it('can still write an ordinary post', async () => {
    await assertSucceeds(as('bad').collection('posts').add({ ...listing('bad'), category: 'fpv' }));
  });

  it('cannot create an event', async () => {
    await assertFails(as('bad').collection('events').add(event('bad')));
    await assertSucceeds(as('good').collection('events').add(event('good')));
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
describe('events and RSVPs', () => {
  beforeEach(async () => {
    await seed(env, {
      'users/host': profile('host'),
      'spots/spot1': { name: 'Bando', lat: 41.7, lng: 44.8, authorId: 'host' },
      'events/e1': event('host'),
    });
  });

  it('refuses an event for another host, a past time or a missing spot', async () => {
    await assertFails(as('pilot').collection('events').add(event('host')));
    await assertFails(as('host').collection('events').add(event('host', { startsAt: Timestamp.fromMillis(Date.now() - 60_000) })));
    await assertFails(as('host').collection('events').add(event('host', { spotId: 'nope' })));
  });

  it('the host cannot move the time or place after creation', async () => {
    await assertFails(as('host').doc('events/e1').update({ startsAt: inAnHour() }));
    await assertFails(as('host').doc('events/e1').update({ spotId: 'spot2' }));
    await assertSucceeds(as('host').doc('events/e1').update({ status: 'cancelled' }));
  });

  it('a pilot RSVPs for themselves only', async () => {
    await assertSucceeds(as('pilot').doc('events/e1/rsvps/pilot').set({ status: 'going' }));
    await assertFails(as('pilot').doc('events/e1/rsvps/other').set({ status: 'going' }));
  });

  it.each([
    ['checkedIn', { checkedIn: true }],
    ['confirmedBy', { confirmedBy: 'host' }],
    ['counted', { counted: true }],
  ])('nobody writes %s from the client — not even the host', async (_label, patch) => {
    await assertFails(as('pilot').doc('events/e1/rsvps/pilot').set({ status: 'going', ...patch }));
    await seed(env, { 'events/e1/rsvps/pilot': { status: 'going' } });
    await assertFails(as('pilot').doc('events/e1/rsvps/pilot').update(patch));
    await assertFails(as('host').doc('events/e1/rsvps/pilot').update(patch));
  });
});

// =============================================================================
describe('deals', () => {
  beforeEach(async () => {
    await seed(env, {
      'users/seller': profile('seller'),
      'users/buyer': profile('buyer'),
      'posts/l1': listing('seller'),
      'posts/p1': { ...listing('seller'), category: 'fpv' },
    });
  });

  const request = (buyer = 'buyer', extra: Record<string, unknown> = {}) => ({
    listingId: 'l1', buyerUid: buyer, sellerUid: 'seller', participants: [buyer, 'seller'],
    status: 'requested', confirmedBy: { buyer: false, seller: false }, ...extra,
  });

  it('a buyer opens a deal on a listing', async () => {
    await assertSucceeds(as('buyer').doc('deals/l1_buyer').set(request()));
  });

  it('the deal id is fixed to listing + buyer — no second deal under another id', async () => {
    await assertFails(as('buyer').doc('deals/anything').set(request()));
  });

  it.each([
    ['on their own listing', 'seller', {}],
    ['already confirmed', 'buyer', { confirmedBy: { buyer: true, seller: true } }],
    ['already counted', 'buyer', { counted: true }],
    ['as completed', 'buyer', { status: 'completed' }],
    ['on a non-marketplace post', 'buyer', { listingId: 'p1' }],
  ])('refuses a deal %s', async (_label, buyer, extra) => {
    const listingId = (extra as { listingId?: string }).listingId ?? 'l1';
    await assertFails(as(buyer).doc(`deals/${listingId}_${buyer}`).set(request(buyer, extra)));
  });

  it('only the two parties read it', async () => {
    await seed(env, { 'deals/d1': request() });
    await assertSucceeds(as('seller').doc('deals/d1').get());
    await assertFails(as('stranger').doc('deals/d1').get());
  });

  describe('confirmation', () => {
    beforeEach(async () => { await seed(env, { 'deals/d1': { ...request(), status: 'active' } }); });

    it('each side confirms its own half', async () => {
      await assertSucceeds(as('buyer').doc('deals/d1').update({ confirmedBy: { buyer: true, seller: false } }));
      await assertSucceeds(as('seller').doc('deals/d1').update({ confirmedBy: { buyer: true, seller: true } }));
    });

    it("neither side confirms the other's half", async () => {
      await assertFails(as('buyer').doc('deals/d1').update({ confirmedBy: { buyer: true, seller: true } }));
      await assertFails(as('seller').doc('deals/d1').update({ confirmedBy: { buyer: true, seller: false } }));
    });

    it.each([['counted', { counted: true }], ['status: completed', { status: 'completed' }]])(
      'nobody writes %s from the client',
      async (_label, patch) => {
        await assertFails(as('buyer').doc('deals/d1').update(patch));
        await assertFails(as('seller').doc('deals/d1').update(patch));
      },
    );

    it('the parties cannot be swapped under cover of an update', async () => {
      await assertFails(as('buyer').doc('deals/d1').update({ status: 'cancelled', sellerUid: 'buyer' }));
    });

    it('nobody cancels once both sides have confirmed', async () => {
      await seed(env, { 'deals/d1': { ...request(), status: 'active', confirmedBy: { buyer: true, seller: true } } });
      await assertFails(as('buyer').doc('deals/d1').update({ status: 'cancelled' }));
      await assertFails(as('seller').doc('deals/d1').update({ status: 'cancelled' }));
    });
  });

  describe('after a cancellation', () => {
    beforeEach(async () => {
      await seed(env, { 'deals/d1': { ...request(), status: 'cancelled', confirmedBy: { buyer: true, seller: false } } });
    });

    it('the buyer asks again, with confirmations reset', async () => {
      await assertSucceeds(as('buyer').doc('deals/d1').update({ status: 'requested', confirmedBy: { buyer: false, seller: false } }));
    });

    it('stale confirmations cannot be carried into the new request', async () => {
      await assertFails(as('buyer').doc('deals/d1').update({ status: 'requested' }));
    });

    it('the seller cannot reopen it', async () => {
      await assertFails(as('seller').doc('deals/d1').update({ status: 'requested', confirmedBy: { buyer: false, seller: false } }));
    });
  });
});

// =============================================================================
describe('reviews', () => {
  const deal = (confirmedBy: Record<string, boolean>) => ({
    listingId: 'l1', buyerUid: 'buyer', sellerUid: 'seller', participants: ['buyer', 'seller'],
    status: 'active', confirmedBy,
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
    await assertSucceeds(as('alice').doc('reports/r1').set(report('alice')));
    await assertFails(as('alice').doc('reports/r1').get());
    await assertSucceeds(moderator('mod').doc('reports/r1').get());
    await assertSucceeds(moderator('mod').doc('reports/r1').update({ status: 'resolved', resolvedBy: 'mod' }));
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
