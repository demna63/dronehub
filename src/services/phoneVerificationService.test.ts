import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/firebase', () => ({ auth: { currentUser: null } }));
vi.mock('firebase/auth', () => ({ RecaptchaVerifier: vi.fn(), linkWithPhoneNumber: vi.fn() }));

const { toE164, phoneErrorKey, sendVerificationCode } = await import('./phoneVerificationService');

describe('toE164', () => {
  it.each([
    ['555 12 34 56', '+995555123456'],
    ['0555123456', '+995555123456'],
    ['+995 555 12-34-56', '+995555123456'],
    ['+447700900123', '+447700900123'],
  ])('%s → %s', (input, out) => expect(toE164(input)).toBe(out));

  it.each(['', '12345', '322123456', '+12', 'abc'])('rejects %s', (input) => expect(toE164(input)).toBeNull());
});

describe('phoneErrorKey', () => {
  it.each([
    ['auth/invalid-phone-number', 'phone_err_invalid'],
    ['auth/invalid-verification-code', 'phone_err_code'],
    ['auth/code-expired', 'phone_err_expired'],
    ['auth/too-many-requests', 'phone_err_too_many'],
    ['auth/credential-already-in-use', 'phone_err_in_use'],
    ['auth/provider-already-linked', 'phone_err_already_linked'],
    ['functions/failed-precondition', 'phone_err_generic'],
  ])('%s → %s', (code, key) => expect(phoneErrorKey({ code })).toBe(key));
  it('handles non-objects', () => expect(phoneErrorKey(undefined)).toBe('phone_err_generic'));
});

it('refuses to send without a signed-in user', async () => {
  await expect(sendVerificationCode('+995555123456', 'x')).rejects.toThrow('auth/no-current-user');
});
