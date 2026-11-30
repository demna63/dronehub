import React from 'react';
import { useLanguage } from '../../contexts/useLanguage';

interface TrustBadgesProps {
  trustLevel?: number;
  restricted?: boolean;
}

const BADGE = 'rounded-md border border-white/10 px-2 py-0.5 text-xs font-bold';

/**
 * Modest text badges. Trust level 0 says "new", not "untrusted"; a restriction
 * shows a neutral word and never its reason (that is moderator-only).
 */
const TrustBadges: React.FC<TrustBadgesProps> = ({ trustLevel, restricted }) => {
  const { t } = useLanguage();
  const level = trustLevel === 1 || trustLevel === 2 || trustLevel === 3 ? trustLevel : 0;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`${BADGE} text-ink-2`} title={t(`trust_${level}_hint`)}>{t(`trust_${level}`)}</span>
      {restricted && <span className={`${BADGE} text-ink-3`} title={t('restricted_hint')}>{t('restricted_badge')}</span>}
    </span>
  );
};

export default TrustBadges;
