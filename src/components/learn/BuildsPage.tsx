import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Wrench } from 'lucide-react';
import BuildCard from './BuildCard';
import { useLanguage } from '../../contexts/useLanguage';
import { listPublicBuilds } from '../../services/buildsService';
import type { LearnBuild, User } from '../../types';

/** /builds — public builds, newest first. */
const BuildsPage: React.FC<{ currentUser: User | null; onLoginRequest: () => void }> = ({ currentUser, onLoginRequest }) => {
  const { t } = useLanguage();
  const [builds, setBuilds] = useState<LearnBuild[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    listPublicBuilds().then(setBuilds).catch(() => { setBuilds([]); setFailed(true); });
  }, []);

  const newButton = 'flex h-10 items-center gap-2 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover';
  return (
    <div className="space-y-6 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('builds_title')}</h1>
          <p className="mt-1 text-sm text-ink-3">{t('builds_subtitle')}</p>
        </div>
        {currentUser
          ? <Link to="/builds/new" className={newButton}><Plus size={16} aria-hidden="true" /> {t('build_new')}</Link>
          : <button type="button" onClick={onLoginRequest} className={newButton}><Plus size={16} aria-hidden="true" /> {t('build_new')}</button>}
      </header>
      {failed && <p role="alert" className="text-sm text-bad">{t('builds_load_failed')}</p>}
      {builds === null && <div aria-busy="true" className="min-h-[30vh]" />}
      {builds !== null && builds.length === 0 && !failed && (
        <div className="rounded-2xl border border-dashed border-white/10 py-16 text-center">
          <Wrench size={32} className="mx-auto mb-3 text-ink-3" aria-hidden="true" />
          <p className="text-sm font-bold text-ink-2">{t('builds_empty')}</p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
        {(builds ?? []).map((b) => <BuildCard key={b.id} build={b} />)}
      </div>
    </div>
  );
};

export default BuildsPage;
