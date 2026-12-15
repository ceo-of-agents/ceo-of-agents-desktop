// All interface text lives in one file per language (src/shared/strings/<code>.json); en.json is the source and the fallback.
// Other languages are found at build time (scripts/locales-plugin.mjs): adding one is adding one file, no code change.
// Text that comes from the org's files or that agents write is never looked up here.
import en from './strings/en.json';
import extra from 'virtual:ui-locales';

export type StringKey = keyof typeof en;
type Table = Record<string, string>;
const tables: Record<string, Table> = { ...extra, en };

let language = 'en';
/** The tag Intl uses: the language, with the system's region when the system language is the one in use ("en-GB"). */
let intl = 'en';
const listeners = new Set<() => void>();

const normalize = (code: string): string => code.replace(/_/g, '-').trim();
const baseOf = (code: string): string => code.split('-')[0].toLowerCase();
const findCode = (code: string): string | null => Object.keys(tables).find((c) => c.toLowerCase() === code.toLowerCase()) ?? null;

/** The available language that serves `code`: the exact code, else its base language ("pt-BR" gives "pt"), else a regional variant of the base ("pt" gives "pt-BR"). Null when none. */
export function matchUiLanguage(code: string): string | null {
  const c = normalize(code);
  if (!c) return null;
  const exact = findCode(c);
  if (exact) return exact;
  const base = baseOf(c);
  return findCode(base) ?? Object.keys(tables).sort().find((x) => baseOf(x) === base) ?? null;
}

/** The first of the requested languages (the system's, in order of preference) that is available, else English. */
export function resolveUiLanguage(requested: string | readonly string[]): string {
  for (const code of typeof requested === 'string' ? [requested] : requested) {
    const m = matchUiLanguage(code);
    if (m) return m;
  }
  return 'en';
}

/**
 * Sets the language of the interface (resolved as `resolveUiLanguage` does). With a list (the system's languages), the Intl
 * tag keeps the region of the first entry in the chosen language ("en-GB": 24-hour clock); with one code it is that code (a region is kept when it is of the chosen language: "pt-BR" served by "pt").
 */
export function setUiLanguage(code: string | readonly string[]): void {
  const next = resolveUiLanguage(code);
  const from = typeof code === 'string' ? normalize(code) : normalize(code.find((c) => baseOf(normalize(c)) === baseOf(next)) ?? '');
  const nextIntl = from.includes('-') && baseOf(from) === baseOf(next) ? from : next;
  if (next === language && nextIntl === intl) return;
  language = next;
  intl = nextIntl;
  for (const fn of [...listeners]) fn();
}

/** The language code in use ("en"). */
export function uiLanguage(): string {
  return language;
}

/** The BCP 47 tag every date, month name, time and number of the interface is formatted with. */
export function intlLocale(): string {
  return intl;
}

/** The languages the app has a translation for, each with its own name (`language.name`), English first. */
export function availableUiLanguages(): { code: string; name: string }[] {
  return Object.keys(tables)
    .map((code) => ({ code, name: tables[code]['language.name'] || code }))
    .sort((a, b) => (a.code === 'en' ? -1 : b.code === 'en' ? 1 : a.name.localeCompare(b.name)));
}

/** Calls `fn` after the language changes. Returns the function that stops it. */
export function onUiLanguageChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Adds a translation at run time (for tests and tools; the app itself finds files at build time). Returns the function that removes it. */
export function registerUiLocale(code: string, table: Table): () => void {
  tables[code] = table;
  return () => {
    if (code !== 'en') delete tables[code];
  };
}

const fill = (s: string, vars: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/** Looks up a string and fills {placeholders}. A key missing in the current language uses English; an unknown key returns the key, so a missing string is visible. */
export function t(key: StringKey | string, vars: Record<string, string | number> = {}): string {
  return fill(tables[language][key] ?? (en as Table)[key] ?? key, vars);
}

/**
 * A string with plural forms: `<base>.<category>` for the language's plural category of `count` (Intl.PluralRules:
 * one, few, many, other...), else `<base>.many`. English has `.one` and `.many`; a language with more forms adds
 * keys such as `.few`. `{count}` is filled in.
 */
export function tn(base: string, count: number, vars: Record<string, string | number> = {}): string {
  let category = 'other';
  try {
    category = new Intl.PluralRules(intl).select(count);
  } catch {
    category = count === 1 ? 'one' : 'other';
  }
  const own = tables[language];
  for (const k of category === 'other' ? ['many'] : [category, 'many']) {
    if (own[`${base}.${k}`] !== undefined) return t(`${base}.${k}`, { ...vars, count });
  }
  return t(`${base}.${count === 1 ? 'one' : 'many'}`, { ...vars, count });
}

/** The locale the interface is formatted with (the Intl tag). Timeline code and the date helpers take it as a parameter. */
export type UiLocale = string;
export function uiLocale(): UiLocale {
  return intl;
}
/** The locale the timeline code formats dates and names with: the UI locale. */
export type TimelineLocale = UiLocale;
