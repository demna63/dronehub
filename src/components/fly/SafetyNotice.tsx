import React from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { activeAirspaceLinks } from '../../config/airspaceLinks';
import { needsPermissionWarning } from '../../constants/spots';

interface SafetyNoticeProps {
  /** Omit for an event or form where no spot is chosen yet: only the airspace note shows. */
  spot?: { type: string; permission: string } | null;
}

/**
 * Two notices, both neutral: owner permission (bando / private land), and the
 * airspace pointer. DroneHub does not say a place is cleared to fly.
 */
const SafetyNotice: React.FC<SafetyNoticeProps> = ({ spot }) => {
  const { t } = useLanguage();
  const links = activeAirspaceLinks();
  return (
    <div className="space-y-2">
      {spot && needsPermissionWarning(spot) && (
        <div role="note" className="flex gap-2.5 rounded-[10px] border border-warn/40 bg-warn/10 px-3 py-2.5 text-[13px] leading-relaxed text-ink">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
          <p>{t(spot.permission === 'private' ? 'spot_warning_private' : 'spot_warning_permission')}</p>
        </div>
      )}
      <div role="note" className="flex gap-2.5 rounded-[10px] border border-line bg-bg px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
        <div>
          <p>{t('spot_airspace_note')}</p>
          {links.length > 0 && (
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {links.map((link) => (
                <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer" className="font-bold text-accent hover:underline">
                  {t(link.labelKey)}
                </a>
              ))}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default SafetyNotice;
