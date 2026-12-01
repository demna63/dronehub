import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

const reports = functionsModule<{
  onReportCreated: (db: unknown, id: string) => Promise<string>;
  moderateListing: (db: unknown, i: { callerUid: string; callerIsModerator: boolean; listingId: string; action: string; nowMs?: number }) => Promise<{ status: string; reportsClosed: number }>;
}>('trade/reports.js');

const file = async (uid: string, targetId = 'l1', targetType = 'listing') => {
  const id = `${targetType}_${targetId}_${uid}`;
  await adminDb.doc(`reports/${id}`).set({ reporterUid: uid, targetType, targetId, reason: 'scam', details: '', status: 'open' });
  return reports.onReportCreated(adminDb, id);
};
const L = async () => (await adminDb.doc('listings/l1').get()).data() ?? {};
const reasonOf = async (p: Promise<unknown>) => { try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; } };

beforeEach(async () => {
  await clearEmulator();
  await adminDb.doc('listings/l1').set({ sellerUid: 'seller', status: 'active', title: 'x', expiresAt: new Date(Date.now() + 86_400_000) });
});

describe('auto-hide', () => {
  it('three distinct reports hide the listing for review; a re-delivery changes nothing', async () => {
    expect(await file('a')).toBe('below-threshold');
    expect(await file('b')).toBe('below-threshold');
    expect(await file('c')).toBe('hidden');
    expect(await L()).toMatchObject({ status: 'pending-review', moderation: { reason: 'reports', previousStatus: 'active', reportCount: 3 } });
    expect(await reports.onReportCreated(adminDb, 'listing_l1_c')).toBe('already-hidden');
  });

  it('reports on other targets never hide a listing', async () => {
    await Promise.all(['a', 'b', 'c'].map((u) => file(u, 'someone', 'user')));
    expect((await L()).status).toBe('active');
  });
});

describe('moderateListing', () => {
  beforeEach(async () => { for (const u of ['a', 'b', 'c']) await file(u); });

  it('only moderators', async () => {
    expect(await reasonOf(reports.moderateListing(adminDb, { callerUid: 'x', callerIsModerator: false, listingId: 'l1', action: 'approve' }))).toBe('not-moderator');
  });

  it('restore puts back the previous status and dismisses the reports', async () => {
    expect(await reports.moderateListing(adminDb, { callerUid: 'mod', callerIsModerator: true, listingId: 'l1', action: 'approve' }))
      .toEqual({ status: 'active', reportsClosed: 3 });
    expect((await L()).moderation.decision).toMatchObject({ action: 'approve', by: 'mod' });
  });

  it('a listing whose time ran out while hidden comes back expired', async () => {
    const r = await reports.moderateListing(adminDb, { callerUid: 'mod', callerIsModerator: true, listingId: 'l1', action: 'approve', nowMs: Date.now() + 2 * 86_400_000 });
    expect(r.status).toBe('expired');
  });

  it('remove keeps it hidden for good and resolves the reports', async () => {
    expect(await reports.moderateListing(adminDb, { callerUid: 'mod', callerIsModerator: true, listingId: 'l1', action: 'remove' }))
      .toEqual({ status: 'removed', reportsClosed: 3 });
    expect((await L()).removedReason).toBe('moderator');
  });
});
