import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { useIsModerator } from '../../hooks/useIsModerator';
import { closeReport, listOpenReports, moderateUser, type ModerationAction, type Report } from '../../services/moderationService';
import type { User } from '../../types';
import NotFound from '../NotFound';

interface ModerationPageProps {
  currentUser: User | null;
  authPending: boolean;
}

const BUTTON = 'h-8 rounded-lg px-3 text-xs font-bold transition-colors disabled:opacity-50';
const OUTLINE = `${BUTTON} border border-white/[0.08] text-ink-2 hover:bg-white/5`;

const targetPath = (r: Report): string | null => {
  switch (r.targetType) {
    case 'user': return `/u/${r.targetId}`;
    case 'post':
    case 'listing': return `/post/${r.targetId}`;
    case 'event': return `/events/${r.targetId}`;
    default: return null;
  }
};

/** Open reports and account actions. Shown only to holders of the moderator claim. */
const ModerationPage: React.FC<ModerationPageProps> = ({ currentUser, authPending }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const isModerator = useIsModerator(currentUser?.id);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [targetUid, setTargetUid] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setReports(await listOpenReports()); } catch { setReports([]); showToast(t('moderation_load_failed'), 'error'); }
  }, [showToast, t]);

  useEffect(() => { if (isModerator) void load(); }, [isModerator, load]);

  if (authPending) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (!currentUser || !isModerator) return <NotFound />;

  const act = async (action: ModerationAction) => {
    setBusy(true);
    try {
      await moderateUser(targetUid.trim(), action, reason);
      showToast(t('moderation_done'), 'success');
      setReason('');
    } catch {
      showToast(t('moderation_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const close = async (report: Report, status: 'resolved' | 'dismissed') => {
    setBusy(true);
    try { await closeReport(report.id, currentUser.id, status); await load(); }
    catch { showToast(t('moderation_failed'), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-6 pb-16">
      <h1 className="text-2xl font-extrabold text-ink">{t('moderation_title')}</h1>

      <section aria-labelledby="mod-account" className="rounded-2xl border border-line bg-surface p-5">
        <h2 id="mod-account" className="text-base font-extrabold text-ink">{t('moderation_account')}</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-bold text-ink-3">
            {t('moderation_target_uid')}
            <input value={targetUid} onChange={(e) => setTargetUid(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-bg px-2.5 py-2 font-mono text-sm text-ink" />
          </label>
          <label className="text-xs font-bold text-ink-3">
            {t('moderation_reason')}
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-bg px-2.5 py-2 text-sm text-ink" />
          </label>
        </div>
        <p className="mt-1 text-xs text-ink-3">{t('moderation_reason_private')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={OUTLINE} disabled={busy || !targetUid.trim() || !reason.trim()} onClick={() => { void act('restrict'); }}>{t('moderation_restrict')}</button>
          <button type="button" className={OUTLINE} disabled={busy || !targetUid.trim()} onClick={() => { void act('unrestrict'); }}>{t('moderation_unrestrict')}</button>
          <button type="button" className={OUTLINE} disabled={busy || !targetUid.trim()} onClick={() => { void act('grantTrust3'); }}>{t('moderation_grant_trust3')}</button>
          <button type="button" className={OUTLINE} disabled={busy || !targetUid.trim()} onClick={() => { void act('revokeTrust3'); }}>{t('moderation_revoke_trust3')}</button>
        </div>
      </section>

      <section aria-labelledby="mod-reports">
        <h2 id="mod-reports" className="text-base font-extrabold text-ink">{t('moderation_open_reports', { count: reports?.length ?? 0 })}</h2>
        {reports !== null && reports.length === 0 && <p className="mt-2 text-sm text-ink-3">{t('moderation_no_reports')}</p>}
        <ul className="mt-3 space-y-2">
          {(reports ?? []).map((r) => {
            const path = targetPath(r);
            return (
              <li key={r.id} className="rounded-xl border border-line bg-surface p-4 text-sm">
                <p className="font-bold text-ink">
                  {t(`report_reason_${r.reason}`)} · {t(`report_target_${r.targetType}`)}{' '}
                  {path ? <Link to={path} className="font-mono text-accent hover:underline">{r.targetId}</Link> : <span className="font-mono">{r.targetId}</span>}
                </p>
                {r.details && <p className="mt-1 whitespace-pre-wrap text-ink-2">{r.details}</p>}
                <div className="mt-2 flex gap-2">
                  {r.targetType === 'user' && (
                    <button type="button" className={OUTLINE} onClick={() => setTargetUid(r.targetId)}>{t('moderation_select_user')}</button>
                  )}
                  <button type="button" className={OUTLINE} disabled={busy} onClick={() => { void close(r, 'resolved'); }}>{t('moderation_resolve')}</button>
                  <button type="button" className={OUTLINE} disabled={busy} onClick={() => { void close(r, 'dismissed'); }}>{t('moderation_dismiss')}</button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
};

export default ModerationPage;
