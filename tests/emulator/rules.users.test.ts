import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { serverTimestamp } from 'firebase/firestore';
import { createRulesEnv, seed } from './rulesEnv';

let env: RulesTestEnvironment;

beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

/** What `ensureUserProfile` (src/lib/firebase/index.ts) writes on first sign-in. */
const newProfile = (uid: string) => ({
  id: uid,
  name: 'Pilot',
  avatar: '',
  reputation: 0,
  isAdmin: false,
  role: 'pilot',
  bio: '',
  location: '',
  gear: [],
});

describe('users/{uid} create', () => {
  it('accepts the profile the app writes on first sign-in', async () => {
    const db = env.authenticatedContext('alice').firestore();
    await assertSucceeds(db.doc('users/alice').set(newProfile('alice')));
  });

  it('accepts the server timestamp the app writes as createdAt', async () => {
    const db = env.authenticatedContext('alice').firestore();
    await assertSucceeds(db.doc('users/alice').set({ ...newProfile('alice'), createdAt: serverTimestamp() }));
  });

  it('refuses an anonymous (demo) sign-in', async () => {
    const db = env.authenticatedContext('anon1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await assertFails(db.doc('users/anon1').set(newProfile('anon1')));
  });

  it('refuses a profile for someone else', async () => {
    const db = env.authenticatedContext('alice').firestore();
    await assertFails(db.doc('users/bob').set(newProfile('bob')));
  });

  it.each([
    ['role: moderator', { role: 'moderator' }],
    ['role: admin', { role: 'admin' }],
    ['isAdmin: true', { isAdmin: true }],
    ['reputation > 0', { reputation: 50 }],
    ['isVerified: true', { isVerified: true }],
    ['isBanned: false', { isBanned: false }],
    ['an unknown field', { badge: 'gold' }],
    ['a 101-character name', { name: 'x'.repeat(101) }],
  ])('refuses self-assigned privilege (%s)', async (_label, patch) => {
    const db = env.authenticatedContext('alice').firestore();
    await assertFails(db.doc('users/alice').set({ ...newProfile('alice'), ...patch }));
  });
});

describe('users/{uid} update', () => {
  beforeEach(async () => { await seed(env, { 'users/alice': newProfile('alice') }); });

  it('lets the owner edit allowlisted profile fields', async () => {
    const db = env.authenticatedContext('alice').firestore();
    await assertSucceeds(db.doc('users/alice').update({ bio: 'FPV since 2019', updatedAt: 1 }));
  });

  it.each([['isAdmin', true], ['role', 'moderator'], ['reputation', 99]])(
    'refuses the owner writing %s',
    async (field, value) => {
      const db = env.authenticatedContext('alice').firestore();
      await assertFails(db.doc('users/alice').update({ [field]: value }));
    },
  );

  it('refuses another user editing the profile', async () => {
    const db = env.authenticatedContext('bob').firestore();
    await assertFails(db.doc('users/alice').update({ bio: 'x' }));
  });
});

describe('users collection reads', () => {
  it('refuses listing the membership', async () => {
    const db = env.authenticatedContext('alice').firestore();
    await assertFails(db.collection('users').get());
  });
});
