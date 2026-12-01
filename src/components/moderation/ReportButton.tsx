import React, { useState } from 'react';
import { Flag } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPORT_REASONS, fileReport, type ReportReason, type ReportTargetType } from '../../services/moderationService';
import type { User } from '../../types';

interface ReportButtonProps {
  /** Button text; defaults to the generic report label. */
  label?: string;
  currentUser: User | null;
  targetType: ReportTargetType;
  targetId: string;
  onLoginClick: () => void;
}

/** Inline two-step report: open the form, choose a reason, send. No dialogs. */
const ReportButton: React.FC<ReportButtonProps> = ({ label, currentUser, targetType, targetId, onLoginClick }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  if (sent) return <p className="text-xs text-ink-3">{t('report_sent')}</p>;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => (currentUser ? setOpen(true) : onLoginClick())}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-3 hover:text-ink"
      >
        <Flag size={14} aria-hidden="true" /> {label ?? t('report_open')}
      </button>
    );
  }

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!currentUser || !reason) return;
    setBusy(true);
    try {
      await fileReport(currentUser.id, targetType, targetId, reason, details);
      setSent(true);
    } catch (error) {
      // The report id is fixed per member and target: a refusal here means
      // this member already reported it, which is the outcome they wanted.
      if ((error as { code?: string }).code === 'permission-denied') setSent(true);
      else showToast(t('report_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => { void send(e); }} className="space-y-2 rounded-xl border border-white/10 p-3">
      <fieldset>
        <legend className="text-xs font-bold text-ink-2">{t('report_reason')}</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {REPORT_REASONS.map((r) => (
            <label key={r} className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs ${reason === r ? 'border-accent text-ink' : 'border-white/10 text-ink-3'}`}>
              <input type="radio" name={`report-${targetId}`} value={r} className="sr-only"
                checked={reason === r} onChange={() => setReason(r)} />
              {t(`report_reason_${r}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="sr-only" htmlFor={`report-details-${targetId}`}>{t('report_details')}</label>
      <textarea id={`report-details-${targetId}`} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)}
        placeholder={t('report_details')}
        className="w-full rounded-lg border border-white/[0.08] bg-bg px-2.5 py-2 text-xs text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none" />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !reason}
          className="h-8 rounded-lg bg-accent-fill px-3 text-xs font-bold text-white hover:bg-accent-fill-hover disabled:opacity-50">
          {t('report_send')}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="h-8 rounded-lg border border-white/10 px-3 text-xs text-ink-2">
          {t('action_cancel')}
        </button>
      </div>
    </form>
  );
};

export default ReportButton;
