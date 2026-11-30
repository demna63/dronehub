// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LanguageProvider } from '../../contexts/LanguageContext';
import SafetyNotice from './SafetyNotice';
import { AIRSPACE_LINKS, activeAirspaceLinks } from '../../config/airspaceLinks';

const renderWith = (spot?: { type: string; permission: string }) =>
  render(<LanguageProvider><SafetyNotice spot={spot} /></LanguageProvider>);

beforeEach(() => { window.localStorage.setItem('dhg_language', 'en'); });
afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('SafetyNotice', () => {
  it.each([
    ['a bando', { type: 'bando', permission: 'unknown' }, /get the owner's permission/],
    ['ask-owner land', { type: 'field', permission: 'ask-owner' }, /get the owner's permission/],
    ['private, no access', { type: 'field', permission: 'private' }, /does not allow access/],
  ])('warns about permission on %s', (_l, spot, text) => {
    renderWith(spot);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('a public field gets the airspace note only', () => {
    renderWith({ type: 'field', permission: 'public' });
    expect(screen.getAllByRole('note')).toHaveLength(1);
    expect(screen.getByText(/Check airspace restrictions/)).toBeInTheDocument();
  });

  it('links only the airspace sources that have an address, in a new tab', () => {
    renderWith();
    const links = screen.queryAllByRole('link');
    expect(links).toHaveLength(activeAirspaceLinks().length);
    links.forEach((a) => {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    });
  });
});

describe('airspace links', () => {
  it('every address is https', () => {
    AIRSPACE_LINKS.filter((l) => l.url).forEach((l) => expect(l.url).toMatch(/^https:\/\//));
  });
});
