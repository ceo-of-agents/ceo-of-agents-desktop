// The runtime of the interface language (src/shared/strings.ts) and the app-wide setting (src/main/ui-language.ts),
// on fixture locales kept outside src/shared/strings so that they never ship.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pl from './fixtures/locales/pl.json';
import pt from './fixtures/locales/pt.json';
import { formatDayMonth, formatNumber, monthName } from '../src/shared/format';
import { availableUiLanguages, intlLocale, matchUiLanguage, onUiLanguageChange, registerUiLocale, resolveUiLanguage, setUiLanguage, t, tn, uiLanguage } from '../src/shared/strings';
import { UiLanguageStore } from '../src/main/ui-language';

let undo: (() => void)[] = [];
beforeEach(() => {
  undo = [registerUiLocale('pt', pt), registerUiLocale('pl', pl)];
});
afterEach(() => {
  setUiLanguage('en');
  for (const f of undo) f();
});

describe('resolving a language', () => {
  it('uses the exact code, then the base language, then a regional variant of it, else English', () => {
    expect(resolveUiLanguage('pt')).toBe('pt');
    expect(resolveUiLanguage('pt-BR')).toBe('pt');
    expect(resolveUiLanguage('PT_br')).toBe('pt');
    expect(resolveUiLanguage('xx')).toBe('en');
    expect(resolveUiLanguage('')).toBe('en');
    const off = registerUiLocale('zh-Hant', { 'language.name': 'Traditional Chinese' });
    expect(matchUiLanguage('zh')).toBe('zh-Hant');
    expect(matchUiLanguage('zh-Hant')).toBe('zh-Hant');
    off();
  });
  it('takes the first language of a list that has a translation', () => {
    expect(resolveUiLanguage(['de-DE', 'pt-PT', 'en-US'])).toBe('pt');
    expect(resolveUiLanguage(['de-DE', 'fr-FR'])).toBe('en');
    expect(resolveUiLanguage([])).toBe('en');
  });
  it('lists the available languages by their own names, English first', () => {
    expect(availableUiLanguages().map((l) => l.code)).toEqual(['en', 'pl', 'pt']);
    expect(availableUiLanguages().find((l) => l.code === 'pt')?.name).toBe('Português');
  });
});

describe('setUiLanguage and the Intl tag', () => {
  it('sets the language and keeps the system region only for the same language', () => {
    setUiLanguage('pt-BR');
    expect([uiLanguage(), intlLocale()]).toEqual(['pt', 'pt-BR']);
    setUiLanguage(['de-DE', 'pt-PT', 'en-US']);
    expect([uiLanguage(), intlLocale()]).toEqual(['pt', 'pt-PT']);
    setUiLanguage(['en-GB']);
    expect([uiLanguage(), intlLocale()]).toEqual(['en', 'en-GB']);
    setUiLanguage('pl');
    expect(intlLocale()).toBe('pl');
  });
  it('tells subscribers once per change, not when nothing changed, and stops after unsubscribe', () => {
    const fn = vi.fn();
    const off = onUiLanguageChange(fn);
    setUiLanguage('pt');
    setUiLanguage('pt');
    expect(fn).toHaveBeenCalledTimes(1);
    setUiLanguage('en');
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    setUiLanguage('pt');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('t and tn', () => {
  it('uses the language, and English for a key the language lacks', () => {
    expect(t('settings.language')).toBe('Language');
    setUiLanguage('pt');
    expect(t('settings.language')).toBe('Idioma');
    expect(t('settings.tips')).toBe('Show tips in the side panel');
    expect(t('no.such.key')).toBe('no.such.key');
  });
  it('picks the plural form of the language, falling back to .many', () => {
    expect(tn('timeline.count', 1)).toBe('1 topic');
    expect(tn('timeline.count', 3)).toBe('3 topics');
    setUiLanguage('pt');
    expect(tn('timeline.count', 1)).toBe('1 tópico');
    expect(tn('timeline.count', 3)).toBe('3 tópicos');
    setUiLanguage('pl');
    expect(tn('timeline.count', 1)).toBe('1 temat');
    expect(tn('timeline.count', 3)).toBe('3 tematy');
    expect(tn('timeline.count', 5)).toBe('5 tematów');
    expect(tn('timeline.count', 1.5)).toBe('1.5 tematów');
  });
});

describe('dates and numbers follow the language', () => {
  const day = new Date(2026, 11, 14);
  it('names the month in the language and takes the word order from the format string', () => {
    expect(formatDayMonth(day, 'long', false)).toBe('14 December');
    setUiLanguage('pt');
    expect(monthName(11, 'long')).toBe('dezembro');
    expect(formatDayMonth(day, 'long', false)).toBe('14 de dezembro');
    expect(formatDayMonth(day, 'short', true)).toBe('14 de dez. de 2026');
  });
  it('groups numbers by the language', () => {
    expect(formatNumber(20000)).toBe('20,000');
    setUiLanguage('pt-PT');
    expect(formatNumber(20000)).toBe(new Intl.NumberFormat('pt-PT').format(20000));
  });
});

describe('the stored setting', () => {
  let dir: string;
  let system = ['pt-PT', 'en-US'];
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uilang-'));
    system = ['pt-PT', 'en-US'];
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = (onChange?: () => void) => new UiLanguageStore({ dataDir: dir, systemLanguages: () => system, onChange });

  it('defaults to the system language and falls back to English when it has no translation', () => {
    const s = store();
    expect(s.setting()).toBe('system');
    s.apply();
    expect(uiLanguage()).toBe('pt');
    system = ['de-DE'];
    s.apply();
    expect(uiLanguage()).toBe('en');
  });
  it('saves a language, applies it, tells the caller and reads it back', () => {
    const changed = vi.fn();
    const s = store(changed);
    const info = s.set('pl');
    expect(info).toMatchObject({ setting: 'pl', resolved: 'pl', system: 'pt', intl: 'pl' });
    expect(info?.available.map((l) => l.code)).toEqual(['en', 'pl', 'pt']);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(store().setting()).toBe('pl');
    expect(s.set('system')?.resolved).toBe('pt');
  });
  it('refuses a language the app does not have and keeps the old value', () => {
    const s = store();
    s.set('pl');
    expect(s.set('xx')).toBeNull();
    expect(s.setting()).toBe('pl');
  });
  it('treats an unreadable or odd file as the system language', () => {
    fs.writeFileSync(path.join(dir, 'ui-language.json'), '{ nope');
    expect(store().setting()).toBe('system');
    fs.writeFileSync(path.join(dir, 'ui-language.json'), JSON.stringify({ language: '../x' }));
    expect(store().setting()).toBe('system');
  });
});
