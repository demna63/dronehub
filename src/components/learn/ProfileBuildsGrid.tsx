import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import BuildCard from './BuildCard';
import ProfileEmptyState from '../ProfileEmptyState';
import { useLanguage } from '../../contexts/useLanguage';
import { listPilotBuilds } from '../../services/buildsService';
import type { LearnBuild } from '../../types';

interface Props {
  ownerUid: string;
  isOwner: boolean;
  onCount?: (n: number) => void;
}

/** A pilot's builds on their profile. The owner also sees drafts and unlisted ones. */
const ProfileBuildsGrid: React.FC<Props> = ({ ownerUid, isOwner, onCount }) => {
  const { t } = useLanguage();
  const [builds, setBuilds] = useState<LearnBuild[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listPilotBuilds(ownerUid, isOwner)
      .then((list) => { if (!cancelled) { setBuilds(list); onCount?.(list.length); } })
      .catch(() => { if (!cancelled) setBuilds([]); });
    return () => { cancelled = true; };
  }, [ownerUid, isOwner, onCount]);

  return (
    <div>
      {isOwner && (
        <Link to="/builds/new" className="mb-6 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent/30 py-4 font-bold text-accent transition-colors hover:border-accent hover:bg-accent/5">
          <Plus size={18} aria-hidden="true" /> {t('build_new')}
        </Link>
      )}
      {builds !== null && builds.length === 0 && !isOwner && <ProfileEmptyState message={t('hangar_empty')} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
        {(builds ?? []).map((b) => <BuildCard key={b.id} build={b} showState={isOwner} />)}
      </div>
    </div>
  );
};

export default ProfileBuildsGrid;
