// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { FlySpot, User } from '../../types';

const spots = vi.hoisted(() => ({ listPendingSpots: vi.fn(), moderateSpot: vi.fn() }));
const mod = vi.hoisted(() => ({ listOpenReports: vi.fn(), closeReport: vi.fn(), moderateUser: vi.fn(), moderateListing: vi.fn() }));
const listings = vi.hoisted(() => ({ listPendingListings: vi.fn() }));

vi.mock('../../services/spotsService', () => spots);
vi.mock('../../services/moderationService', () => mod);
vi.mock('../../services/listingsService', () => listings);
vi.mock('../../hooks/useIsModerator', () => ({ useIsModerator: () => true }));

import ModerationPage from './ModerationPage';

const pending: FlySpot = {
  id: 's1', name: 'Mtatsminda field', lat: 41.69, lng: 44.78, type: 'field', permission: 'ask-owner',
  access: 'open', visibility: 'public', moderationStatus: 'pending', authorId: 'newbie',
};
const me = { id: 'mod', name: 'mod', avatar: '', email: '', reputation: 0 } as User;

const renderPage = () => render(
  <LanguageProvider>
    <ToastProvider>
      <MemoryRouter><ModerationPage currentUser={me} authPending={false} /></MemoryRouter>
    </ToastProvider>
  </LanguageProvider>,
);

beforeEach(() => {
  window.localStorage.setItem('dhg_language', 'en');
  mod.listOpenReports.mockResolvedValue([]);
  spots.listPendingSpots.mockResolvedValue([pending]);
  spots.moderateSpot.mockResolvedValue(undefined);
  listings.listPendingListings.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('pending spots', () => {
  it('approves in one tap and removes the pin from the queue', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(spots.moderateSpot).toHaveBeenCalledWith('s1', 'mod', 'approved'));
    await waitFor(() => expect(screen.queryByText('Mtatsminda field')).not.toBeInTheDocument());
  });

  it('rejects only after the inline confirmation', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(spots.moderateSpot).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, reject' }));
    await waitFor(() => expect(spots.moderateSpot).toHaveBeenCalledWith('s1', 'mod', 'rejected'));
  });

  it('says so when the queue is empty', async () => {
    spots.listPendingSpots.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No spots awaiting review.')).toBeInTheDocument();
  });
});

describe('listings awaiting moderation', () => {
  const waiting = {
    id: 'l1', sellerUid: 'seller', title: 'Thermal camera', description: 'FLIR core', status: 'pending-review',
    moderation: { reason: 'restricted-category', flags: [{ ruleId: 'thermal-night-vision', kind: 'restricted', keyword: 'thermal' }] },
  };

  it('shows the rule that flagged it and approves in one tap', async () => {
    spots.listPendingSpots.mockResolvedValue([]);
    listings.listPendingListings.mockResolvedValue([waiting]);
    mod.moderateListing.mockResolvedValue({ status: 'active', reportsClosed: 0 });
    renderPage();
    expect(await screen.findByText(/Thermal and night-vision cameras/)).toBeInTheDocument();
    expect(screen.getByText(/Restricted category/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mod.moderateListing).toHaveBeenCalledWith('l1', 'approve'));
  });

  it('removes only after the inline confirmation', async () => {
    spots.listPendingSpots.mockResolvedValue([]);
    listings.listPendingListings.mockResolvedValue([waiting]);
    mod.moderateListing.mockResolvedValue({ status: 'removed', reportsClosed: 0 });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove listing' }));
    expect(mod.moderateListing).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, reject' }));
    await waitFor(() => expect(mod.moderateListing).toHaveBeenCalledWith('l1', 'remove'));
  });
});
