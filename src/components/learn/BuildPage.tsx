import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { isMarketplaceOpen } from '../../config/marketplace-policy';
import NotFound from '../NotFound';
import BuildSpecTable from './BuildSpecTable';
import TuneViewer from './TuneViewer';
import ToolDeepLinks from './ToolDeepLinks';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { useIsModerator } from '../../hooks/useIsModerator';
import { usePilotNames } from '../../hooks/usePilotNames';
import { groupParts } from '../../contracts/partsTaxonomy';
import { deleteBuild, getBuild } from '../../services/buildsService';
import { safePhotoUrls } from '../../utils/safeUrl';
import type { LearnBuild, User } from '../../types';

const CHIP = 'rounded-full border border-white/10 px-2.5 py-0.5 text-xs font-bold text-ink-2';
const OUTLINE = 'h-9 rounded-[10px] border border-white/[0.12] px-3 text-sm font-bold text-ink hover:bg-white/5 disabled:opacity-60';

/** /builds/:buildId — photos, spec, parts by category, tunes (text), tool links. */
const BuildPage: React.FC<{ currentUser: User | null }> = ({ currentUser }) => {
  const { buildId = '' } = useParams();
  const { t } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isModerator = useIsModerator(currentUser?.id);
  const [build, setBuild] = useState<LearnBuild | null | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const names = usePilotNames(build ? [build.ownerUid] : [], Boolean(currentUser));

  const load = useCallback(async () => {
    try { setBuild(await getBuild(buildId)); } catch { setBuild(null); }
  }, [buildId]);
  useEffect(() => { void load(); }, [load, currentUser?.id]);

  if (build === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (build === null) return <NotFound />;

  const mine = currentUser?.id === build.ownerUid;
  const remove = async () => {
    setBusy(true);
    try {
      await deleteBuild(build.id);
      showToast(t('build_deleted'), 'success');
      navigate(`/u/${build.ownerUid}`);
    } catch {
      showToast(t('build_delete_failed'), 'error');
      setBusy(false);
    }
  };

  return (
    <article className="mx-auto max-w-3xl space-y-6 pb-16">
      <header className="space-y-2">
        <Link to="/builds" className="text-xs font-bold text-accent hover:underline">{t('builds_title')}</Link>
        <h1 className="text-2xl font-extrabold text-ink" lang={build.lang}>{build.title}</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={CHIP}>{t(`build_lang_${build.lang}`)}</span>
          {build.discipline && <span className={CHIP}>{t(`discipline_${build.discipline}`)}</span>}
          {build.status === 'draft' && <span className={`${CHIP} border-warn/50 text-warn`}>{t('build_state_draft')}</span>}
          {build.visibility === 'unlisted' && <span className={CHIP}>{t('build_state_unlisted')}</span>}
        </div>
        <p className="text-xs text-ink-3">
          {t('build_by')}{' '}
          <Link to={`/u/${build.ownerUid}`} className="font-bold text-ink-2 hover:underline">{names[build.ownerUid]?.name || t('spot_note_pilot')}</Link>
        </p>
      </header>

      {safePhotoUrls(build.photos).length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {safePhotoUrls(build.photos).map((url) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block aspect-[4/3] overflow-hidden rounded-xl border border-line">
              <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
            </a>
          ))}
        </div>
      )}

      {build.description && <p className="whitespace-pre-wrap text-sm text-ink" lang={build.lang}>{build.description}</p>}

      {build.spec && (
        <section aria-labelledby="build-spec" className="space-y-3 rounded-2xl border border-line bg-surface p-5">
          <h2 id="build-spec" className="text-base font-extrabold text-ink">{t('build_spec_title')}</h2>
          <BuildSpecTable spec={build.spec} />
          <ToolDeepLinks spec={build.spec} buildId={buildId} />
        </section>
      )}

      <section aria-labelledby="build-parts" className="space-y-3">
        <h2 id="build-parts" className="text-base font-extrabold text-ink">{t('build_parts_title')}</h2>
        {(build.parts ?? []).length === 0 ? <p className="text-sm text-ink-3">{t('build_parts_empty')}</p> : (
          <dl className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {groupParts(build.parts ?? []).map(([category, parts]) => (
              <div key={category} className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr]">
                <dt className="text-xs font-bold text-ink-3">{t(`part_category_${category}`)}</dt>
                <dd className="space-y-0.5 text-sm text-ink">
                  {parts.map((p, i) => (
                    <p key={`${p.brand}-${p.model}-${i}`}>
                      {[p.brand, p.model].filter(Boolean).join(' ')}
                      {p.note && <span className="text-ink-3"> — {p.note}</span>}
                    </p>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <p>
        <Link to={`/questions?ask=1&build=${build.id}`} className="text-sm font-bold text-accent hover:underline">{t('qa_ask_about_build')}</Link>
        {' · '}
        <Link to={`/questions?build=${build.id}`} className="text-sm font-bold text-accent hover:underline">{t('qa_questions_about_build')}</Link>
      </p>

      <section aria-labelledby="build-tunes" className="space-y-3">
        <h2 id="build-tunes" className="text-base font-extrabold text-ink">{t('build_tunes_title')}</h2>
        {(build.tunes ?? []).length === 0 ? <p className="text-sm text-ink-3">{t('build_tunes_empty')}</p>
          : (build.tunes ?? []).map((tune) => <TuneViewer key={tune.storagePath} build={build} tune={tune} />)}
      </section>

      {(mine || isModerator) && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {mine && <Link to={`/builds/${build.id}/edit`} className={`${OUTLINE} inline-flex items-center`}>{t('build_edit')}</Link>}
          {mine && isMarketplaceOpen() && (
            <Link to={`/market/new?build=${encodeURIComponent(build.id)}`} className={`${OUTLINE} inline-flex items-center`}>{t('build_sell')}</Link>
          )}
          {confirmDelete ? (
            <>
              <button type="button" disabled={busy} onClick={() => { void remove(); }} className="h-9 rounded-[10px] bg-red-600 px-3 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-60">{t('build_delete_confirm')}</button>
              <button type="button" className={OUTLINE} onClick={() => setConfirmDelete(false)}>{t('action_cancel')}</button>
            </>
          ) : (
            <button type="button" className={OUTLINE} onClick={() => setConfirmDelete(true)}>{t('build_delete')}</button>
          )}
        </div>
      )}
    </article>
  );
};

export default BuildPage;
