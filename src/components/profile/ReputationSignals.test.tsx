// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LanguageProvider } from '../../contexts/LanguageContext';
import ReputationSignals from './ReputationSignals';
import TrustBadges from './TrustBadges';
import type { ReputationStats } from '../../types';

const inEnglish = (ui: React.ReactElement) => render(<LanguageProvider>{ui}</LanguageProvider>);

beforeEach(() => window.localStorage.setItem('dhg_language', 'en'));
afterEach(() => { cleanup(); window.localStorage.clear(); });

const stats: ReputationStats = {
  fly: { checkIns: 14, eventsHosted: 2, last12m: { checkIns: 5, eventsHosted: 1 } },
  learn: { builds: 3, postScoreCount: 9, postScoreAvg: 4.2, last12m: { builds: 1, postScoreCount: 2, postScoreAvg: 3.5 } },
  trade: { dealsConfirmed: 6, reviewCount: 4, reviewAvg: 4.8, last12m: { dealsConfirmed: 1, reviewCount: 1, reviewAvg: 5 } },
};

describe('ReputationSignals', () => {
  it('shows three plain signals on one line', () => {
    inEnglish(<ReputationSignals stats={stats} />);
    expect(screen.getByRole('button')).toHaveTextContent('14 check-ins · 3 builds · 6 deals (4.8)');
  });

  it('opens the all-time / last-12-months breakdown on tap', () => {
    inEnglish(<ReputationSignals stats={stats} />);
    const button = screen.getByRole('button');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    const panel = screen.getByRole('region', { name: 'Reputation details' });
    expect(panel).toHaveTextContent('Verified check-ins145');
    expect(panel).toHaveTextContent('Deal reviews4 (4.8)1 (5.0)');
  });

  it('a new pilot reads as new, not as a row of zeros', () => {
    inEnglish(<ReputationSignals stats={undefined} />);
    expect(screen.getByText('New pilot — no verified activity yet.')).toBeInTheDocument();
    expect(screen.queryByText(/0 check-ins/)).toBeNull();
  });

  it('omits the review average when there are no reviews', () => {
    inEnglish(<ReputationSignals stats={{ trade: { dealsConfirmed: 2 } }} />);
    expect(screen.getByRole('button')).toHaveTextContent('0 check-ins · 0 builds · 2 deals');
  });
});

describe('TrustBadges', () => {
  it('level 0 says "new", never "untrusted"', () => {
    inEnglish(<TrustBadges />);
    expect(screen.getByText('New member')).toBeInTheDocument();
  });

  it('restriction is a neutral word with no reason', () => {
    inEnglish(<TrustBadges trustLevel={2} restricted />);
    expect(screen.getByText('Verified pilot')).toBeInTheDocument();
    expect(screen.getByText('Limited account')).toBeInTheDocument();
  });
});
