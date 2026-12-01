// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { Deal, User } from '../../types';

const service = vi.hoisted(() => ({
  listMyDeals: vi.fn(),
  getContact: vi.fn(),
  hasReviewed: vi.fn(),
  acceptDeal: vi.fn(),
  declineDeal: vi.fn(),
  cancelDeal: vi.fn(),
  confirmDeal: vi.fn(),
  dealErrorKey: () => 'deal_action_failed',
  submitReview: vi.fn(),
  requestDeal: vi.fn(),
  saveMyContact: vi.fn(),
  roleIn: (deal: Deal, uid: string) => (deal.buyerUid === uid ? 'buyer' : 'seller'),
  counterpartOf: (deal: Deal, uid: string) => (deal.buyerUid === uid ? deal.sellerUid : deal.buyerUid),
}));

vi.mock('../../lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: async (path: string) => ({
    exists: () => true,
    get: (field: string) => (field === 'title' ? 'Mavic 3' : field === 'name' ? path.split('/')[1] : ''),
  }),
}));
vi.mock('../../services/dealsService', () => service);

import DealsPage from './DealsPage';

const deal = (extra: Partial<Deal>): Deal => ({
  id: 'l1_buyer', listingId: 'l1', buyerUid: 'buyer', sellerUid: 'seller', participants: ['buyer', 'seller'],
  status: 'requested', confirmedBy: { buyer: false, seller: false }, ...extra,
});
const user = (id: string) => ({ id, name: id, avatar: '', email: '', reputation: 0 }) as User;

const renderAs = (uid: string) =>
  render(
    <LanguageProvider>
      <ToastProvider>
        <MemoryRouter>
          <DealsPage currentUser={user(uid)} authPending={false} onLoginRequest={() => {}} />
        </MemoryRouter>
      </ToastProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  window.localStorage.setItem('dhg_language', 'en');
  service.getContact.mockImplementation(async (uid: string) =>
    (uid === 'seller' || uid === 'buyer' ? { phone: `+995 ${uid}`, telegram: '' } : null));
  service.hasReviewed.mockResolvedValue(false);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('DealsPage', () => {
  it('a request: the seller accepts or declines; no contact is shown yet', async () => {
    service.listMyDeals.mockResolvedValue([deal({})]);
    renderAs('seller');
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(service.acceptDeal).toHaveBeenCalledWith('l1_buyer'));
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    expect(screen.queryByText('+995 buyer')).toBeNull();
  });

  it('a request: the buyer waits and cannot accept their own request', async () => {
    service.listMyDeals.mockResolvedValue([deal({})]);
    renderAs('buyer');
    expect(await screen.findByText('Waiting for the seller to respond.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it("an accepted deal: each side sees the other's contact and confirms only its own half", async () => {
    service.listMyDeals.mockResolvedValue([deal({ status: 'accepted', confirmedBy: { buyer: true, seller: false } })]);
    renderAs('buyer');
    expect(await screen.findByText('+995 seller')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the other side to confirm.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'The deal happened' })).toBeNull();
  });

  it('both confirmed: a one-time review, no cancel', async () => {
    service.listMyDeals.mockResolvedValue([deal({ status: 'completed', confirmedBy: { buyer: true, seller: true } })]);
    renderAs('buyer');
    const send = await screen.findByRole('button', { name: 'Send review' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    fireEvent.click(send);
    await waitFor(() => expect(service.submitReview).toHaveBeenCalledWith(expect.objectContaining({ id: 'l1_buyer' }), 'buyer', 4, ''));
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});
