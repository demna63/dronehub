// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { EventRsvp, FlightEvent, User } from '../../types';

const service = vi.hoisted(() => ({
  getEvent: vi.fn(),
  listRsvps: vi.fn(),
  setRsvp: vi.fn(),
  cancelEvent: vi.fn(),
  checkInToEvent: vi.fn(),
  confirmAttendance: vi.fn(),
  currentPosition: vi.fn(),
}));

vi.mock('../../lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: async (path: string) => ({
    exists: () => true,
    get: (field: string) => (path.startsWith('spots/') ? (field === 'name' ? 'Lisi bando' : undefined)
      : field === 'name' ? path.split('/')[1] : ''),
  }),
}));
vi.mock('../../services/eventsService', () => service);

import EventPage from './EventPage';

const event: FlightEvent = {
  id: 'e1', hostUid: 'host', title: 'Sunday bando', spotId: 'spot1',
  startsAt: new Date('2026-12-06T10:00:00Z'), durationMin: 120, status: 'scheduled',
};
const user = (id: string) => ({ id, name: id, avatar: '', email: '', reputation: 0 }) as User;

const renderAs = (currentUser: User | null) =>
  render(
    <LanguageProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={['/events/e1']}>
          <Routes>
            <Route path="/events/:eventId" element={<EventPage currentUser={currentUser} onLoginRequest={() => {}} />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  window.localStorage.setItem('dhg_language', 'en');
  service.getEvent.mockResolvedValue(event);
  service.listRsvps.mockResolvedValue([
    { uid: 'pilot', status: 'going' },
    { uid: 'done', status: 'going', checkedIn: true, checkInMethod: 'geo' },
  ] satisfies EventRsvp[]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('EventPage', () => {
  it('lets the organiser confirm a pilot who is not yet checked in', async () => {
    service.confirmAttendance.mockResolvedValue({ status: 'counted', checkIns: 1, trustLevel: 0 });
    renderAs(user('host'));
    const button = await screen.findByRole('button', { name: 'Confirm attendance' });
    expect(screen.getAllByRole('button', { name: 'Confirm attendance' })).toHaveLength(1);
    fireEvent.click(button);
    await waitFor(() => expect(service.confirmAttendance).toHaveBeenCalledWith('e1', 'pilot'));
    // The organiser does not RSVP or check in to their own flight.
    expect(screen.queryByRole('button', { name: 'Check in on site' })).toBeNull();
  });

  it('gives a pilot RSVP and on-site check-in, never a confirm button', async () => {
    renderAs(user('pilot'));
    expect(await screen.findByRole('button', { name: 'Check in on site' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Going' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Confirm attendance' })).toBeNull();
  });

  it("explains the server's refusal in the reader's language", async () => {
    service.currentPosition.mockResolvedValue({ lat: 41.7, lng: 44.8 });
    service.checkInToEvent.mockRejectedValue({ code: 'functions/failed-precondition', details: { reason: 'too-far' } });
    renderAs(user('pilot'));
    fireEvent.click(await screen.findByRole('button', { name: 'Check in on site' }));
    expect(await screen.findByText('You are too far from the spot (more than 500 m).')).toBeInTheDocument();
  });

  it('shows the count, not the names, to a signed-out visitor', async () => {
    renderAs(null);
    expect(await screen.findByText('Going: 2')).toBeInTheDocument();
    expect(screen.getByText('Sign in to see who is going.')).toBeInTheDocument();
  });
});
