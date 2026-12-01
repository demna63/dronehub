import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where,
  type QueryConstraint,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Answer, Question } from '../types';
import type { QuestionFilters } from '../utils/qa';

/**
 * LEARN Q&A. Questions and answers are written by their authors (rules);
 * accepting an answer and voting go through callables, which keep
 * stats.learn.acceptedAnswers and the weighted scores consistent.
 */
const QUESTIONS = 'questions';

const toQuestion = (id: string, data: Record<string, unknown>): Question => ({ id, ...(data as Omit<Question, 'id'>) });
const toAnswer = (id: string, data: Record<string, unknown>): Answer => ({ id, ...(data as Omit<Answer, 'id'>) });

const callable = async <Req, Res>(name: string, data: Req): Promise<Res> => {
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<Req, Res>(name);
  return (await call(data)).data;
};

/**
 * One indexed filter server-side (tag, else discipline, else status, else
 * build); the caller narrows the rest with filterQuestions.
 */
export const listQuestions = async (f: QuestionFilters & { buildId?: string }, max = 50): Promise<Question[]> => {
  const filter: QueryConstraint[] = f.buildId ? [where('buildId', '==', f.buildId)]
    : f.tag ? [where('tags', 'array-contains', f.tag)]
      : f.discipline ? [where('discipline', '==', f.discipline)]
        : f.status !== 'all' ? [where('status', '==', f.status)] : [];
  const snap = await getDocs(query(collection(db, QUESTIONS), ...filter, orderBy('createdAt', 'desc'), limit(max)));
  return snap.docs.map((d) => toQuestion(d.id, d.data()));
};

export const getQuestion = async (id: string): Promise<Question | null> => {
  const snap = await getDoc(doc(db, QUESTIONS, id));
  return snap.exists() ? toQuestion(snap.id, snap.data()) : null;
};

export interface NewQuestion { title: string; body: string; lang: 'ka' | 'en'; tags: string[]; discipline?: string; buildId?: string }

export const createQuestion = async (authorUid: string, q: NewQuestion): Promise<string> => {
  const ref = await addDoc(collection(db, QUESTIONS), {
    authorUid, title: q.title.trim(), body: q.body.trim(), lang: q.lang, tags: q.tags, status: 'open', createdAt: serverTimestamp(),
    ...(q.discipline ? { discipline: q.discipline } : {}), ...(q.buildId ? { buildId: q.buildId } : {}),
  });
  return ref.id;
};

export const updateQuestion = (id: string, patch: Partial<Pick<Question, 'title' | 'body' | 'tags' | 'status'>>): Promise<void> =>
  updateDoc(doc(db, QUESTIONS, id), { ...patch, updatedAt: serverTimestamp() });

export const deleteQuestion = (id: string): Promise<void> => deleteDoc(doc(db, QUESTIONS, id));

export const listAnswers = async (questionId: string): Promise<Answer[]> => {
  const snap = await getDocs(query(collection(db, QUESTIONS, questionId, 'answers'), orderBy('createdAt', 'asc'), limit(200)));
  return snap.docs.map((d) => toAnswer(d.id, d.data()));
};

export const addAnswer = async (questionId: string, authorUid: string, body: string): Promise<string> => {
  const ref = await addDoc(collection(db, QUESTIONS, questionId, 'answers'), { authorUid, body: body.trim(), createdAt: serverTimestamp() });
  return ref.id;
};

export const updateAnswer = (questionId: string, answerId: string, body: string): Promise<void> =>
  updateDoc(doc(db, QUESTIONS, questionId, 'answers', answerId), { body: body.trim(), updatedAt: serverTimestamp() });

export const deleteAnswer = (questionId: string, answerId: string): Promise<void> =>
  deleteDoc(doc(db, QUESTIONS, questionId, 'answers', answerId));

/** The caller's own votes on these answers (votes are readable only by their owner). */
export const getMyVotes = async (questionId: string, answerIds: readonly string[], uid: string): Promise<Record<string, number>> => {
  const entries = await Promise.all(answerIds.map(async (id) => {
    const snap = await getDoc(doc(db, QUESTIONS, questionId, 'answers', id, 'votes', uid)).catch(() => null);
    return [id, snap?.exists() ? Number(snap.get('value')) || 0 : 0] as const;
  }));
  return Object.fromEntries(entries);
};

export const acceptAnswer = (questionId: string, answerId: string | null) =>
  callable<{ questionId: string; answerId: string | null }, { acceptedAnswerId: string | null }>('acceptAnswer', { questionId, answerId });

export const voteAnswer = (questionId: string, answerId: string, value: -1 | 0 | 1) =>
  callable<{ questionId: string; answerId: string; value: number }, { voteScore: number; voteCount: number }>('voteAnswer', { questionId, answerId, value });
