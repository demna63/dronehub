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
  rsvpToEvent: vi.fn(),
  cancelEvent: vi.fn(),
  completeEvent: vi.fn(),
  updateEventDetails: vi.fn(),
  checkInToEvent: vi.fn(),
  confirmAttendance: vi.fn(),
  currentPosition: vi.fn(),
}));

vi.mock('../../services/eventsService', () => service);
vi.mock('../../services/spotsService', () => ({
  getSpot: async () => ({ id: 'spot1', name: 'Lisi bando', lat: 41.73, lng: 44.73, type: 'bando', permission: 'ask-owner' }),
}));
vi.mock('../../hooks/usePilotNames', () => ({ usePilotNames: () => ({}) }));

import EventPage from './EventPage';

const H = 3_600_000;
const event = (extra: Partial<FlightEvent> = {}): FlightEvent => ({
  id: 'e1', hostUid: 'host', title: 'Sunday bando', spotId: 'spot1', level: 'all', status: 'scheduled',
  startsAt: new Date(Date.now() + H), endsAt: new Date(Date.now() + 3 * H), capacity: 8, goingCount: 2, ...extra,
});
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
  service.getEvent.mockResolvedValue(event());
  service.listRsvps.mockResolvedValue([
    { uid: 'pilot', status: 'going' },
    { uid: 'done', status: 'going', checkedIn: true, checkInMethod: 'geo' },
  ] satisfies EventRsvp[]);
  service.rsvpToEvent.mockResolvedValue({ status: 'going', changed: true });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('EventPage', () => {
  it('the host confirms a pilot who has not checked in, and does not RSVP or check in', async () => {
    service.confirmAttendance.mockResolvedValue({ status: 'counted', checkIns: 1, trustLevel: 0 });
    renderAs(user('host'));
    const button = await screen.findByRole('button', { name: 'Confirm attendance' });
    expect(screen.getAllByRole('button', { name: 'Confirm attendance' })).toHaveLength(1);
    fireEvent.click(button);
    await waitFor(() => expect(service.confirmAttendance).toHaveBeenCalledWith('e1', 'pilot'));
    expect(screen.queryByRole('button', { name: 'Check in on site' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Going' })).toBeNull();
  });

  it('a co-host also confirms attendance, but not their own', async () => {
    service.getEvent.mockResolvedValue(event({ coHostUids: ['pilot'] }));
    renderAs(user('pilot'));
    await screen.findByRole('button', { name: 'Check in on site' });
    expect(screen.queryAllByRole('button', { name: 'Confirm attendance' })).toHaveLength(0);
  });

  it('RSVP goes through the callable; a full flight offers the waitlist', async () => {
    renderAs(user('newbie'));
    fireEvent.click(await screen.findByRole('button', { name: 'Going' }));
    await waitFor(() => expect(service.rsvpToEvent).toHaveBeenCalledWith('e1', true));
    cleanup();
    service.getEvent.mockResolvedValue(event({ capacity: 2, goingCount: 2 }));
    renderAs(user('newbie'));
    expect(await screen.findByRole('button', { name: 'Join the waitlist' })).toBeInTheDocument();
  });

  it('shows the waitlist position and lets the pilot leave', async () => {
    service.listRsvps.mockResolvedValue([
      { uid: 'w1', status: 'waitlist', waitlistedAt: new Date(1000) },
      { uid: 'me', status: 'waitlist', waitlistedAt: new Date(2000) },
    ] satisfies EventRsvp[]);
    renderAs(user('me'));
    expect(await screen.findByText('You are #2 on the waitlist')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave the waitlist' }));
    await waitFor(() => expect(service.rsvpToEvent).toHaveBeenCalledWith('e1', false));
  });

  it("explains the server's refusal in the reader's language", async () => {
    service.currentPosition.mockResolvedValue({ lat: 41.7, lng: 44.8 });
    service.checkInToEvent.mockRejectedValue({ code: 'functions/failed-precondition', details: { reason: 'too-far' } });
    renderAs(user('pilot'));
    fireEvent.click(await screen.findByRole('button', { name: 'Check in on site' }));
    expect(await screen.findByText('You are too far from the spot (more than 500 m).')).toBeInTheDocument();
  });

  it('no check-in button before the window opens', async () => {
    service.getEvent.mockResolvedValue(event({ startsAt: new Date(Date.now() + 5 * H), endsAt: new Date(Date.now() + 7 * H) }));
    renderAs(user('pilot'));
    await screen.findByText('Sunday bando');
    expect(screen.queryByRole('button', { name: 'Check in on site' })).toBeNull();
  });

  it('a signed-out visitor sees the count and the warnings, never names or the RSVP list', async () => {
    renderAs(null);
    expect(await screen.findByText('Sign in to see who is going.')).toBeInTheDocument();
    expect(service.listRsvps).not.toHaveBeenCalled();
    expect(screen.getByText(/get the owner's permission/)).toBeInTheDocument();
  });

  it('the host completes only after the start, with a confirmation step', async () => {
    service.getEvent.mockResolvedValue(event({ startsAt: new Date(Date.now() - H), endsAt: new Date(Date.now() + H) }));
    service.completeEvent.mockResolvedValue({ status: 'completed', hostCounted: true });
    renderAs(user('host'));
    fireEvent.click(await screen.findByRole('button', { name: 'Close the flight' }));
    expect(service.completeEvent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, close it' }));
    await waitFor(() => expect(service.completeEvent).toHaveBeenCalledWith('e1'));
  });

  it('offers a calendar file', async () => {
    renderAs(null);
    expect(await screen.findByRole('button', { name: 'Add to calendar' })).toBeInTheDocument();
  });
});
