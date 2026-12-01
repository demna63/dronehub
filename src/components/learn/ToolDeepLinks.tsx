import React from 'react';
import { ExternalLink } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import { buildSpecDeepLink, type BuildSpecV1 } from '../../contracts/buildSpec';
import { pidDeepLink } from './toolLinks';

interface ToolDeepLinksProps {
  spec: BuildSpecV1;
  /** The build's id: the PID calculator offers "Back to build" to this page. */
  buildId?: string;
  /** Overridable for tests; production reads src/config/featureFlags.ts. */
  flags?: { pid: boolean; vtx: boolean };
}

/**
 * "Open in PID calculator / VTX generator" with the build pre-filled. Hidden
 * while the tools do not read #build= yet (docs/buildspec-integration.md).
 */
const ToolDeepLinks: React.FC<ToolDeepLinksProps> = ({ spec, buildId, flags }) => {
  const { t } = useLanguage();
  const on = flags ?? { pid: FEATURE_FLAGS.buildSpecDeepLinkPid, vtx: FEATURE_FLAGS.buildSpecDeepLinkVtx };
  if (!on.pid && !on.vtx) return null;
  const btn = 'inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.12] px-4 text-sm font-bold text-ink hover:bg-white/5';
  return (
    <div className="flex flex-wrap gap-2">
      {on.pid && (
        <a href={pidDeepLink(spec, buildId)} target="_blank" rel="noopener noreferrer" className={btn}>
          {t('build_open_pid')} <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
      {on.vtx && (
        <a href={buildSpecDeepLink('vtx', spec)} target="_blank" rel="noopener noreferrer" className={btn}>
          {t('build_open_vtx')} <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </div>
  );
};

export default ToolDeepLinks;
