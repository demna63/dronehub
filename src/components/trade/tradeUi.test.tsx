// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { Listing, TradeMessage, User } from '../../types';

const listings = vi.hoisted(() => ({
  getListing: vi.fn(), listingAction: vi.fn(), listingErrorKey: () => 'listing_err_generic',
}));
vi.mock('../../services/listingsService', () => listings);
vi.mock('../../services/dealsService', () => ({ getMyDeal: vi.fn(async () => null), requestDeal: vi.fn(), dealErrorKey: () => 'deal_action_failed' }));
vi.mock('../../services/threadsService', () => ({
  startThread: vi.fn(), threadIdFor: (l: string, b: string) => `${l}_${b}`, messageFits: (b: string) => b.trim().length > 0, threadErrorKey: () => 'thread_err_generic',
}));
vi.mock('firebase/firestore', async (orig) => ({ ...(await orig<object>()), getDoc: vi.fn(async () => ({ exists: () => false })), doc: vi.fn() }));
vi.mock('../../lib/firebase', () => ({ db: {} }));

import ListingCard from './ListingCard';
import ListingPage from './ListingPage';
import { MessageBubble } from './ThreadPage';

const EVIL = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
const listing = (extra: Partial<Listing> = {}): Listing => ({
  id: 'l1', sellerUid: 'seller', sellerName: EVIL, title: EVIL, description: `${EVIL}\nsecond line`, lang: 'en',
  category: 'goggles', brand: EVIL, model: 'X', condition: 'used', price: 1250, negotiable: true, region: 'tbilisi',
  photos: ['https://img/1.webp'], status: 'active', ...extra,
});
const wrap = (ui: React.ReactElement, path = '/') => render(
  <LanguageProvider><ToastProvider><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></ToastProvider></LanguageProvider>,
);
const user = (id: string) => ({ id, name: id, avatar: '' }) as unknown as User;

beforeEach(() => { window.localStorage.setItem('dhg_language', 'en'); delete (window as { __pwned?: number }).__pwned; });
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('XSS: listing and message text is inert', () => {
  it('ListingCard renders the title as text', () => {
    const { container } = wrap(<ListingCard listing={listing()} />);
    expect(screen.getByText(EVIL)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelectorAll('img')).toHaveLength(1); // the cover photo only
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('ListingPage renders title, description, brand and seller name as text', async () => {
    listings.getListing.mockResolvedValue(listing());
    const { container } = wrap(
      <Routes><Route path="/market/listing/:listingId" element={<ListingPage currentUser={null} onLoginRequest={() => undefined} />} /></Routes>,
      '/market/listing/l1',
    );
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(EVIL);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[onerror]')).toBeNull();
    expect(container.textContent).toContain('second line');
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('MessageBubble renders the body as text', () => {
    const m: TradeMessage = { id: 'm1', senderUid: 'a', body: EVIL };
    const { container } = wrap(<ol><MessageBubble message={m} mine={false} /></ol>);
    expect(screen.getByText(EVIL)).toBeInTheDocument();
    expect(container.querySelector('img, script')).toBeNull();
  });
});

describe('ListingPage', () => {
  const page = (currentUser: User | null) => wrap(
    <Routes><Route path="/market/listing/:listingId" element={<ListingPage currentUser={currentUser} onLoginRequest={() => undefined} />} /></Routes>,
    '/market/listing/l1',
  );

  it('a visitor sees price, the safety note, "I want to buy" and "Message"', async () => {
    listings.getListing.mockResolvedValue(listing({ title: 'Goggles X' }));
    page(null);
    expect(await screen.findByText(/1,250 ₾/)).toBeInTheDocument();
    expect(screen.getAllByRole('note').some((n) => /Do not pay in advance/.test(n.textContent ?? ''))).toBe(true);
    expect(screen.getByRole('button', { name: 'Message' })).toBeInTheDocument();
  });

  it('the seller gets controls instead, and removal needs a second click', async () => {
    listings.getListing.mockResolvedValue(listing({ title: 'Goggles X' }));
    listings.listingAction.mockResolvedValue({ status: 'removed' });
    page(user('seller'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(listings.listingAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(listings.listingAction).toHaveBeenCalledWith('l1', 'remove'));
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
  });

  it('an unknown listing says so', async () => {
    listings.getListing.mockResolvedValue(null);
    page(null);
    expect(await screen.findByText(/does not exist/)).toBeInTheDocument();
  });
});

describe('MarketplaceRulesPage', () => {
  it('renders every rule and source from MARKETPLACE_POLICY, links open safely', async () => {
    const { default: Page } = await import('./MarketplaceRulesPage');
    const { MARKETPLACE_POLICY } = await import('../../config/marketplace-policy');
    const { container } = wrap(<Page />);
    for (const r of [...MARKETPLACE_POLICY.prohibited, ...MARKETPLACE_POLICY.restricted]) expect(screen.getByText(r.title.en)).toBeInTheDocument();
    expect(screen.getByText(MARKETPLACE_POLICY.sellerDeclaration.en)).toBeInTheDocument();
    expect(screen.getByText(MARKETPLACE_POLICY.shippingWarnings.lipo.text.en)).toBeInTheDocument();
    const links = [...container.querySelectorAll('a[target="_blank"]')];
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });
});

describe('ListingEditor (new)', () => {
  it('tells the seller that photos come right after saving the draft', async () => {
    vi.doMock('../../services/buildsService', () => ({ getBuild: vi.fn() }));
    const { default: Editor } = await import('./ListingEditor');
    wrap(<Routes><Route path="/market/new" element={<Editor currentUser={user('seller')} onLoginRequest={() => undefined} />} /></Routes>, '/market/new');
    expect(await screen.findByText(/You add photos after saving the draft/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save as draft' })).toBeDisabled(); // empty form, no declaration
  });
});
