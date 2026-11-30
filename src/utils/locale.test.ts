// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  languageFromPathname,
  localizePath,
  readLanguagePreference,
  routerBasename,
  stripLocale,
  writeLanguagePreference,
} from './locale';

describe('languageFromPathname', () => {
  it.each([
    ['/', 'ka'],
    ['/tools', 'ka'],
    ['/en', 'en'],
    ['/en/', 'en'],
    ['/en/tools/fresnel', 'en'],
    ['/english', 'ka'],
    ['/enduro/x', 'ka'],
  ])('%s → %s', (path, expected) => {
    expect(languageFromPathname(path)).toBe(expected);
  });
});

describe('stripLocale', () => {
  it.each([
    ['/en', '/'],
    ['/en/', '/'],
    ['/en/tools', '/tools'],
    ['/tools', '/tools'],
    ['/', '/'],
    ['/english', '/english'],
  ])('%s → %s', (path, expected) => {
    expect(stripLocale(path)).toBe(expected);
  });
});

describe('localizePath', () => {
  it('prefixes English and leaves Georgian at the root', () => {
    expect(localizePath('/', 'en')).toBe('/en');
    expect(localizePath('/tools', 'en')).toBe('/en/tools');
    expect(localizePath('/tools', 'ka')).toBe('/tools');
  });

  it('switches an already-prefixed path instead of stacking prefixes', () => {
    expect(localizePath('/en/tools', 'ka')).toBe('/tools');
    expect(localizePath('/en/tools', 'en')).toBe('/en/tools');
    expect(localizePath('/en', 'ka')).toBe('/');
  });
});

describe('routerBasename', () => {
  it('is the prefix, or the root for Georgian', () => {
    expect(routerBasename('en')).toBe('/en');
    expect(routerBasename('ka')).toBe('/');
  });
});

describe('language preference', () => {
  afterEach(() => window.localStorage.clear());

  it('round-trips and ignores junk', () => {
    expect(readLanguagePreference()).toBeNull();
    writeLanguagePreference('en');
    expect(readLanguagePreference()).toBe('en');
    window.localStorage.setItem('dhg_language', 'fr');
    expect(readLanguagePreference()).toBeNull();
  });
});
