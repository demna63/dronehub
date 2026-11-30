import React, { useId, useState } from 'react';
import { useLanguage } from '../../contexts/useLanguage';
import type { ReputationStats } from '../../types';

interface ReputationSignalsProps {
  stats?: ReputationStats;
}

const n = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const avg = (value: unknown): string | null =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : null;

/**
 * The three reputation signals on one line — "14 check-in · 3 build · 6 deal (4.8)"
 * — each a plain count of verified actions, never folded into one score.
 * Tap or hover opens the breakdown: all-time and the last 12 months.
 *
 * A pilot with nothing yet gets a neutral line, not a row of zeros that reads
 * like a bad reputation.
 */
const ReputationSignals: React.FC<ReputationSignalsProps> = ({ stats }) => {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const panelId = useId();

  const fly = stats?.fly ?? {};
  const learn = stats?.learn ?? {};
  const trade = stats?.trade ?? {};

  const checkIns = n(fly.checkIns);
  const builds = n(learn.builds);
  const deals = n(trade.dealsConfirmed);
  const reviewAvg = avg(trade.reviewAvg);
  const hasAny = checkIns + builds + deals + n(fly.eventsHosted) + n(learn.postScoreCount) + n(trade.reviewCount) > 0;

  if (!hasAny) {
    return <p className="mt-3 text-xs text-ink-3">{t('rep_empty')}</p>;
  }

  const row = (label: string, total: string, recent: string) => (
    <tr>
      <th scope="row" className="py-0.5 pr-4 text-left font-normal text-ink-2">{label}</th>
      <td className="py-0.5 pr-4 text-right tabular-nums text-ink">{total}</td>
      <td className="py-0.5 text-right tabular-nums text-ink-2">{recent}</td>
    </tr>
  );
  const withAvg = (count: unknown, average: unknown) => {
    const a = avg(average);
    return a ? `${n(count)} (${a})` : String(n(count));
  };

  return (
    <div className="relative mt-3" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="text-sm font-bold text-ink tabular-nums underline decoration-white/20 decoration-dotted underline-offset-4 hover:decoration-white/60"
      >
        {t('rep_checkins', { count: checkIns })}
        <span className="text-ink-3"> · </span>
        {t('rep_builds', { count: builds })}
        <span className="text-ink-3"> · </span>
        {reviewAvg ? t('rep_deals_avg', { count: deals, avg: reviewAvg }) : t('rep_deals', { count: deals })}
      </button>

      {open && (
        <div id={panelId} role="region" aria-label={t('rep_breakdown')}
          className="absolute left-0 top-full z-20 mt-2 w-max max-w-[92vw] rounded-xl border border-white/10 bg-surface p-3 text-xs shadow-2xl">
          <table>
            <thead>
              <tr className="text-ink-3">
                <th scope="col" className="pb-1 text-left font-bold">{t('rep_signal')}</th>
                <th scope="col" className="pb-1 pr-4 text-right font-bold">{t('rep_total')}</th>
                <th scope="col" className="pb-1 text-right font-bold">{t('rep_last12m')}</th>
              </tr>
            </thead>
            <tbody>
              {row(t('rep_row_checkins'), String(checkIns), String(n(fly.last12m?.checkIns)))}
              {row(t('rep_row_hosted'), String(n(fly.eventsHosted)), String(n(fly.last12m?.eventsHosted)))}
              {row(t('rep_row_builds'), String(builds), String(n(learn.last12m?.builds)))}
              {row(t('rep_row_post_score'), withAvg(learn.postScoreCount, learn.postScoreAvg), withAvg(learn.last12m?.postScoreCount, learn.last12m?.postScoreAvg))}
              {row(t('rep_row_deals'), String(deals), String(n(trade.last12m?.dealsConfirmed)))}
              {row(t('rep_row_reviews'), withAvg(trade.reviewCount, trade.reviewAvg), withAvg(trade.last12m?.reviewCount, trade.last12m?.reviewAvg))}
            </tbody>
          </table>
          <p className="mt-2 max-w-xs text-ink-3">{t('rep_explainer')}</p>
        </div>
      )}
    </div>
  );
};

export default ReputationSignals;
