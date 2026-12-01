// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LanguageProvider } from '../contexts/LanguageContext';
import ErrorBoundary from './ErrorBoundary';

const Boom: React.FC = () => { throw new Error('boom'); };
const Fine: React.FC = () => <p>fine page</p>;

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ErrorBoundary', () => {
  it('a crash on one route does not stick to the next route', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(<LanguageProvider><ErrorBoundary resetKey="/map"><Boom /></ErrorBoundary></LanguageProvider>);
    expect(screen.queryByText('fine page')).toBeNull();
    rerender(<LanguageProvider><ErrorBoundary resetKey="/events"><Fine /></ErrorBoundary></LanguageProvider>);
    expect(screen.getByText('fine page')).toBeInTheDocument();
  });

  it('keeps the fallback while the route stays the same', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(<LanguageProvider><ErrorBoundary resetKey="/map"><Boom /></ErrorBoundary></LanguageProvider>);
    rerender(<LanguageProvider><ErrorBoundary resetKey="/map"><Fine /></ErrorBoundary></LanguageProvider>);
    expect(screen.queryByText('fine page')).toBeNull();
  });
});
