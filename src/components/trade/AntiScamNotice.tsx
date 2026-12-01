import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';

/** Neutral safety note on every listing and thread: no prepayment, meet and inspect. */
const AntiScamNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { t } = useLanguage();
  return (
    <aside role="note" className={`flex gap-3 rounded-xl border border-white/10 bg-surface-2 p-3 text-xs text-ink-2 ${className}`}>
      <ShieldAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-3" />
      <div>
        <p className="font-bold text-ink">{t('trade_safety_title')}</p>
        <p className="mt-0.5">{t('trade_safety_body')}</p>
      </div>
    </aside>
  );
};

export default AntiScamNotice;
