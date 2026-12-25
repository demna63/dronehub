import { describe, expect, it } from 'vitest';
// CommonJS module from the Cloud Functions source; tested here because the
// functions package has no test runner of its own.
import accountUidModule from '../../functions/accountUid.js';

const { accountUid } = accountUidModule as {
  accountUid: (request: unknown) => string | null;
};

const withProvider = (provider?: string) => ({
  auth: { uid: 'u1', token: provider ? { firebase: { sign_in_provider: provider } } : {} },
});

describe('accountUid (callable auth)', () => {
  it.each(['google.com', 'password', 'phone'])('accepts a %s account', (provider) => {
    expect(accountUid(withProvider(provider))).toBe('u1');
  });

  it('accepts a token without a firebase claim', () => {
    expect(accountUid(withProvider())).toBe('u1');
  });

  it('refuses an anonymous (demo) sign-in', () => {
    expect(accountUid(withProvider('anonymous'))).toBeNull();
  });

  it.each([
    ['no request', undefined],
    ['no auth', { auth: null }],
    ['an empty uid', { auth: { uid: '', token: {} } }],
  ])('refuses %s', (_label, request) => {
    expect(accountUid(request)).toBeNull();
  });
});
