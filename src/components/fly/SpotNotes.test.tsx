// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { User } from '../../types';

const svc = vi.hoisted(() => ({
  getSpotNotes: vi.fn(), addSpotNote: vi.fn(), updateSpotNote: vi.fn(), deleteSpotNote: vi.fn(),
}));
vi.mock('../../services/spotsService', () => svc);
vi.mock('../../hooks/usePilotNames', () => ({ usePilotNames: () => ({ alice: { name: 'Alice', avatar: '' } }) }));

import SpotNotes from './SpotNotes';

const user = (id: string) => ({ id, name: id, avatar: '', email: '', reputation: 0 }) as User;
const renderAs = (me: User | null, opts: { canAdd?: boolean; isModerator?: boolean } = {}) => render(
  <LanguageProvider><ToastProvider><MemoryRouter>
    <SpotNotes spotId="s1" canAdd={opts.canAdd ?? true} currentUser={me} isModerator={opts.isModerator ?? false} onLoginRequest={() => {}} />
  </MemoryRouter></ToastProvider></LanguageProvider>,
);

beforeEach(() => {
  window.localStorage.setItem('dhg_language', 'en');
  svc.getSpotNotes.mockResolvedValue([{ id: 'n1', authorId: 'alice', text: 'North wind after 5pm' }]);
  svc.addSpotNote.mockResolvedValue('n2');
  svc.deleteSpotNote.mockResolvedValue(undefined);
  svc.updateSpotNote.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('SpotNotes', () => {
  it('the author edits and deletes (two steps)', async () => {
    renderAs(user('alice'));
    expect(await screen.findByText('North wind after 5pm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(svc.deleteSpotNote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(svc.deleteSpotNote).toHaveBeenCalledWith('s1', 'n1'));
  });

  it('another pilot sees no controls; a moderator can delete but not edit', async () => {
    renderAs(user('bob'));
    await screen.findByText('North wind after 5pm');
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    cleanup();
    renderAs(user('mod'), { isModerator: true });
    await screen.findByText('North wind after 5pm');
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('adds a note on an approved spot; none can be added to a pending one', async () => {
    renderAs(user('bob'));
    fireEvent.change(await screen.findByPlaceholderText(/Wind, access/), { target: { value: 'Gate locked on Sundays' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(svc.addSpotNote).toHaveBeenCalledWith('s1', 'bob', 'Gate locked on Sundays'));
    cleanup();
    renderAs(user('bob'), { canAdd: false });
    await screen.findByText('North wind after 5pm');
    expect(screen.queryByPlaceholderText(/Wind, access/)).toBeNull();
  });
});
