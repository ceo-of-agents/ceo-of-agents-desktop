// All user-facing text lives in one file per language (src/shared/strings/<lang>.json). English only for now.
import en from './strings/en.json';
import it from './strings/it.json';

export type StringKey = keyof typeof en;
const table: Record<string, string> = en;

/** Looks up a string and fills {placeholders}. Unknown keys return the key, so a missing string is visible. */
export function t(key: StringKey | string, vars: Record<string, string | number> = {}): string {
  const s = table[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** A string with a singular and a plural form: `<base>.one` when `count` is 1, else `<base>.many`. `{count}` is filled in. */
export function tn(base: string, count: number, vars: Record<string, string | number> = {}): string {
  return t(`${base}.${count === 1 ? 'one' : 'many'}`, { ...vars, count });
}

// Timeline text follows the org's chat language (Italian or English); the rest of the app stays English.
export type TimelineLocale = 'it' | 'en';
const itTable: Record<string, string> = it;

/** 'it' for "it" or "it-*" (any case), else 'en'. */
export function timelineLocale(lang: string | null | undefined): TimelineLocale {
  const l = (lang ?? '').trim().toLowerCase();
  return l === 'it' || l.startsWith('it-') || l.startsWith('it_') ? 'it' : 'en';
}

/** Timeline string in the given locale, placeholders filled. Italian falls back to English when a key is missing. */
export function tl(locale: TimelineLocale, key: string, vars: Record<string, string | number> = {}): string {
  const s = (locale === 'it' ? itTable[key] : undefined) ?? table[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Timeline string with singular/plural: `<base>.one` when `count` is 1, else `<base>.many`. */
export function tln(locale: TimelineLocale, base: string, count: number, vars: Record<string, string | number> = {}): string {
  return tl(locale, `${base}.${count === 1 ? 'one' : 'many'}`, { ...vars, count });
}
