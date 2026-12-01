import React, { useEffect, useState } from 'react';
import Modal from '../Modal';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { listPilotBuilds } from '../../services/buildsService';
import { createQuestion } from '../../services/qaService';
import { parseTags } from '../../utils/qa';
import type { LearnBuild, User } from '../../types';

const INPUT = 'w-full rounded-[10px] border border-white/10 bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent/50 focus:outline-none';
const LABEL = 'mb-1 block text-xs font-bold text-ink-3';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  /** Pre-attach a build ("propwash on this build"). */
  initialBuildId?: string | null;
  onCreated: (id: string) => void;
}

const AskQuestionModal: React.FC<Props> = ({ isOpen, onClose, currentUser, initialBuildId = null, onCreated }) => {
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [lang, setLang] = useState<'ka' | 'en'>(language === 'en' ? 'en' : 'ka');
  const [tags, setTags] = useState('');
  const [discipline, setDiscipline] = useState('');
  const [buildId, setBuildId] = useState(initialBuildId ?? '');
  const [builds, setBuilds] = useState<LearnBuild[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setBuildId(initialBuildId ?? '');
    listPilotBuilds(currentUser.id, true).then(setBuilds).catch(() => setBuilds([]));
  }, [isOpen, initialBuildId, currentUser.id]);

  const canSubmit = title.trim().length >= 5 && body.trim().length > 0 && !busy;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      const id = await createQuestion(currentUser.id, {
        title, body, lang, tags: parseTags(tags), ...(discipline ? { discipline } : {}), ...(buildId ? { buildId } : {}),
      });
      showToast(t('qa_question_posted'), 'success');
      onCreated(id);
    } catch {
      showToast(t('qa_post_failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} busy={busy} title={t('qa_ask')} size="max-w-xl">
      <form onSubmit={(e) => { void submit(e); }} className="space-y-3">
        <label className="block">
          <span className={LABEL}>{t('qa_field_title')}</span>
          <input className={INPUT} required minLength={5} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block">
          <span className={LABEL}>{t('qa_field_body')}</span>
          <textarea className={`${INPUT} min-h-[140px]`} required maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className={LABEL}>{t('build_lang')}</span>
            <select className={INPUT} value={lang} onChange={(e) => setLang(e.target.value as 'ka' | 'en')}>
              <option value="ka">{t('build_lang_ka')}</option>
              <option value="en">{t('build_lang_en')}</option>
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('spot_field_disciplines')}</span>
            <select className={INPUT} value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
              <option value="">—</option>
              {REPUTATION.disciplines.map((id) => <option key={id} value={id}>{t(`discipline_${id}`)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={LABEL}>{t('qa_field_build')}</span>
            <select className={INPUT} value={buildId} onChange={(e) => setBuildId(e.target.value)}>
              <option value="">—</option>
              {builds.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
            </select>
          </label>
        </div>
        <label className="block">
          <span className={LABEL}>{t('qa_field_tags')}</span>
          <input className={INPUT} placeholder={t('qa_tags_placeholder')} value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-[10px] border border-white/[0.12] px-4 text-sm font-bold text-ink hover:bg-white/5">{t('action_cancel')}</button>
          <button type="submit" disabled={!canSubmit} className="h-10 rounded-[10px] bg-accent-fill px-5 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60">{busy ? t('state_loading') : t('qa_post_question')}</button>
        </div>
      </form>
    </Modal>
  );
};

export default AskQuestionModal;
