import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, HelpCircle, MessageSquare, Plus } from 'lucide-react';
import AskQuestionModal from './AskQuestionModal';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { listQuestions } from '../../services/qaService';
import { DEFAULT_QUESTION_FILTERS, filterQuestions, type QuestionFilters } from '../../utils/qa';
import type { Question, User } from '../../types';

const SELECT = 'h-9 rounded-[10px] border border-white/10 bg-bg px-2.5 text-xs font-bold text-ink focus:border-accent/50 focus:outline-none';

/** /questions — Q&A list with tag / discipline / status filters. ?ask=1&build=<id> opens the form. */
const QuestionsPage: React.FC<{ currentUser: User | null; onLoginRequest: () => void }> = ({ currentUser, onLoginRequest }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<QuestionFilters>({ ...DEFAULT_QUESTION_FILTERS, tag: params.get('tag') ?? '' });
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [failed, setFailed] = useState(false);
  const buildFilter = params.get('build') && params.get('ask') !== '1' ? params.get('build') ?? undefined : undefined;
  const asking = params.get('ask') === '1' && Boolean(currentUser);

  useEffect(() => {
    let cancelled = false;
    setQuestions(null);
    listQuestions({ ...filters, buildId: buildFilter })
      .then((list) => { if (!cancelled) { setQuestions(list); setFailed(false); } })
      .catch(() => { if (!cancelled) { setQuestions([]); setFailed(true); } });
    return () => { cancelled = true; };
  }, [filters, buildFilter]);

  const shown = useMemo(() => filterQuestions(questions ?? [], filters), [questions, filters]);

  const ask = () => {
    if (!currentUser) { onLoginRequest(); return; }
    if (currentUser.restricted) { showToast(t('learn_restricted'), 'error'); return; }
    setParams((p) => { const n = new URLSearchParams(p); n.set('ask', '1'); return n; });
  };
  const closeAsk = () => setParams((p) => { const n = new URLSearchParams(p); n.delete('ask'); n.delete('build'); return n; }, { replace: true });

  return (
    <div className="space-y-6 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('qa_title')}</h1>
          <p className="mt-1 text-sm text-ink-3">{t('qa_subtitle')}</p>
        </div>
        <button type="button" onClick={ask} className="flex h-10 items-center gap-2 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover">
          <Plus size={16} aria-hidden="true" /> {t('qa_ask')}
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="qa-status">{t('qa_filter_status')}</label>
        <select id="qa-status" className={SELECT} value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as QuestionFilters['status'] }))}>
          <option value="all">{t('qa_status_all')}</option>
          <option value="open">{t('qa_status_open')}</option>
          <option value="answered">{t('qa_status_answered')}</option>
          <option value="closed">{t('qa_status_closed')}</option>
        </select>
        <label className="sr-only" htmlFor="qa-discipline">{t('spot_field_disciplines')}</label>
        <select id="qa-discipline" className={SELECT} value={filters.discipline} onChange={(e) => setFilters((f) => ({ ...f, discipline: e.target.value }))}>
          <option value="">{t('spot_filter_all_disciplines')}</option>
          {REPUTATION.disciplines.map((id) => <option key={id} value={id}>{t(`discipline_${id}`)}</option>)}
        </select>
        {filters.tag && (
          <button type="button" onClick={() => setFilters((f) => ({ ...f, tag: '' }))} className="h-9 rounded-full border border-accent/40 px-3 text-xs font-bold text-accent">
            #{filters.tag} ×
          </button>
        )}
        {buildFilter && <span className="text-xs text-ink-3">{t('qa_filtered_by_build')}</span>}
      </div>

      {failed && <p role="alert" className="text-sm text-bad">{t('qa_load_failed')}</p>}
      {questions === null && <div aria-busy="true" className="min-h-[30vh]" />}
      {questions !== null && shown.length === 0 && !failed && (
        <div className="rounded-2xl border border-dashed border-white/10 py-16 text-center">
          <HelpCircle size={32} className="mx-auto mb-3 text-ink-3" aria-hidden="true" />
          <p className="text-sm font-bold text-ink-2">{t('qa_empty')}</p>
        </div>
      )}
      <ul className="space-y-2">
        {shown.map((q) => (
          <li key={q.id}>
            <Link to={`/questions/${q.id}`} className="block rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-accent/40">
              <p className="flex items-center gap-2 text-xs font-bold">
                {q.status === 'answered' ? <span className="flex items-center gap-1 text-ok"><CheckCircle2 size={12} aria-hidden="true" />{t('qa_status_answered')}</span>
                  : <span className="text-ink-3">{t(`qa_status_${q.status}`)}</span>}
                <span className="flex items-center gap-1 text-ink-3"><MessageSquare size={12} aria-hidden="true" />{q.answersCount ?? 0}</span>
                <span className="text-ink-3">{t(`build_lang_${q.lang}`)}</span>
              </p>
              <h2 className="mt-1 text-base font-extrabold text-ink" lang={q.lang}>{q.title}</h2>
              {(q.tags ?? []).length > 0 && (
                <p className="mt-1 flex flex-wrap gap-1.5 text-xs text-accent">{(q.tags ?? []).map((tag) => <span key={tag}>#{tag}</span>)}</p>
              )}
            </Link>
          </li>
        ))}
      </ul>

      {currentUser && (
        <AskQuestionModal isOpen={asking} onClose={closeAsk} currentUser={currentUser} initialBuildId={params.get('build')}
          onCreated={(id) => navigate(`/questions/${id}`)} />
      )}
    </div>
  );
};

export default QuestionsPage;
