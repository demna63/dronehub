import type { Language } from './translations';

/**
 * URL ↔ language mapping.
 *
 * Georgian lives at the root and English under `/en`. The URL is the source of
 * truth for the active language: a crawler, a shared link and a hard refresh
 * all get the language the address names, and every route exists once per
 * language so each can carry its own title, description and canonical.
 *
 * Georgian keeps the unprefixed URLs it has always had, so nothing already
 * indexed or shared changes address.
 *
 * Pure and DOM-free (apart from the guarded preference helpers): this module
 * also runs at build time in `build/seoPrerender.ts`.
 */

export const DEFAULT_LANGUAGE: Language = 'ka';
export const LANGUAGES: readonly Language[] = ['ka', 'en'];

const PREFIX: Readonly<Record<Language, string>> = { ka: '', en: '/en' };

/** OpenGraph locale per language, for `og:locale` / `og:locale:alternate`. */
export const OG_LOCALE: Readonly<Record<Language, string>> = { ka: 'ka_GE', en: 'en_US' };

/** `/en` or `/en/…` — never `/english` or `/enduro`. */
const EN_PREFIX = /^\/en(?=\/|$)/;

export const isLanguage = (value: unknown): value is Language => value === 'ka' || value === 'en';

export const otherLanguage = (language: Language): Language => (language === 'ka' ? 'en' : 'ka');

export const languageFromPathname = (pathname: string): Language =>
  EN_PREFIX.test(pathname) ? 'en' : DEFAULT_LANGUAGE;

/** The route path without its language prefix: `/en/tools` → `/tools`, `/en` → `/`. */
export const stripLocale = (pathname: string): string => {
  const rest = pathname.replace(EN_PREFIX, '');
  return rest === '' ? '/' : rest;
};

/**
 * `path` in `language`. Accepts a path that already carries a prefix, so
 * switching `/en/tools` to Georgian yields `/tools`, not `/en/tools`.
 */
export const localizePath = (path: string, language: Language): string => {
  const bare = stripLocale(path);
  const prefix = PREFIX[language];
  if (!prefix) return bare;
  return bare === '/' ? prefix : `${prefix}${bare}`;
};

/**
 * The React Router basename for `language`. With it, every `<Link to="/x">`
 * and `navigate('/x')` in the app resolves inside the active language without
 * a single call site knowing languages exist.
 */
export const routerBasename = (language: Language): string => PREFIX[language] || '/';

const PREFERENCE_KEY = 'dhg_language';

/**
 * The language the visitor last picked with the switcher, if any.
 *
 * localStorage throws outright in some privacy configurations, so access is
 * guarded — a browser that blocks site data simply has no preference.
 */
export const readLanguagePreference = (): Language | null => {
  try {
    const stored = window.localStorage.getItem(PREFERENCE_KEY);
    return isLanguage(stored) ? stored : null;
  } catch {
    return null;
  }
};

/** Recorded on an explicit switch only — landing on an `/en` link is not a choice. */
export const writeLanguagePreference = (language: Language): void => {
  try {
    window.localStorage.setItem(PREFERENCE_KEY, language);
  } catch {
    /* storage blocked — the choice simply does not survive this session */
  }
};
