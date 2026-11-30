import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule } from './adminEnv';

interface ModerationModule {
  moderate: (db: unknown, input: {
    callerUid: string; callerIsModerator: boolean; action: string; targetUid: string; reason?: string;
  }) => Promise<{ restricted: boolean; trustLevel: number }>;
}
const { moderate } = functionsModule<ModerationModule>('reputation/moderation.js');

const mod = (action: string, targetUid = 'pilot', reason?: string) =>
  moderate(adminDb, { callerUid: 'mod', callerIsModerator: true, action, targetUid, reason });

const reasonOf = async (promise: Promise<unknown>) => {
  try { await promise; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; }
};

const user = async () => (await adminDb.doc('users/pilot').get()).data() ?? {};
const record = async () => (await adminDb.doc('moderation/pilot').get()).data() ?? {};

beforeEach(async () => {
  await clearEmulator();
  await adminDb.doc('users/pilot').set({ id: 'pilot', name: 'pilot', stats: { fly: { checkIns: 3 } }, trustLevel: 2 });
  await adminDb.doc('users/mod').set({ id: 'mod', name: 'mod' });
});

describe('moderateUser', () => {
  it('refuses anyone without the moderator claim', async () => {
    expect(await reasonOf(moderate(adminDb, { callerUid: 'x', callerIsModerator: false, action: 'restrict', targetUid: 'pilot', reason: 'r' })))
      .toBe('not-moderator');
    expect((await user()).restricted).toBeUndefined();
  });

  it('refuses moderating yourself, unknown actions and a restriction without a reason', async () => {
    expect(await reasonOf(mod('grantTrust3', 'mod'))).toBe('self');
    expect(await reasonOf(mod('ban'))).toBe('unknown-action');
    expect(await reasonOf(mod('restrict', 'pilot', '   '))).toBe('reason-required');
  });

  it('restricts with a public neutral flag and a moderator-only reason', async () => {
    await adminDb.doc('users/pilot').update({ restrictedReason: 'legacy public reason' });
    await mod('restrict', 'pilot', 'three scam reports');
    const u = await user();
    expect(u.restricted).toBe(true);
    expect(u.restrictedReason).toBeUndefined();
    expect((await record()).reason).toBe('three scam reports');
  });

  it('a trust change keeps the restriction reason; unrestrict clears it', async () => {
    await mod('restrict', 'pilot', 'spam');
    await mod('grantTrust3');
    expect((await record()).reason).toBe('spam');
    await mod('unrestrict');
    expect((await user()).restricted).toBe(false);
    expect((await record()).reason).toBeUndefined();
  });

  it('revoking trust 3 falls back to what the pilot earned', async () => {
    await mod('grantTrust3');
    expect((await user()).trustLevel).toBe(3);
    await mod('revokeTrust3');
    expect((await user()).trustLevel).toBe(2); // 3 verified check-ins
    await adminDb.doc('users/pilot').update({ trustLevel: 3, 'stats.fly.checkIns': 0 });
    await mod('revokeTrust3');
    expect((await user()).trustLevel).toBe(0);
  });

  it('logs every action', async () => {
    await mod('restrict', 'pilot', 'spam');
    await mod('unrestrict');
    const log = await adminDb.collection('moderationLog').where('targetUid', '==', 'pilot').get();
    expect(log.docs.map((d) => d.get('action')).sort()).toEqual(['restrict', 'unrestrict']);
  });
});
