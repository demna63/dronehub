import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

interface Machine {
  nextDealState: (deal: { status: string | null; confirmedBy?: Record<string, boolean> } | null, action: string, role: string | null) =>
    { ok: true; status: string; confirmedBy: Record<string, boolean> } | { ok: false; reason: string };
  ACTIONS: string[];
}
interface Deals { dealAction: (db: unknown, i: { uid: string; action: string; listingId?: string; dealId?: string }) => Promise<{ dealId: string; status: string; listingStatus: string }> }
interface Trade { onDealWritten: (db: unknown, id: string) => Promise<unknown> }

const machine = functionsModule<Machine>('trade/dealMachine.js');
const { dealAction } = functionsModule<Deals>('trade/deals.js');
const trade = functionsModule<Trade>('reputation/trade.js');

const reasonOf = async (p: Promise<unknown>) => { try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; } };
const listing = async (id = 'l1', extra: Record<string, unknown> = {}) =>
  adminDb.doc(`listings/${id}`).set({ sellerUid: 'seller', title: 'Goggles', status: 'active', price: 500, ...extra });
const act = (uid: string, action: string, id = 'l1_buyer') =>
  dealAction(adminDb, action === 'request' ? { uid, action, listingId: id } : { uid, action, dealId: id });
const L = async (id = 'l1') => (await adminDb.doc(`listings/${id}`).get()).data() ?? {};
const D = async (id = 'l1_buyer') => (await adminDb.doc(`deals/${id}`).get()).data() ?? {};

// =============================================================================
describe('state machine (pure)', () => {
  const S = (status: string | null, confirmedBy = { buyer: false, seller: false }) => (status === null ? null : { status, confirmedBy });

  it.each([
    [null, 'request', 'buyer', 'requested'],
    ['cancelled', 'request', 'buyer', 'requested'],
    ['requested', 'accept', 'seller', 'accepted'],
    ['requested', 'decline', 'seller', 'cancelled'],
    ['requested', 'cancel', 'buyer', 'cancelled'],
    ['requested', 'cancel', 'seller', 'cancelled'],
    ['accepted', 'cancel', 'buyer', 'cancelled'],
    ['accepted', 'confirm', 'buyer', 'accepted'],
  ])('%s --%s (%s)--> %s', (from, action, role, to) => {
    const r = machine.nextDealState(S(from), action, role);
    expect(r).toMatchObject({ ok: true, status: to });
  });

  it('the second confirmation completes it', () => {
    expect(machine.nextDealState(S('accepted', { buyer: true, seller: false }), 'confirm', 'seller'))
      .toEqual({ ok: true, status: 'completed', confirmedBy: { buyer: true, seller: true } });
  });

  it.each([
    ['requested', 'confirm', 'buyer', 'bad-transition'],         // requested → completed is impossible
    ['requested', 'accept', 'buyer', 'not-allowed'],             // the buyer cannot accept
    ['requested', 'accept', null, 'not-allowed'],                // a third party cannot accept
    ['accepted', 'accept', 'seller', 'bad-transition'],
    ['accepted', 'request', 'buyer', 'bad-transition'],
    ['completed', 'cancel', 'buyer', 'bad-transition'],
    ['completed', 'confirm', 'seller', 'bad-transition'],
    ['cancelled', 'accept', 'seller', 'bad-transition'],
    ['cancelled', 'request', 'seller', 'not-allowed'],
    [null, 'accept', 'seller', 'bad-transition'],
    ['requested', 'fly-away', 'buyer', 'bad-action'],
  ])('%s --%s (%s)--> refused: %s', (from, action, role, reason) => {
    expect(machine.nextDealState(S(from), action, role)).toEqual({ ok: false, reason });
  });

  it('a side confirms its own half only once', () => {
    expect(machine.nextDealState(S('accepted', { buyer: true, seller: false }), 'confirm', 'buyer')).toEqual({ ok: false, reason: 'already-confirmed' });
  });
});

// =============================================================================
describe('dealAction (transactions)', () => {
  beforeEach(async () => {
    await clearEmulator();
    await Promise.all(['buyer', 'buyer2', 'seller', 'stranger'].map((uid) => adminDb.doc(`users/${uid}`).set({ id: uid })));
    await listing();
  });

  it('full cycle: request → accept (reserved, contact) → confirm × 2 (sold, stats once)', async () => {
    expect((await act('buyer', 'request', 'l1')).status).toBe('requested');
    expect(await act('seller', 'accept')).toMatchObject({ status: 'accepted', listingStatus: 'reserved' });
    await trade.onDealWritten(adminDb, 'l1_buyer');
    expect((await adminDb.doc('users/seller/contactGrants/buyer').get()).exists).toBe(true);
    await act('buyer', 'confirm');
    expect(await act('seller', 'confirm')).toMatchObject({ status: 'completed', listingStatus: 'sold' });
    await trade.onDealWritten(adminDb, 'l1_buyer');
    await trade.onDealWritten(adminDb, 'l1_buyer'); // delivered twice
    expect((await userStats('buyer')).trade.dealsConfirmed).toBe(1);
    expect((await userStats('seller')).trade.dealsConfirmed).toBe(1);
    expect(await L()).toMatchObject({ status: 'sold', soldDealId: 'l1_buyer' });
    expect((await adminDb.doc('users/seller/contactGrants/buyer').get()).exists).toBe(true); // stays open after completion
  });

  it('two simultaneous accepts on one listing → exactly one wins', async () => {
    await act('buyer', 'request', 'l1');
    await act('buyer2', 'request', 'l1');
    const results = await Promise.allSettled([act('seller', 'accept', 'l1_buyer'), act('seller', 'accept', 'l1_buyer2')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((loser.reason as { details?: { reason?: string } }).details?.reason).toBe('listing-reserved');
    expect((await L()).status).toBe('reserved');
  });

  it('cancelling the accepted deal puts the listing back to active', async () => {
    await act('buyer', 'request', 'l1');
    await act('seller', 'accept');
    expect(await act('buyer', 'cancel')).toMatchObject({ status: 'cancelled', listingStatus: 'active' });
    expect((await L()).reservedDealId).toBeUndefined();
  });

  it("cancelling someone else's request leaves the reserved listing alone", async () => {
    await act('buyer', 'request', 'l1');
    await act('buyer2', 'request', 'l1');
    await act('seller', 'accept', 'l1_buyer');
    await act('buyer2', 'cancel', 'l1_buyer2');
    expect(await L()).toMatchObject({ status: 'reserved', reservedDealId: 'l1_buyer' });
  });

  it('a cancelled buyer may ask again; confirmations start over', async () => {
    await act('buyer', 'request', 'l1');
    await act('seller', 'accept');
    await act('buyer', 'confirm');
    await act('seller', 'cancel');
    expect((await act('buyer', 'request', 'l1')).status).toBe('requested');
    expect((await D()).confirmedBy).toEqual({ buyer: false, seller: false });
  });

  it.each([
    ['a third party accepts', async () => { await act('buyer', 'request', 'l1'); return act('stranger', 'accept'); }, 'not-allowed'],
    ['the buyer accepts', async () => { await act('buyer', 'request', 'l1'); return act('buyer', 'accept'); }, 'not-allowed'],
    ['requested → completed', async () => { await act('buyer', 'request', 'l1'); return act('buyer', 'confirm'); }, 'bad-transition'],
    ['the seller requests their own listing', async () => act('seller', 'request', 'l1'), 'own-listing'],
    ['a request on a sold listing', async () => { await listing('l1', { status: 'sold' }); return act('buyer', 'request', 'l1'); }, 'listing-unavailable'],
    ['a request on a draft listing', async () => { await listing('l1', { status: 'draft' }); return act('buyer', 'request', 'l1'); }, 'listing-unavailable'],
  ])('refuses: %s', async (_l, run, reason) => {
    expect(await reasonOf(run())).toBe(reason);
  });

  it('a restricted account can neither request nor accept, but can still cancel', async () => {
    await act('buyer', 'request', 'l1');
    await adminDb.doc('users/seller').update({ restricted: true });
    expect(await reasonOf(act('seller', 'accept'))).toBe('restricted');
    expect((await act('seller', 'cancel')).status).toBe('cancelled');
    await adminDb.doc('users/buyer2').update({ restricted: true });
    expect(await reasonOf(act('buyer2', 'request', 'l1'))).toBe('restricted');
  });
});

describe('a reserved listing hidden by reports', () => {
  beforeEach(async () => {
    await clearEmulator();
    await Promise.all([adminDb.doc('users/buyer').set({ id: 'buyer' }), adminDb.doc('users/seller').set({ id: 'seller' }), listing()]);
  });

  it('cancelling its deal makes a moderator approval bring it back active, not reserved', async () => {
    await act('buyer', 'request', 'l1');
    await act('seller', 'accept');
    await adminDb.doc('listings/l1').update({ status: 'pending-review', moderation: { reason: 'reports', flags: [], previousStatus: 'reserved' } });
    await act('buyer', 'cancel');
    const l = await L();
    expect(l.status).toBe('pending-review');
    expect(l.moderation.previousStatus).toBe('active');
    expect(l.reservedDealId).toBeUndefined();
  });
});
