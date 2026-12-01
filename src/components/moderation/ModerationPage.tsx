import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { useIsModerator } from '../../hooks/useIsModerator';
import {
  closeReport, listOpenReports, moderateListing, moderateUser,
  type ListingModeration, type ModerationAction, type Report,
} from '../../services/moderationService';
import { listPendingSpots, moderateSpot } from '../../services/spotsService';
import { listPendingListings } from '../../services/listingsService';
import { MARKETPLACE_POLICY } from '../../config/marketplace-policy';
import type { FlySpot, Listing, User } from '../../types';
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
    case 'post': return `/post/${r.targetId}`;
    case 'listing': return `/market/listing/${r.targetId}`;
    case 'event': return `/events/${r.targetId}`;
    default: return null;
  }
};

/** Open reports and account actions. Shown only to holders of the moderator claim. */
const ModerationPage: React.FC<ModerationPageProps> = ({ currentUser, authPending }) => {
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const isModerator = useIsModerator(currentUser?.id);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [targetUid, setTargetUid] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingSpots, setPendingSpots] = useState<FlySpot[] | null>(null);
  const [confirmReject, setConfirmReject] = useState<string | null>(null);
  const [pendingListings, setPendingListings] = useState<Listing[] | null>(null);

  const load = useCallback(async () => {
    const [r, s, l] = await Promise.allSettled([listOpenReports(), listPendingSpots(), listPendingListings()]);
    setReports(r.status === 'fulfilled' ? r.value : []);
    setPendingSpots(s.status === 'fulfilled' ? s.value : []);
    setPendingListings(l.status === 'fulfilled' ? l.value : []);
    if (r.status === 'rejected' || s.status === 'rejected' || l.status === 'rejected') showToast(t('moderation_load_failed'), 'error');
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

  const decideListing = async (listingId: string, action: ListingModeration) => {
    setBusy(true);
    try {
      await moderateListing(listingId, action);
      setConfirmReject(null);
      showToast(t(action === 'approve' ? 'moderation_listing_restored' : 'moderation_listing_removed'), 'success');
      await load();
    } catch { showToast(t('moderation_failed'), 'error'); }
    finally { setBusy(false); }
  };

  const decideSpot = async (spot: FlySpot, decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await moderateSpot(spot.id, currentUser.id, decision);
      setPendingSpots((list) => (list ?? []).filter((s) => s.id !== spot.id));
      setConfirmReject(null);
      showToast(t('moderation_done'), 'success');
    } catch {
      showToast(t('moderation_failed'), 'error');
    } finally {
      setBusy(false);
    }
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

      <section aria-labelledby="mod-listings">
        <h2 id="mod-listings" className="text-base font-extrabold text-ink">{t('moderation_pending_listings', { count: pendingListings?.length ?? 0 })}</h2>
        {pendingListings !== null && pendingListings.length === 0 && <p className="mt-2 text-sm text-ink-3">{t('moderation_no_pending_listings')}</p>}
        <ul className="mt-3 space-y-2">
          {(pendingListings ?? []).map((l) => {
            const ruleTitle = (id: string) => [...MARKETPLACE_POLICY.prohibited, ...MARKETPLACE_POLICY.restricted].find((r) => r.id === id)?.title[language] ?? id;
            return (
              <li key={l.id} className="rounded-xl border border-line bg-surface p-4 text-sm">
                <p className="font-bold text-ink">
                  <Link to={`/market/listing/${l.id}`} className="text-accent hover:underline">{l.title}</Link>
                  {' · '}{t(`moderation_reason_${(l.moderation?.reason ?? 'reports').replace(/-/g, '_')}`)}
                </p>
                {(l.moderation?.flags ?? []).length > 0 && (
                  <ul className="mt-1 text-xs text-ink-2">
                    {(l.moderation?.flags ?? []).map((f) => (
                      <li key={f.ruleId}>{t(f.kind === 'prohibited' ? 'moderation_flag_prohibited' : 'moderation_flag_restricted')}: {ruleTitle(f.ruleId)} — <span className="font-mono">{f.keyword}</span></li>
                    ))}
                  </ul>
                )}
                {l.description && <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-ink-2">{l.description}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={OUTLINE} disabled={busy} onClick={() => { void decideListing(l.id, 'approve'); }}>{t('moderation_approve')}</button>
                  {confirmReject === l.id ? (
                    <>
                      <button type="button" className={`${BUTTON} bg-red-600 text-white hover:bg-red-500`} disabled={busy} onClick={() => { void decideListing(l.id, 'remove'); }}>{t('moderation_reject_confirm')}</button>
                      <button type="button" className={OUTLINE} disabled={busy} onClick={() => setConfirmReject(null)}>{t('action_cancel')}</button>
                    </>
                  ) : (
                    <button type="button" className={OUTLINE} disabled={busy} onClick={() => setConfirmReject(l.id)}>{t('moderation_listing_remove')}</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="mod-spots">
        <h2 id="mod-spots" className="text-base font-extrabold text-ink">{t('moderation_pending_spots', { count: pendingSpots?.length ?? 0 })}</h2>
        {pendingSpots !== null && pendingSpots.length === 0 && <p className="mt-2 text-sm text-ink-3">{t('moderation_no_pending_spots')}</p>}
        <ul className="mt-3 space-y-2">
          {(pendingSpots ?? []).map((spot) => (
            <li key={spot.id} className="rounded-xl border border-line bg-surface p-4 text-sm">
              <p className="font-bold text-ink">
                <Link to={`/spots/${spot.id}`} className="text-accent hover:underline">{spot.name}</Link>
                {' · '}{t(`spot_type_${spot.type}`)}{' · '}{t(`spot_permission_${spot.permission}`)}
              </p>
              <p className="mt-1 font-mono text-xs text-ink-3">
                {spot.lat.toFixed(5)}, {spot.lng.toFixed(5)} ·{' '}
                <Link to={`/u/${spot.authorId}`} className="hover:underline">{spot.authorId}</Link>
              </p>
              {spot.description && <p className="mt-1 whitespace-pre-wrap text-ink-2">{spot.description}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={OUTLINE} disabled={busy} onClick={() => { void decideSpot(spot, 'approved'); }}>{t('moderation_approve')}</button>
                {confirmReject === spot.id ? (
                  <>
                    <button type="button" className={`${BUTTON} bg-red-600 text-white hover:bg-red-500`} disabled={busy} onClick={() => { void decideSpot(spot, 'rejected'); }}>{t('moderation_reject_confirm')}</button>
                    <button type="button" className={OUTLINE} disabled={busy} onClick={() => setConfirmReject(null)}>{t('action_cancel')}</button>
                  </>
                ) : (
                  <button type="button" className={OUTLINE} disabled={busy} onClick={() => setConfirmReject(spot.id)}>{t('moderation_reject')}</button>
                )}
              </div>
            </li>
          ))}
        </ul>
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
                  {r.targetType === 'listing' && (
                    <>
                      <button type="button" className={OUTLINE} disabled={busy} onClick={() => { void decideListing(r.targetId, 'approve'); }}>{t('moderation_listing_restore')}</button>
                      <button type="button" className={OUTLINE} disabled={busy} onClick={() => { void decideListing(r.targetId, 'remove'); }}>{t('moderation_listing_remove')}</button>
                    </>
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
