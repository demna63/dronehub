import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

interface TradeModule {
  completeDeal: (db: unknown, dealId: string) => Promise<string>;
  syncContactGrants: (db: unknown, dealId: string) => Promise<string>;
  onDealWritten: (db: unknown, dealId: string) => Promise<{ completion: string; grants: string }>;
  countReview: (db: unknown, reviewId: string) => Promise<string>;
}
const trade = functionsModule<TradeModule>('reputation/trade.js');

const profile = (uid: string, extra: Record<string, unknown> = {}) => ({
  id: uid, name: uid, role: 'pilot', isAdmin: false, reputation: 0, ...extra,
});

const deal = (id: string, extra: Record<string, unknown> = {}) =>
  adminDb.doc(`deals/${id}`).set({
    listingId: id.split('_')[0], buyerUid: 'buyer', sellerUid: 'seller', participants: ['buyer', 'seller'],
    status: 'completed', confirmedBy: { buyer: true, seller: true }, ...extra,
  });

const grant = async (owner: string, viewer: string) =>
  (await adminDb.doc(`users/${owner}/contactGrants/${viewer}`).get()).get('dealIds') ?? null;

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/buyer').set(profile('buyer')),            // trust 0
    adminDb.doc('users/seller').set(profile('seller', { trustLevel: 1 })),
  ]);
});

describe('deal completion', () => {
  it('counts once for each side when both have confirmed', async () => {
    await deal('l1_buyer');
    expect(await trade.completeDeal(adminDb, 'l1_buyer')).toBe('counted');
    expect((await userStats('buyer')).trade.dealsConfirmed).toBe(1);
    expect((await userStats('seller')).trade.dealsConfirmed).toBe(1);
    expect((await adminDb.doc('deals/l1_buyer').get()).get('status')).toBe('completed');
  });

  it('a trigger delivered twice — and the re-fire on its own write — counts once', async () => {
    await deal('l1_buyer');
    await trade.onDealWritten(adminDb, 'l1_buyer');
    await trade.onDealWritten(adminDb, 'l1_buyer');
    await trade.onDealWritten(adminDb, 'l1_buyer');
    expect((await userStats('buyer')).trade.dealsConfirmed).toBe(1);
  });

  it('five concurrent deliveries count once (transaction retry)', async () => {
    await deal('l1_buyer');
    await Promise.all(Array.from({ length: 5 }, () => trade.completeDeal(adminDb, 'l1_buyer')));
    expect((await userStats('seller')).trade.dealsConfirmed).toBe(1);
  });

  it.each([
    ['only one side confirmed', { status: 'accepted', confirmedBy: { buyer: true, seller: false } }],
    ['cancelled', { status: 'cancelled' }],
    ['still a request', { status: 'requested' }],
  ])('does not count a deal that is %s', async (_label, extra) => {
    await deal('l1_buyer', extra);
    expect(await trade.completeDeal(adminDb, 'l1_buyer')).toBe('not-ready');
    expect((await userStats('buyer')).trade?.dealsConfirmed ?? 0).toBe(0);
  });
});

describe('contact grants', () => {
  it('appear for both sides when a deal is accepted, and go when it is cancelled', async () => {
    await deal('l1_buyer', { status: 'accepted', confirmedBy: { buyer: false, seller: false } });
    expect(await trade.syncContactGrants(adminDb, 'l1_buyer')).toBe('granted');
    expect(await grant('seller', 'buyer')).toEqual(['l1_buyer']);
    expect(await grant('buyer', 'seller')).toEqual(['l1_buyer']);

    await adminDb.doc('deals/l1_buyer').update({ status: 'cancelled' });
    expect(await trade.syncContactGrants(adminDb, 'l1_buyer')).toBe('revoked');
    expect(await grant('seller', 'buyer')).toBeNull();
  });

  it('are never granted for a mere request', async () => {
    await deal('l1_buyer', { status: 'requested', confirmedBy: { buyer: false, seller: false } });
    expect(await trade.syncContactGrants(adminDb, 'l1_buyer')).toBe('unchanged');
    expect(await grant('seller', 'buyer')).toBeNull();
  });

  it('cancelling one deal keeps access another live deal still needs', async () => {
    await deal('l1_buyer', { status: 'accepted', confirmedBy: { buyer: false, seller: false } });
    await deal('l2_buyer', { status: 'accepted', confirmedBy: { buyer: false, seller: false } });
    await trade.syncContactGrants(adminDb, 'l1_buyer');
    await trade.syncContactGrants(adminDb, 'l2_buyer');
    await adminDb.doc('deals/l1_buyer').update({ status: 'cancelled' });
    await trade.syncContactGrants(adminDb, 'l1_buyer');
    expect(await grant('seller', 'buyer')).toEqual(['l2_buyer']);
  });

  it('syncing twice changes nothing the second time', async () => {
    await deal('l1_buyer', { status: 'accepted', confirmedBy: { buyer: false, seller: false } });
    await trade.syncContactGrants(adminDb, 'l1_buyer');
    expect(await trade.syncContactGrants(adminDb, 'l1_buyer')).toBe('unchanged');
  });
});

describe('reviews', () => {
  const review = (id: string, author: string, subject: string, rating: number) =>
    adminDb.doc(`reviews/${id}`).set({ dealId: 'l1_buyer', authorUid: author, subjectUid: subject, rating, body: '' });

  it('a trust-0 reviewer counts half, a trust-1 reviewer fully', async () => {
    await review('l1_buyer_buyer', 'buyer', 'seller', 1);   // weight 0.5
    await trade.countReview(adminDb, 'l1_buyer_buyer');
    await adminDb.doc('users/x').set(profile('x', { trustLevel: 1 }));
    await review('l9_x_x', 'x', 'seller', 5);                // weight 1
    await trade.countReview(adminDb, 'l9_x_x');
    const tr = (await userStats('seller')).trade;
    expect(tr.reviewCount).toBe(2);
    expect(tr.reviewWeight).toBe(1.5);
    expect(tr.reviewAvg).toBe(3.7); // (0.5·1 + 1·5) / 1.5
  });

  it('a review delivered twice counts once', async () => {
    await review('l1_buyer_buyer', 'buyer', 'seller', 4);
    expect(await trade.countReview(adminDb, 'l1_buyer_buyer')).toBe('counted');
    expect(await trade.countReview(adminDb, 'l1_buyer_buyer')).toBe('already-counted');
    expect((await userStats('seller')).trade.reviewCount).toBe(1);
  });

  it('five concurrent deliveries count once', async () => {
    await review('l1_buyer_buyer', 'buyer', 'seller', 4);
    await Promise.all(Array.from({ length: 5 }, () => trade.countReview(adminDb, 'l1_buyer_buyer')));
    expect((await userStats('seller')).trade.reviewCount).toBe(1);
  });
});
