// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { Answer, Question, User } from '../../types';

const svc = vi.hoisted(() => ({
  getQuestion: vi.fn(), listAnswers: vi.fn(), getMyVotes: vi.fn(), acceptAnswer: vi.fn(), voteAnswer: vi.fn(),
  addAnswer: vi.fn(), updateAnswer: vi.fn(), deleteAnswer: vi.fn(), updateQuestion: vi.fn(), deleteQuestion: vi.fn(),
}));
vi.mock('../../services/qaService', () => svc);
vi.mock('../../services/buildsService', () => ({ getBuild: async () => ({ id: 'b1', title: 'Apex 5' }) }));
vi.mock('../../hooks/usePilotNames', () => ({ usePilotNames: () => ({}) }));
vi.mock('../../hooks/useIsModerator', () => ({ useIsModerator: () => false }));

import QuestionPage from './QuestionPage';

const question: Question = { id: 'q1', authorUid: 'asker', title: 'Propwash on 5"', body: 'Details', lang: 'en', status: 'answered', acceptedAnswerId: 'a2', buildId: 'b1', tags: ['propwash'] };
const answers: Answer[] = [
  { id: 'a1', authorUid: 'bob', body: 'Top voted', voteScore: 5 },
  { id: 'a2', authorUid: 'carol', body: 'Accepted one', voteScore: 1 },
];
const user = (id: string) => ({ id, name: id }) as User;
const renderAs = (me: User | null) => render(
  <LanguageProvider><ToastProvider><MemoryRouter initialEntries={['/questions/q1']}>
    <Routes><Route path="/questions/:questionId" element={<QuestionPage currentUser={me} onLoginRequest={() => {}} />} /></Routes>
  </MemoryRouter></ToastProvider></LanguageProvider>,
);

beforeEach(() => {
  window.localStorage.setItem('dhg_language', 'en');
  svc.getQuestion.mockResolvedValue(question);
  svc.listAnswers.mockResolvedValue(answers);
  svc.getMyVotes.mockResolvedValue({});
  svc.acceptAnswer.mockResolvedValue({ acceptedAnswerId: 'a1' });
  svc.voteAnswer.mockResolvedValue({ voteScore: 6, voteCount: 2 });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('QuestionPage', () => {
  it('shows the accepted answer first, above a higher-voted one, and links the build', async () => {
    renderAs(null);
    await screen.findByText('Accepted one');
    const items = screen.getAllByRole('listitem');
    expect(within(items[0]).getByText('Accepted one')).toBeInTheDocument();
    expect(within(items[0]).getByText('Accepted answer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Apex 5' })).toHaveAttribute('href', '/builds/b1');
  });

  it('only the question author can accept, through the callable', async () => {
    renderAs(user('bob'));
    await screen.findByText('Top voted');
    expect(screen.queryByRole('button', { name: 'Mark as accepted' })).toBeNull();
    cleanup();
    renderAs(user('asker'));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as accepted' }));
    await waitFor(() => expect(svc.acceptAnswer).toHaveBeenCalledWith('q1', 'a1'));
  });

  it('votes go through the callable; your own answer has no vote buttons enabled', async () => {
    renderAs(user('carol'));
    await screen.findByText('Top voted');
    const [upOnA2, , upOnA1] = [
      ...within(screen.getAllByRole('listitem')[0]).getAllByRole('button', { name: /Vote/ }),
      ...within(screen.getAllByRole('listitem')[1]).getAllByRole('button', { name: /Vote/ }),
    ];
    expect(upOnA2).toBeDisabled();
    fireEvent.click(upOnA1);
    await waitFor(() => expect(svc.voteAnswer).toHaveBeenCalledWith('q1', 'a1', 1));
  });

  it('a closed question takes no new answers', async () => {
    svc.getQuestion.mockResolvedValue({ ...question, status: 'closed' });
    renderAs(user('bob'));
    expect(await screen.findByText('This question is closed to new answers.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Your answer')).toBeNull();
  });
});
