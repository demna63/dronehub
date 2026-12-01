import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, CheckCircle2 } from 'lucide-react';
import NotFound from '../NotFound';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { useIsModerator } from '../../hooks/useIsModerator';
import { usePilotNames } from '../../hooks/usePilotNames';
import {
  acceptAnswer, addAnswer, deleteAnswer, deleteQuestion, getMyVotes, getQuestion, listAnswers, updateAnswer, updateQuestion, voteAnswer,
} from '../../services/qaService';
import { getBuild } from '../../services/buildsService';
import { toDate } from '../../utils/dates';
import { orderAnswers } from '../../utils/qa';
import type { Answer, LearnBuild, Question, User } from '../../types';

const INPUT = 'w-full rounded-[10px] border border-white/10 bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent/50 focus:outline-none';
const SMALL = 'text-xs font-bold text-ink-3 hover:text-ink disabled:opacity-50';
const OUTLINE = 'h-9 rounded-[10px] border border-white/[0.12] px-3 text-sm font-bold text-ink hover:bg-white/5 disabled:opacity-60';

const reasonOf = (e: unknown) => (e as { details?: { reason?: string } })?.details?.reason;

/** /questions/:id — the accepted answer first, weighted votes, author controls. */
const QuestionPage: React.FC<{ currentUser: User | null; onLoginRequest: () => void }> = ({ currentUser, onLoginRequest }) => {
  const { questionId = '' } = useParams();
  const { t } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isModerator = useIsModerator(currentUser?.id);
  const [question, setQuestion] = useState<Question | null | undefined>(undefined);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [myVotes, setMyVotes] = useState<Record<string, number>>({});
  const [build, setBuild] = useState<LearnBuild | null>(null);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const me = currentUser?.id;

  const load = useCallback(async () => {
    const q = await getQuestion(questionId).catch(() => null);
    setQuestion(q);
    if (!q) return;
    const list = await listAnswers(questionId).catch(() => [] as Answer[]);
    setAnswers(list);
    if (q.buildId) setBuild(await getBuild(q.buildId).catch(() => null));
    if (me && list.length > 0) setMyVotes(await getMyVotes(questionId, list.map((a) => a.id), me));
  }, [questionId, me]);
  useEffect(() => { void load(); }, [load]);

  const names = usePilotNames(question ? [question.authorUid, ...answers.map((a) => a.authorUid)] : [], Boolean(currentUser));

  if (question === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (question === null) return <NotFound />;

  const isAuthor = me === question.authorUid;
  const closed = question.status === 'closed';
  const ordered = orderAnswers(answers, question.acceptedAnswerId, (a) => toDate(a.createdAt ?? null)?.getTime() ?? 0);
  const nameOf = (uid: string) => names[uid]?.name || t('spot_note_pilot');

  const run = async (action: () => Promise<unknown>, okKey?: string) => {
    setBusy(true);
    try {
      await action();
      if (okKey) showToast(t(okKey), 'success');
      await load();
      return true;
    } catch (e) {
      const r = reasonOf(e);
      showToast(t(r === 'own-content' ? 'qa_err_own' : r === 'question-closed' ? 'qa_err_closed' : 'qa_action_failed'), 'error');
      return false;
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const vote = (a: Answer, value: 1 | -1) => {
    if (!currentUser) { onLoginRequest(); return; }
    const next = myVotes[a.id] === value ? 0 : value;
    void run(() => voteAnswer(question.id, a.id, next));
  };

  const post = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!currentUser) { onLoginRequest(); return; }
    if (await run(() => addAnswer(question.id, currentUser.id, text), 'qa_answer_posted')) setText('');
  };

  return (
    <article className="mx-auto max-w-3xl space-y-6 pb-16">
      <Link to="/questions" className="text-xs font-bold text-accent hover:underline">{t('qa_title')}</Link>

      <header className="space-y-2 rounded-2xl border border-line bg-surface p-5">
        <p className="flex flex-wrap items-center gap-2 text-xs font-bold text-ink-3">
          <span className={question.status === 'answered' ? 'text-ok' : ''}>{t(`qa_status_${question.status}`)}</span>
          <span>{t(`build_lang_${question.lang}`)}</span>
          {question.discipline && <span>{t(`discipline_${question.discipline}`)}</span>}
          <Link to={`/u/${question.authorUid}`} className="hover:underline">{nameOf(question.authorUid)}</Link>
        </p>
        <h1 className="text-xl font-extrabold text-ink" lang={question.lang}>{question.title}</h1>
        <p className="whitespace-pre-wrap text-sm text-ink" lang={question.lang}>{question.body}</p>
        {build && (
          <p className="text-xs text-ink-3">{t('qa_about_build')} <Link to={`/builds/${build.id}`} className="font-bold text-accent hover:underline">{build.title}</Link></p>
        )}
        {(question.tags ?? []).length > 0 && (
          <p className="flex flex-wrap gap-1.5 text-xs">
            {(question.tags ?? []).map((tag) => <Link key={tag} to={`/questions?tag=${encodeURIComponent(tag)}`} className="text-accent hover:underline">#{tag}</Link>)}
          </p>
        )}
        {(isAuthor || isModerator) && (
          <div className="flex flex-wrap gap-2 pt-2">
            {isAuthor && (
              <button type="button" className={OUTLINE} disabled={busy}
                onClick={() => { void run(() => updateQuestion(question.id, { status: closed ? (question.acceptedAnswerId ? 'answered' : 'open') : 'closed' })); }}>
                {t(closed ? 'qa_reopen' : 'qa_close')}
              </button>
            )}
            {(isModerator || (isAuthor && (question.answersCount ?? answers.length) === 0)) && (confirm === 'question' ? (
              <>
                <button type="button" disabled={busy} className="h-9 rounded-[10px] bg-red-600 px-3 text-sm font-bold text-white hover:bg-red-500"
                  onClick={() => { void deleteQuestion(question.id).then(() => navigate('/questions')).catch(() => showToast(t('qa_action_failed'), 'error')); }}>
                  {t('qa_delete_confirm')}
                </button>
                <button type="button" className={OUTLINE} onClick={() => setConfirm(null)}>{t('action_cancel')}</button>
              </>
            ) : <button type="button" className={OUTLINE} onClick={() => setConfirm('question')}>{t('qa_delete_question')}</button>)}
          </div>
        )}
      </header>

      <section aria-labelledby="qa-answers" className="space-y-3">
        <h2 id="qa-answers" className="text-base font-extrabold text-ink">{t('qa_answers_count', { count: answers.length })}</h2>
        {answers.length === 0 && <p className="text-sm text-ink-3">{t('qa_no_answers')}</p>}
        <ul className="space-y-3">
          {ordered.map((a) => {
            const accepted = a.id === question.acceptedAnswerId;
            const mine = me === a.authorUid;
            return (
              <li key={a.id} className={`flex gap-3 rounded-2xl border p-4 ${accepted ? 'border-ok/50 bg-ok/5' : 'border-line bg-surface'}`}>
                <div className="flex flex-col items-center gap-1 text-ink-3">
                  <button type="button" aria-label={t('qa_vote_up')} aria-pressed={myVotes[a.id] === 1} disabled={busy || mine} onClick={() => vote(a, 1)}
                    className={`rounded p-1 hover:bg-white/5 disabled:opacity-40 ${myVotes[a.id] === 1 ? 'text-accent' : ''}`}><ArrowUp size={16} aria-hidden="true" /></button>
                  <span className="text-sm font-bold tabular-nums text-ink">{a.voteScore ?? 0}</span>
                  <button type="button" aria-label={t('qa_vote_down')} aria-pressed={myVotes[a.id] === -1} disabled={busy || mine} onClick={() => vote(a, -1)}
                    className={`rounded p-1 hover:bg-white/5 disabled:opacity-40 ${myVotes[a.id] === -1 ? 'text-accent' : ''}`}><ArrowDown size={16} aria-hidden="true" /></button>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                    {accepted && <span className="flex items-center gap-1 font-bold text-ok"><CheckCircle2 size={12} aria-hidden="true" />{t('qa_accepted')}</span>}
                    <Link to={`/u/${a.authorUid}`} className="font-bold text-ink-2 hover:underline">{nameOf(a.authorUid)}</Link>
                  </p>
                  {editing?.id === a.id ? (
                    <div className="mt-2 space-y-2">
                      <textarea aria-label={t('qa_edit_answer')} className={`${INPUT} min-h-[100px]`} maxLength={10000} value={editing.body} onChange={(e) => setEditing({ id: a.id, body: e.target.value })} />
                      <div className="flex gap-3">
                        <button type="button" className={SMALL} disabled={busy || !editing.body.trim()}
                          onClick={() => { void run(() => updateAnswer(question.id, a.id, editing.body)).then((ok) => { if (ok) setEditing(null); }); }}>{t('action_save')}</button>
                        <button type="button" className={SMALL} onClick={() => setEditing(null)}>{t('action_cancel')}</button>
                      </div>
                    </div>
                  ) : <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{a.body}</p>}
                  <div className="mt-2 flex flex-wrap gap-3">
                    {isAuthor && !closed && (
                      <button type="button" className={SMALL} disabled={busy}
                        onClick={() => { void run(() => acceptAnswer(question.id, accepted ? null : a.id), accepted ? undefined : 'qa_accepted_toast'); }}>
                        {t(accepted ? 'qa_unaccept' : 'qa_accept')}
                      </button>
                    )}
                    {mine && editing?.id !== a.id && <button type="button" className={SMALL} onClick={() => setEditing({ id: a.id, body: a.body })}>{t('qa_edit_answer')}</button>}
                    {(mine || isModerator) && (confirm === a.id ? (
                      <>
                        <button type="button" className={`${SMALL} text-bad`} disabled={busy} onClick={() => { void run(() => deleteAnswer(question.id, a.id)); }}>{t('qa_delete_confirm')}</button>
                        <button type="button" className={SMALL} onClick={() => setConfirm(null)}>{t('action_cancel')}</button>
                      </>
                    ) : <button type="button" className={SMALL} onClick={() => setConfirm(a.id)}>{t('qa_delete_answer')}</button>)}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {closed ? <p className="text-sm text-ink-3">{t('qa_closed_note')}</p> : currentUser ? (
        currentUser.restricted ? <p className="text-sm text-ink-3">{t('learn_restricted')}</p> : (
          <form onSubmit={(e) => { void post(e); }} className="space-y-2">
            <label className="text-sm font-extrabold text-ink" htmlFor="qa-answer">{t('qa_your_answer')}</label>
            <textarea id="qa-answer" className={`${INPUT} min-h-[120px]`} maxLength={10000} value={text} onChange={(e) => setText(e.target.value)} />
            <button type="submit" disabled={busy || !text.trim()} className="h-10 rounded-[10px] bg-accent-fill px-5 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60">{t('qa_post_answer')}</button>
          </form>
        )
      ) : <button type="button" onClick={onLoginRequest} className="text-sm font-bold text-accent hover:underline">{t('qa_sign_in_to_answer')}</button>}
    </article>
  );
};

export default QuestionPage;
