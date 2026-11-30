// @vitest-environment jsdom
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { LocaleRouter } from './LocaleRouter';
import { useLanguage } from '../contexts/useLanguage';

/** Local state that a remount would reset — proves a switch keeps the tree. */
const Counter: React.FC = () => {
  const [count, setCount] = useState(0);
  return <button type="button" onClick={() => setCount((c) => c + 1)}>count {count}</button>;
};

const Probe: React.FC = () => {
  const { language, toggleLanguage, t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <span data-testid="lang">{language}</span>
      <span data-testid="route">{location.pathname}</span>
      <span data-testid="label">{t('nav_home')}</span>
      <button type="button" onClick={toggleLanguage}>switch</button>
      <button type="button" onClick={() => navigate('/market')}>go market</button>
      <Link to="/tools/fresnel">fresnel</Link>
    </div>
  );
};

const renderAt = (url: string) => {
  window.history.replaceState(null, '', url);
  return render(
    <LocaleRouter>
      <Probe />
      <Routes>
        <Route path="/" element={<p>home</p>} />
        <Route path="/tools/*" element={<Counter />} />
        <Route path="/market" element={<p>market</p>} />
        <Route path="*" element={<p>not found</p>} />
      </Routes>
    </LocaleRouter>,
  );
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('LocaleRouter', () => {
  it('reads the language from the URL and strips the prefix for routes', () => {
    renderAt('/en/tools/fresnel');
    expect(screen.getByTestId('lang')).toHaveTextContent('en');
    expect(screen.getByTestId('route')).toHaveTextContent('/tools/fresnel');
    expect(screen.getByTestId('label')).toHaveTextContent('Home');
    expect(document.documentElement.lang).toBe('en');
  });

  it('serves Georgian at the root', () => {
    renderAt('/');
    expect(screen.getByTestId('lang')).toHaveTextContent('ka');
    expect(screen.getByText('home')).toBeInTheDocument();
  });

  it('keeps links and navigation inside the active language', () => {
    renderAt('/en');
    expect(screen.getByRole('link', { name: 'fresnel' })).toHaveAttribute('href', '/en/tools/fresnel');
    fireEvent.click(screen.getByText('go market'));
    expect(window.location.pathname).toBe('/en/market');
    expect(screen.getByText('market')).toBeInTheDocument();
  });

  it('switches in place: same route, same component state, counterpart URL', async () => {
    renderAt('/tools/fresnel?x=1#a');
    fireEvent.click(screen.getByText('count 0'));
    await act(async () => { fireEvent.click(screen.getByText('switch')); });

    expect(window.location.pathname).toBe('/en/tools/fresnel');
    expect(window.location.search).toBe('?x=1');
    expect(window.location.hash).toBe('#a');
    expect(screen.getByTestId('lang')).toHaveTextContent('en');
    expect(screen.getByText('count 1')).toBeInTheDocument();
    expect(window.localStorage.getItem('dhg_language')).toBe('en');

    await act(async () => { fireEvent.click(screen.getByText('switch')); });
    expect(window.location.pathname).toBe('/tools/fresnel');
    expect(screen.getByTestId('lang')).toHaveTextContent('ka');
  });

  it('follows the URL on Back, across a language boundary', async () => {
    renderAt('/');
    fireEvent.click(screen.getByText('go market'));
    await act(async () => { fireEvent.click(screen.getByText('switch')); });
    expect(window.location.pathname).toBe('/en/market');

    await act(async () => {
      window.history.back();
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    });
    expect(window.location.pathname).toBe('/');
    expect(screen.getByTestId('lang')).toHaveTextContent('ka');
    expect(screen.getByText('home')).toBeInTheDocument();
  });

  it('honours a stored choice on entry, without writing one for a visit', () => {
    window.localStorage.setItem('dhg_language', 'en');
    renderAt('/market');
    expect(window.location.pathname).toBe('/en/market');
    expect(screen.getByTestId('lang')).toHaveTextContent('en');
    cleanup();
    window.localStorage.clear();
    renderAt('/en/market');
    expect(window.localStorage.getItem('dhg_language')).toBeNull();
  });
});
