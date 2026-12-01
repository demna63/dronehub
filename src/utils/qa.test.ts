import { describe, expect, it } from 'vitest';
import { DEFAULT_QUESTION_FILTERS, filterQuestions, orderAnswers, parseTags } from './qa';
import type { Answer, Question } from '../types';

describe('qa utils', () => {
  it('parseTags normalises, dedupes and caps', () => {
    expect(parseTags('Propwash, filters ,  propwash, #rpm filter')).toEqual(['propwash', 'filters', 'rpm-filter']);
    expect(parseTags(Array.from({ length: 12 }, (_, i) => `t${i}`).join(','))).toHaveLength(8);
    expect(parseTags('x'.repeat(31))).toEqual([]);
  });

  it('filters by status, tag and discipline together', () => {
    const q = (id: string, extra: Partial<Question>): Question => ({ id, authorUid: 'a', title: id, body: '', lang: 'ka', status: 'open', ...extra });
    const list = [q('1', { tags: ['propwash'], discipline: 'freestyle' }), q('2', { status: 'answered', tags: ['propwash'] }), q('3', { tags: ['vtx'] })];
    expect(filterQuestions(list, { ...DEFAULT_QUESTION_FILTERS, tag: 'propwash' }).map((x) => x.id)).toEqual(['1', '2']);
    expect(filterQuestions(list, { ...DEFAULT_QUESTION_FILTERS, tag: 'propwash', status: 'open' }).map((x) => x.id)).toEqual(['1']);
    expect(filterQuestions(list, { ...DEFAULT_QUESTION_FILTERS, discipline: 'freestyle' }).map((x) => x.id)).toEqual(['1']);
  });

  it('orders the accepted answer first, then by score, then oldest', () => {
    const a = (id: string, voteScore: number, t: number): Answer & { t: number } => ({ id, authorUid: 'x', body: '', voteScore, t });
    const list = [a('low', 0, 1), a('top', 3, 2), a('acc', -1, 3), a('tie', 0, 0)];
    expect(orderAnswers(list, 'acc', (x) => (x as unknown as { t: number }).t).map((x) => x.id)).toEqual(['acc', 'top', 'tie', 'low']);
  });
});
