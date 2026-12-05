import { describe, expect, it } from 'vitest';
import { DEFAULT_LANGUAGE, LANGUAGES, knownLanguage, languageName, languageOfLocale, systemLanguage } from '../src/shared/languages';

describe('languages', () => {
  it('every entry has a two-letter lowercase code, a name, and no code twice', () => {
    for (const l of LANGUAGES) {
      expect(l.code).toMatch(/^[a-z]{2}$/);
      expect(l.name.trim()).not.toBe('');
    }
    expect(new Set(LANGUAGES.map((l) => l.code)).size).toBe(LANGUAGES.length);
  });
  it('shows names in their own language', () => {
    expect(languageName('it')).toBe('Italiano');
    expect(languageName('de')).toBe('Deutsch');
    expect(languageName('xx')).toBe('xx');
  });
  it('maps a locale to its language code', () => {
    expect(languageOfLocale('it-IT')).toBe('it');
    expect(languageOfLocale('pt_BR')).toBe('pt');
    expect(languageOfLocale('zh-Hans-CN')).toBe('zh');
    expect(languageOfLocale('nb-NO')).toBe('no');
    expect(languageOfLocale('en')).toBe('en');
    expect(languageOfLocale('xx-YY')).toBeNull();
    expect(languageOfLocale('')).toBeNull();
    expect(languageOfLocale(undefined)).toBeNull();
  });
  it('preselects from the system locales: the first known one, else English', () => {
    expect(systemLanguage(['it-IT', 'en-US'])).toBe('it');
    expect(systemLanguage(['xx-YY', 'fr-CA'])).toBe('fr');
    expect(systemLanguage(['xx'])).toBe(DEFAULT_LANGUAGE);
    expect(systemLanguage([])).toBe('en');
  });
  it('falls back to the default language for locales that are not in the list or are missing', () => {
    expect(systemLanguage(['pt-BR'])).toBe('pt');
    expect(systemLanguage(['zh-Hans'])).toBe('zh');
    expect(systemLanguage([''])).toBe(DEFAULT_LANGUAGE);
    expect(systemLanguage(['', undefined, null])).toBe(DEFAULT_LANGUAGE);
    expect(systemLanguage(['sw-KE', 'is-IS'])).toBe(DEFAULT_LANGUAGE);
    expect(systemLanguage(undefined)).toBe(DEFAULT_LANGUAGE);
    expect(systemLanguage(null)).toBe(DEFAULT_LANGUAGE);
  });
  it('knownLanguage only accepts codes of the list', () => {
    expect(knownLanguage(' ES ')).toBe('es');
    expect(knownLanguage('zz')).toBeNull();
    expect(knownLanguage('')).toBeNull();
  });
});
