import { beforeEach, describe, expect, it } from 'vitest';
import { adminAuth, adminDb, clearAuthEmulator, clearEmulator, functionsModule } from './adminEnv';

interface PhoneModule {
  confirmPhoneVerification: (db: unknown, auth: unknown, uid: string) => Promise<{ trustLevel: number; changed: boolean }>;
}
const { confirmPhoneVerification } = functionsModule<PhoneModule>('reputation/phone.js');

const reasonOf = async (p: Promise<unknown>) => {
  try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; }
};
const user = async (uid: string) => (await adminDb.doc(`users/${uid}`).get()).data() ?? {};

beforeEach(async () => {
  await Promise.all([clearEmulator(), clearAuthEmulator()]);
});

describe('confirmPhoneVerification → trust level 1', () => {
  it('grants level 1 when Auth holds a verified phone, and never stores the number', async () => {
    await adminAuth.createUser({ uid: 'alice', phoneNumber: '+995555123456' });
    await adminDb.doc('users/alice').set({ id: 'alice', name: 'alice' });
    expect(await confirmPhoneVerification(adminDb, adminAuth, 'alice')).toEqual({ trustLevel: 1, changed: true });
    const doc = await user('alice');
    expect(doc).toMatchObject({ trustLevel: 1, phoneVerified: true });
    expect(JSON.stringify(doc)).not.toContain('555123456');
  });

  it('refuses an account with no verified phone, whatever the client claims', async () => {
    await adminAuth.createUser({ uid: 'bob' });
    await adminDb.doc('users/bob').set({ id: 'bob' });
    expect(await reasonOf(confirmPhoneVerification(adminDb, adminAuth, 'bob'))).toBe('no-verified-phone');
    expect((await user('bob')).trustLevel).toBeUndefined();
  });

  it('never lowers level 2 or 3', async () => {
    await adminAuth.createUser({ uid: 'carol', phoneNumber: '+995555000001' });
    await adminDb.doc('users/carol').set({ id: 'carol', trustLevel: 3 });
    expect((await confirmPhoneVerification(adminDb, adminAuth, 'carol')).trustLevel).toBe(3);
    expect((await user('carol')).trustLevel).toBe(3);
  });

  it('is idempotent', async () => {
    await adminAuth.createUser({ uid: 'dan', phoneNumber: '+995555000002' });
    await adminDb.doc('users/dan').set({ id: 'dan' });
    await confirmPhoneVerification(adminDb, adminAuth, 'dan');
    expect(await confirmPhoneVerification(adminDb, adminAuth, 'dan')).toEqual({ trustLevel: 1, changed: false });
  });

  it('refuses the news bot', async () => {
    expect(await reasonOf(confirmPhoneVerification(adminDb, adminAuth, 'dronehub-news'))).toBe('not-a-pilot');
  });
});
