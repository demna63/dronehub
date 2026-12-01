import { RecaptchaVerifier, linkWithPhoneNumber, type ConfirmationResult } from 'firebase/auth';
import { auth } from '../lib/firebase';

/**
 * Trust level 1: verify a phone number with Firebase Auth, then ask the server
 * (confirmPhoneVerification) to grant the level. The server reads the account
 * from the Admin SDK, so nothing here can fake it. The number stays in Auth;
 * it is never written to Firestore.
 */

let verifier: RecaptchaVerifier | null = null;

/** Invisible reCAPTCHA bound to a button; created once per page. */
const getVerifier = (containerId: string): RecaptchaVerifier => {
  if (!verifier) verifier = new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
  return verifier;
};

export const resetVerifier = (): void => {
  verifier?.clear();
  verifier = null;
};

/** `5XX XX XX XX` or `+995 5XX…` → E.164; null when it cannot be a Georgian mobile or a full international number. */
export const toE164 = (input: string): string | null => {
  const digits = input.replace(/[^\d+]/g, '');
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  const local = digits.replace(/^0+/, '');
  if (/^5\d{8}$/.test(local)) return `+995${local}`;
  return null;
};

export const sendVerificationCode = async (phoneE164: string, containerId: string): Promise<ConfirmationResult> => {
  const user = auth.currentUser;
  if (!user) throw new Error('auth/no-current-user');
  return linkWithPhoneNumber(user, phoneE164, getVerifier(containerId));
};

export const confirmCode = async (confirmation: ConfirmationResult, code: string): Promise<{ trustLevel: number }> => {
  await confirmation.confirm(code.trim());
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<Record<string, never>, { trustLevel: number; changed: boolean }>('confirmPhoneVerification');
  return (await call({})).data;
};

/** Translation key for a Firebase Auth / callable failure. */
export const phoneErrorKey = (error: unknown): string => {
  const code = (error as { code?: string })?.code ?? (error as Error)?.message ?? '';
  switch (code) {
    case 'auth/invalid-phone-number': return 'phone_err_invalid';
    case 'auth/invalid-verification-code': return 'phone_err_code';
    case 'auth/code-expired': return 'phone_err_expired';
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded': return 'phone_err_too_many';
    case 'auth/credential-already-in-use':
    case 'auth/account-exists-with-different-credential': return 'phone_err_in_use';
    case 'auth/provider-already-linked': return 'phone_err_already_linked';
    default: return 'phone_err_generic';
  }
};
