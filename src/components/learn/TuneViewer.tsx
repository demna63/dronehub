import React, { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { readBuildTune } from '../../services/buildsService';
import type { BuildTune, LearnBuild } from '../../types';

interface TuneViewerProps {
  build: Pick<LearnBuild, 'id' | 'ownerUid'>;
  tune: BuildTune;
  /** Injected in tests; defaults to reading from Storage. */
  loadText?: () => Promise<string>;
}

/**
 * A CLI dump / VTX table, shown strictly as text: React escapes it, it sits in
 * a <pre>, and nothing interprets or executes it.
 */
const TuneViewer: React.FC<TuneViewerProps> = ({ build, tune, loadText }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || text !== null) return;
    let cancelled = false;
    (loadText ?? (() => readBuildTune(build, tune)))()
      .then((s) => { if (!cancelled) setText(s); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [open, text, build, tune, loadText]);

  const copy = async () => {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('tune_copied'), 'success');
    } catch {
      showToast(t('tune_copy_failed'), 'error');
    }
  };

  return (
    <div className="rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="text-left text-sm font-bold text-ink hover:underline">
          {t(`tune_kind_${tune.kind}`)}{tune.firmwareVersion ? ` · ${tune.firmwareVersion}` : ''}
        </button>
        {open && text !== null && (
          <button type="button" onClick={() => { void copy(); }} className="flex h-8 items-center gap-1.5 rounded-[10px] border border-white/[0.12] px-3 text-xs font-bold text-ink hover:bg-white/5">
            <Copy size={14} aria-hidden="true" /> {t('tune_copy')}
          </button>
        )}
      </div>
      {open && (
        failed ? <p role="alert" className="px-3 pb-3 text-xs text-bad">{t('tune_load_failed')}</p>
          : text === null ? <p className="px-3 pb-3 text-xs text-ink-3">{t('state_loading')}</p>
            : <pre data-testid="tune-text" className="max-h-96 overflow-auto whitespace-pre border-t border-line bg-bg p-3 font-mono text-xs text-ink-2">{text}</pre>
      )}
    </div>
  );
};

export default TuneViewer;
