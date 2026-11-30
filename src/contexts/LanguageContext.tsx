import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { interpolate, translations, type Language } from '../utils/translations';
import { DEFAULT_LANGUAGE, otherLanguage, readLanguagePreference, writeLanguagePreference } from '../utils/locale';
import { LanguageContext } from './useLanguage';

interface LanguageProviderProps {
  children: ReactNode;
  /**
   * Controlled mode. In the app the language is part of the URL, so
   * `LocaleRouter` passes the one its location names and is told about
   * switches through `onLanguageChange`. Left out (tests, isolated trees),
   * the provider keeps its own state, seeded from the stored preference.
   */
  language?: Language;
  /** Required with `language`: must move `language` to `next`. */
  onLanguageChange?: (next: Language) => void;
}

export const LanguageProvider: React.FC<LanguageProviderProps> = ({
  children,
  language: controlledLanguage,
  onLanguageChange,
}) => {
  const [ownLanguage, setOwnLanguage] = useState<Language>(() => readLanguagePreference() ?? DEFAULT_LANGUAGE);
  const language = controlledLanguage ?? ownLanguage;

  useEffect(() => {
    // index.html hardcodes lang="ka". Leaving it there while the UI is English
    // tells screen readers and translation tooling the wrong language.
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback(
    (next: Language) => {
      if (next === language) return;
      // Only an explicit switch is a preference; arriving on an /en link is not.
      writeLanguagePreference(next);
      if (controlledLanguage !== undefined && onLanguageChange) {
        onLanguageChange(next);
      } else {
        setOwnLanguage(next);
      }
    },
    [language, controlledLanguage, onLanguageChange],
  );

  const toggleLanguage = useCallback(() => setLanguage(otherLanguage(language)), [language, setLanguage]);

  const t = useCallback((key: string, vars?: Record<string, string | number>): string => {
    const table = translations[language] as Record<string, string>;
    // Falling back to the key rather than to the other language: a missing
    // translation should look obviously missing, not silently ship Georgian
    // to an English reader.
    return interpolate(table[key] ?? key, vars);
  }, [language]);

  // Memoised: this provider wraps the entire app, so a fresh object here
  // invalidated every consumer on every render.
  const value = useMemo(
    () => ({ language, setLanguage, toggleLanguage, t }),
    [language, setLanguage, toggleLanguage, t],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};
