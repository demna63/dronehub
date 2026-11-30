import React, { useEffect, useId, useState } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import { ShieldCheck } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import {
  confirmCode,
  phoneErrorKey,
  resetVerifier,
  sendVerificationCode,
  toE164,
} from '../../services/phoneVerificationService';

interface PhoneVerificationCardProps {
  onVerified: (trustLevel: number) => void;
}

const FIELD =
  'w-full rounded-[10px] border border-white/[0.08] bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none';
const PRIMARY = 'h-9 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-50';

/**
 * Own profile only, while below trust level 1. Two steps: number → SMS code.
 * The number is verified by Firebase Auth and never stored in Firestore.
 */
const PhoneVerificationCard: React.FC<PhoneVerificationCardProps> = ({ onVerified }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const buttonId = useId().replace(/:/g, '');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => resetVerifier(), []);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const e164 = toE164(phone);
    if (!e164) { setError('phone_err_invalid'); return; }
    setBusy(true);
    setError(null);
    try {
      setConfirmation(await sendVerificationCode(e164, `send-${buttonId}`));
    } catch (err) {
      resetVerifier();
      setError(phoneErrorKey(err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!confirmation) return;
    setBusy(true);
    setError(null);
    try {
      const { trustLevel } = await confirmCode(confirmation, code);
      showToast(t('phone_verified_toast'), 'success');
      onVerified(trustLevel);
    } catch (err) {
      setError(phoneErrorKey(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={`phone-${buttonId}`} className="w-full rounded-2xl border border-line bg-bg/60 p-4 text-left">
      <h2 id={`phone-${buttonId}`} className="flex items-center gap-2 text-sm font-extrabold text-ink">
        <ShieldCheck size={16} aria-hidden="true" /> {t('phone_verify_title')}
      </h2>
      <p className="mt-1 text-xs text-ink-3">{t('phone_verify_why')}</p>

      {!confirmation ? (
        <form onSubmit={(e) => { void send(e); }} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor={`phone-input-${buttonId}`}>{t('field_phone')}</label>
          <input id={`phone-input-${buttonId}`} type="tel" inputMode="tel" autoComplete="tel" maxLength={20}
            className={FIELD} placeholder={t('phone_placeholder')} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button id={`send-${buttonId}`} type="submit" disabled={busy || !phone.trim()} className={PRIMARY}>
            {busy ? t('state_loading') : t('phone_send_code')}
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => { void verify(e); }} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor={`code-input-${buttonId}`}>{t('phone_code')}</label>
          <input id={`code-input-${buttonId}`} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            className={FIELD} placeholder={t('phone_code')} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <button type="submit" disabled={busy || code.length < 6} className={PRIMARY}>
            {busy ? t('state_loading') : t('phone_confirm')}
          </button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-red-400">{t(error)}</p>}
      <p className="mt-2 text-xs text-ink-3">{t('phone_privacy')}</p>
    </section>
  );
};

export default PhoneVerificationCard;
