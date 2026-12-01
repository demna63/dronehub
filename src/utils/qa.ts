import type { Answer, Question } from '../types';

export const TAG_MAX = 8;
export const TAG_LEN = 30;

/** "Propwash, filters ,  propwash" → ["propwash", "filters"] */
export const parseTags = (input: string): string[] =>
  [...new Set(input.split(/[,\n#]/).map((t) => t.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, '-')).filter(Boolean))]
    .filter((t) => t.length <= TAG_LEN)
    .slice(0, TAG_MAX);

export interface QuestionFilters { status: 'all' | Question['status']; tag: string; discipline: string }
export const DEFAULT_QUESTION_FILTERS: QuestionFilters = { status: 'all', tag: '', discipline: '' };

export const filterQuestions = (list: readonly Question[], f: QuestionFilters): Question[] =>
  list.filter((q) => (f.status === 'all' || q.status === f.status)
    && (!f.tag || (q.tags ?? []).includes(f.tag))
    && (!f.discipline || q.discipline === f.discipline));

/** Accepted answer first, then by weighted score, then oldest first. */
export const orderAnswers = (answers: readonly Answer[], acceptedId: string | undefined, createdMs: (a: Answer) => number): Answer[] =>
  [...answers].sort((a, b) => {
    if (a.id === acceptedId) return -1;
    if (b.id === acceptedId) return 1;
    const d = (b.voteScore ?? 0) - (a.voteScore ?? 0);
    return d !== 0 ? d : createdMs(a) - createdMs(b);
  });
