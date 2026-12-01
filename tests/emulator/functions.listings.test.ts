import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';
import { closePolicy, openPolicy, policy, restorePolicy } from './policyHelpers';

interface Listings {
  saveListing: (db: unknown, i: { uid: string; listingId?: string | null; fields: Record<string, unknown>; declaration?: unknown }) => Promise<{ listingId: string; status: string }>;
  listingAction: (db: unknown, i: { uid: string; listingId: string; action: string; nowMs?: number }) => Promise<{ status: string }>;
  expireListings: (db: unknown, nowMs?: number) => Promise<{ expired: number }>;
}
const listings = functionsModule<Listings>('trade/listings.js');

const DAY = 86_400_000;
const fields = (extra: Record<string, unknown> = {}) => ({
  title: 'DJI Goggles 3', description: 'Mint', lang: 'ka', category: 'goggles', brand: 'DJI', model: 'Goggles 3',
  condition: 'like-new', price: 1200, negotiable: true, region: 'tbilisi', ...extra,
});
const reasonOf = async (p: Promise<unknown>) => { try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; } };
/** The seller declaration for policy v1 (the version the sync script writes to config/marketplace). */
const DECL = { accepted: true, policyVersion: 1 };
const CONFIG = { reviewed: true, version: 1, reviewedAt: '2026-12-01T00:00:00Z' };
const open = async () => { openPolicy(); await adminDb.doc('config/marketplace').set(CONFIG); };
const draft = async (uid = 'seller', extra: Record<string, unknown> = {}) => {
  const { listingId } = await listings.saveListing(adminDb, { declaration: DECL, uid, fields: fields(extra) });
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
beforeEach(closePolicy);
afterEach(restorePolicy);

describe('policy gate', () => {
  it('while the policy is not reviewed, nobody creates a listing — even with config/marketplace open', async () => {
    await adminDb.doc('config/marketplace').set(CONFIG);
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
  });

  it('an open policy still needs config/marketplace reviewed for this version', async () => {
    openPolicy();
    await adminDb.doc('config/marketplace').set({ ...CONFIG, reviewed: false });
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
    await adminDb.doc('config/marketplace').set({ ...CONFIG, version: 2 });
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: { accepted: true, policyVersion: 2 }, uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
    await adminDb.doc('config/marketplace').delete();
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
    await open();
    expect((await listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields() })).status).toBe('draft');
  });

  it('reviewed alone is not enough: one unverified source keeps it closed', async () => {
    await open();
    policy.restricted[0].references[0].verified = false;
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields() }))).toBe('marketplace-closed');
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
    ['a region outside Georgia (domesticOnly)', { region: 'outside-georgia' }, 'bad-region'],
    ['an empty title', { title: '  ' }, 'bad-title'],
    ["someone else's build", { buildId: 'nope' }, 'bad-buildId'],
  ])('refuses %s', async (_l, patch, reason) => {
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields(patch) }))).toBe(reason);
  });

  it('a restricted account cannot create', async () => {
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'bad', fields: fields() }))).toBe('restricted');
  });

  it('links an own build; only the seller edits', async () => {
    const { listingId } = await listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields({ buildId: 'b1', category: 'complete-drone' }) });
    expect(await get(listingId)).toMatchObject({ buildId: 'b1', status: 'draft', sellerUid: 'seller', photos: [] });
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'pro', listingId, fields: fields() }))).toBe('not-seller');
  });
});

describe('lifecycle and limits', () => {
  beforeEach(open);

  it('publish needs a photo, sets expiry 30 days out and the trust flag', async () => {
    const { listingId } = await listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', fields: fields() });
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

describe('policy enforcement (server)', () => {
  beforeEach(open);
  const reportsModule = functionsModule<{
    moderateListing: (db: unknown, i: { callerUid: string; callerIsModerator: boolean; listingId: string; action: string }) => Promise<{ status: string }>;
  }>('trade/reports.js');

  it('no declaration, or one for an old policy version → refused', async () => {
    expect(await reasonOf(listings.saveListing(adminDb, { uid: 'seller', fields: fields() }))).toBe('declaration-required');
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: { accepted: false, policyVersion: 1 }, uid: 'seller', fields: fields() }))).toBe('declaration-required');
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: { accepted: true, policyVersion: 0 }, uid: 'seller', fields: fields() }))).toBe('declaration-outdated');
  });

  it('stores the declaration; a listing saved before it (or for an old version) cannot be published until re-declared', async () => {
    const id = await draft();
    expect((await get(id)).declaration.policyVersion).toBe(1);
    await adminDb.doc(`listings/${id}`).update({ declaration: { policyVersion: 0 } });
    expect(await reasonOf(act(id, 'publish'))).toBe('declaration-required');
    await listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', listingId: id, fields: fields() });
    expect((await act(id, 'publish')).status).toBe('active');
  });

  it('harmless text in a restricted category → active (option b: category alone does not trigger)', async () => {
    const id = await draft('seller', { category: 'camera', title: 'Caddx Ratel 2', description: 'FPV camera, used, works fine' });
    expect((await act(id, 'publish')).status).toBe('active');
  });

  it('restricted category + its keyword → pending-review, reason restricted-category, never refused', async () => {
    const id = await draft('seller', { category: 'camera', title: 'Thermal camera FLIR Boson', description: 'civilian use' });
    expect((await act(id, 'publish')).status).toBe('pending-review');
    const l = await get(id);
    expect(l.moderation).toMatchObject({ reason: 'restricted-category', flags: [{ ruleId: 'thermal-night-vision', kind: 'restricted' }] });
    expect(l.restrictedRuleIds).toEqual(['thermal-night-vision']);
    expect(l.expiresAt).toBeUndefined();
  });

  it('a prohibited keyword in any category → pending-review, reason policy-keyword', async () => {
    const id = await draft('seller', { category: 'other', title: 'Сброс груза', description: '' });
    expect((await act(id, 'publish')).status).toBe('pending-review');
    expect((await get(id)).moderation).toMatchObject({ reason: 'policy-keyword', flags: [{ ruleId: 'weaponization', kind: 'prohibited' }] });
  });

  it('editing an ACTIVE listing to flagged text → pending-review; a moderator approves → active', async () => {
    const id = await draft();
    await act(id, 'publish');
    const r = await listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', listingId: id, fields: fields({ description: 'comes with a jammer' }) });
    expect(r.status).toBe('pending-review');
    expect((await get(id)).moderation).toMatchObject({ reason: 'policy-keyword', previousStatus: 'active', flags: [{ ruleId: 'jammers-spoofers' }] });
    expect((await reportsModule.moderateListing(adminDb, { callerUid: 'mod', callerIsModerator: true, listingId: id, action: 'approve' })).status).toBe('active');
    const after = await get(id);
    expect(after.status).toBe('active');
    expect(after.moderation.decision).toMatchObject({ action: 'approve', by: 'mod' });
    expect(after.expiresAt.toMillis()).toBeGreaterThan(Date.now());
  });

  it('pending-review counts toward the live-listing limit', async () => {
    const a = await draft('seller', { category: 'camera', title: 'thermal cam' });
    const b = await draft();
    const c = await draft();
    await act(a, 'publish');
    await act(b, 'publish');
    expect(await reasonOf(act(c, 'publish'))).toBe('listing-limit');
  });

  it('a reserved listing cannot be edited while its deal is open', async () => {
    const id = await draft();
    await act(id, 'publish');
    await adminDb.doc(`listings/${id}`).update({ status: 'reserved' });
    expect(await reasonOf(listings.saveListing(adminDb, { declaration: DECL, uid: 'seller', listingId: id, fields: fields() }))).toBe('listing-reserved');
  });
});
