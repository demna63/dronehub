import React from 'react';
import { Link } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { safePhotoUrls } from '../../utils/safeUrl';
import type { LearnBuild } from '../../types';

/** Grid tile for a build (profile, /builds). */
const BuildCard: React.FC<{ build: LearnBuild; showState?: boolean }> = ({ build, showState = false }) => {
  const { t } = useLanguage();
  const photo = safePhotoUrls(build.photos)[0];
  return (
    <Link to={`/builds/${build.id}`} className="block overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-accent/40">
      <div className="aspect-[4/3] bg-surface-2">
        {photo ? <img src={photo} alt="" loading="lazy" className="h-full w-full object-cover" />
          : <span className="flex h-full items-center justify-center text-ink-3"><Wrench size={28} aria-hidden="true" /></span>}
      </div>
      <div className="p-3">
        <p className="truncate text-sm font-extrabold text-ink">{build.title}</p>
        <p className="mt-0.5 truncate text-xs text-ink-3">
          {build.spec ? `${build.spec.frame.sizeInch}" · ${t(`frame_type_${build.spec.frame.type}`)}` : t('build_no_spec')}
          {` · ${(build.parts ?? []).length} ${t('build_parts_short')}`}
        </p>
        {showState && (build.status === 'draft' || build.visibility === 'unlisted') && (
          <p className="mt-1 text-[11px] font-bold text-warn">{t(build.status === 'draft' ? 'build_state_draft' : 'build_state_unlisted')}</p>
        )}
      </div>
    </Link>
  );
};

export default BuildCard;
