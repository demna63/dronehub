import React, { startTransition, useCallback, useLayoutEffect, useState, type ReactNode } from 'react';
import { Router, UNSAFE_createBrowserHistory as createBrowserHistory } from 'react-router-dom';
import { LanguageProvider } from '../contexts/LanguageContext';
import type { Language } from '../utils/translations';
import {
  languageFromPathname,
  localizePath,
  readLanguagePreference,
  routerBasename,
} from '../utils/locale';

type BrowserHistory = ReturnType<typeof createBrowserHistory>;

interface HistoryState {
  action: BrowserHistory['action'];
  location: BrowserHistory['location'];
}

/**
 * The browser history, after honouring a stored language preference.
 *
 * A visitor who picked English and then opens a Georgian link (or the bare
 * domain) lands on the same page in English. Crawlers keep no storage, so they
 * always get exactly the URL they asked for.
 */
const createAppHistory = (): BrowserHistory => {
  const history = createBrowserHistory({ window, v5Compat: true });
  const { pathname, search, hash, state } = history.location;
  const preferred = readLanguagePreference();
  if (preferred && preferred !== languageFromPathname(pathname)) {
    history.replace(`${localizePath(pathname, preferred)}${search}${hash}`, state);
  }
  return history;
};

/**
 * `BrowserRouter`, with the language taken from the same location state.
 *
 * Language and router basename are both derived from one `location`, so they
 * can never disagree for a render. Driving them from two sources (a language
 * state plus BrowserRouter's own) leaves a frame where the basename is `/en`
 * and the location is still `/tools` — React Router renders nothing for a
 * location outside its basename — or the reverse, which renders NotFound.
 *
 * A switch replaces the current entry rather than pushing one: changing
 * language is not navigation, so Back still goes to the previous page. That
 * page keeps the language it was visited in, and the language follows it,
 * because it is read from the URL on every history change.
 *
 * Mirrors BrowserRouter's own implementation (same history factory, same
 * layout-effect subscription, updates in a transition so lazy routes keep the
 * old screen instead of flashing the Suspense fallback).
 */
export const LocaleRouter: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [history] = useState(createAppHistory);
  const [state, setState] = useState<HistoryState>(() => ({
    action: history.action,
    location: history.location,
  }));

  useLayoutEffect(
    () => history.listen(({ action, location }) => {
      startTransition(() => setState({ action, location }));
    }),
    [history],
  );

  const language = languageFromPathname(state.location.pathname);

  const switchLanguage = useCallback(
    (next: Language) => {
      const { pathname, search, hash, state: locationState } = history.location;
      if (languageFromPathname(pathname) === next) return;
      history.replace(`${localizePath(pathname, next)}${search}${hash}`, locationState);
    },
    [history],
  );

  return (
    <LanguageProvider language={language} onLanguageChange={switchLanguage}>
      <Router
        basename={routerBasename(language)}
        location={state.location}
        navigationType={state.action}
        navigator={history}
      >
        {children}
      </Router>
    </LanguageProvider>
  );
};
