import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

interface Listings {
  saveListing: (db: unknown, i: { uid: string; listingId?: string | null; fields: Record<string, unknown> }) => Promise<{ listingId: string; status: string }>;
  listingAction: (db: unknown, i: { uid: string; listingId: string; action: string; nowMs?: number }) => Promise<{ status: string }>;
  expireListings: (db: unknown, nowMs?: number) => Promise<{ expired: number }>;
}
const listings = functionsModule<Listings>('trade/listings.js');
// The very object functions/trade/policy.js required: flipping it here is what
// the owner's review would do to the file.
const policy = functionsModule<{ reviewed: boolean; prohibitedCategories: string[] }>('config/marketplace-policy.json');

const DAY = 86_400_000;
const fields = (extra: Record<string, unknown> = {}) => ({
  title: 'DJI Goggles 3', description: 'Mint', lang: 'ka', category: 'goggles', brand: 'DJI', model: 'Goggles 3',
  condition: 'like-new', price: 1200, negotiable: true, region: 'tbilisi', ...extra,
});
const reasonOf = async (p: Promise<unknown>) => { try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; } };
const open = async () => { policy.reviewed = true; await adminDb.doc('config/marketplace').set({ listingsEnabled: true, prohibitedCategories: [] }); };
const draft = async (uid = 'seller', extra: Record<string, unknown> = {}) => {
  const { listingId } = await listings.saveListing(adminDb, { uid, fields: fields(extra) });
  await adminDb.doc(`listings/${listingId}`).update({ photos: ['https://x/1.webp'] }); // the photo pipeline's job
  return listingId;
};
const act = (listingId: string, action: string, uid = 'seller', nowMs?: number) => listings.listingAction(adminDb, { uid, listingId, action, nowMs });
const get = async (id: string) => (await adminDb.doc(`listings/${id}`).get()).data() ?? {};

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    adminDb.doc('users/seller').set({ id: 'seller' }),                    // trust 0
    adminDb.doc('users/pro').set({ id: 'pro', trustLevel: 1 }),
    adminDb.doc('users/bad').set({ id: 'bad', trustLevel: 2, restricted: true }),
    adminDb.doc('builds/b1').set({ ownerUid: 'seller', title: 'Apex' }),
  ]);
});
// Every test starts closed whatever the shipped file says; open() opens it.
const SHIPPED_REVIEWED = policy.reviewed;
beforeEach(() => { policy.reviewed = false; policy.prohibitedCategories = []; });
afterEach(() => { policy.reviewed = SHIPPED_REVIEWED; policy.prohibitedCategories = []; });

describe('policy gate', () => {
  it('while the policy is not reviewed, nobody creates a listing — even with the switch on', async () => {
    await adminDb.doc('config/marketplace').set({ listingsEnabled: true });
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
  });

  it('a reviewed policy still needs config/marketplace switched on', async () => {
    policy.reviewed = true;
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
    await open();
    expect((await listings.saveListing(adminDb, { uid: 'seller', fields: fields() })).status).toBe('draft');
  });

  it('a prohibited category is refused', async () => {
    await open();
    policy.prohibitedCategories = ['battery'];
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'seller', fields: fields({ category: 'battery' }) }))).toBe('bad-category');
  });
});

describe('saveListing', () => {
  beforeEach(open);

  it.each([
    ['a fractional price', { price: 12.5 }, 'bad-price'],
    ['a negative price', { price: -1 }, 'bad-price'],
    ['an unknown category', { category: 'yacht' }, 'bad-category'],
    ['an unknown condition', { condition: 'broken' }, 'bad-condition'],
    ['an unknown region', { region: 'mars' }, 'bad-region'],
    ['an empty title', { title: '  ' }, 'bad-title'],
    ["someone else's build", { buildId: 'nope' }, 'bad-buildId'],
  ])('refuses %s', async (_l, patch, reason) => {
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'seller', fields: fields(patch) }))).toBe(reason);
  });

  it('a restricted account cannot create', async () => {
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'bad', fields: fields() }))).toBe('restricted');
  });

  it('links an own build; only the seller edits', async () => {
    const { listingId } = await listings.saveListing(adminDb, { uid: 'seller', fields: fields({ buildId: 'b1', category: 'complete-drone' }) });
    expect(await get(listingId)).toMatchObject({ buildId: 'b1', status: 'draft', sellerUid: 'seller', photos: [] });
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'pro', listingId, fields: fields() }))).toBe('not-seller');
  });
});

describe('lifecycle and limits', () => {
  beforeEach(open);

  it('publish needs a photo, sets expiry 30 days out and the trust flag', async () => {
    const { listingId } = await listings.saveListing(adminDb, { uid: 'seller', fields: fields() });
    expect(await reasonOf(act(listingId, 'publish'))).toBe('needs-photo');
    await adminDb.doc(`listings/${listingId}`).update({ photos: ['https://x/1.webp'] });
    const now = Date.UTC(2026, 11, 1);
    await act(listingId, 'publish', 'seller', now);
    const l = await get(listingId);
    expect(l).toMatchObject({ status: 'active', sellerTrusted: false });
    expect(l.expiresAt.toMillis()).toBe(now + 30 * DAY);
  });

  it('trust 0: at most 2 live listings (reserved counts); trust 1: up to 20', async () => {
    const ids = [await draft(), await draft(), await draft()];
    await act(ids[0], 'publish');
    await act(ids[1], 'publish');
    await adminDb.doc(`listings/${ids[1]}`).update({ status: 'reserved' });
    expect(await reasonOf(act(ids[2], 'publish'))).toBe('listing-limit');
    const pro = await Promise.all(Array.from({ length: 3 }, () => draft('pro')));
    for (const id of pro) await act(id, 'publish', 'pro');
    expect((await get(pro[2])).status).toBe('active');
  });

  it('concurrent publishes cannot beat the limit', async () => {
    const ids = await Promise.all([draft(), draft(), draft(), draft()]);
    const results = await Promise.allSettled(ids.map((id) => act(id, 'publish')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
  });

  it('bump once per 7 days', async () => {
    const id = await draft();
    const t0 = Date.UTC(2026, 11, 1);
    await act(id, 'publish', 'seller', t0);
    expect(await reasonOf(act(id, 'bump', 'seller', t0 + 6 * DAY))).toBe('bump-too-soon');
    await act(id, 'bump', 'seller', t0 + 7 * DAY);
    expect((await get(id)).sortAt.toMillis()).toBe(t0 + 7 * DAY);
    expect(await reasonOf(act(id, 'bump', 'seller', t0 + 8 * DAY))).toBe('bump-too-soon');
  });

  it('expires after 30 days, twice-run scheduler expires once, relist brings it back', async () => {
    const id = await draft();
    const t0 = Date.now() - 31 * DAY;
    await act(id, 'publish', 'seller', t0);
    expect(await listings.expireListings(adminDb)).toEqual({ expired: 1 });
    expect(await listings.expireListings(adminDb)).toEqual({ expired: 0 });
    expect((await get(id)).status).toBe('expired');
    await act(id, 'relist');
    expect((await get(id)).status).toBe('active');
  });

  it('a reserved listing is not expired, sold by hand or removed', async () => {
    const id = await draft();
    await act(id, 'publish', 'seller', Date.now() - 31 * DAY);
    await adminDb.doc(`listings/${id}`).update({ status: 'reserved', reservedDealId: 'd' });
    expect(await listings.expireListings(adminDb)).toEqual({ expired: 0 });
    expect(await reasonOf(act(id, 'markSold'))).toBe('bad-transition');
    expect(await reasonOf(act(id, 'remove'))).toBe('listing-reserved');
  });

  it('only the seller acts on a listing', async () => {
    const id = await draft();
    expect(await reasonOf(act(id, 'publish', 'pro'))).toBe('not-seller');
  });
});
