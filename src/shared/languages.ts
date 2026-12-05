// The languages offered where a language is chosen (the chat language, the language of the hq files).
// Each is shown by its own name; the two-letter ISO 639-1 code is what the org stores.

export interface Language {
  code: string;
  /** The language's name in that language. */
  name: string;
}

export const LANGUAGES: readonly Language[] = [
  { code: 'en', name: 'English' },
  { code: 'it', name: 'Italiano' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'pl', name: 'Polski' },
  { code: 'cs', name: 'Čeština' },
  { code: 'ro', name: 'Română' },
  { code: 'hu', name: 'Magyar' },
  { code: 'el', name: 'Ελληνικά' },
  { code: 'sv', name: 'Svenska' },
  { code: 'da', name: 'Dansk' },
  { code: 'no', name: 'Norsk' },
  { code: 'fi', name: 'Suomi' },
  { code: 'tr', name: 'Türkçe' },
  { code: 'ru', name: 'Русский' },
  { code: 'uk', name: 'Українська' },
  { code: 'ar', name: 'العربية' },
  { code: 'he', name: 'עברית' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'zh', name: '中文' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
];

export const DEFAULT_LANGUAGE = 'en';

/** Locale subtags that have another code in the list (Norwegian Bokmål and Nynorsk are both "no"). */
const ALIASES: Record<string, string> = { nb: 'no', nn: 'no' };

/** The code of a language in the list, or null. */
export function knownLanguage(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().toLowerCase();
  return LANGUAGES.some((l) => l.code === c) ? c : null;
}

/** The list language of one locale ("it-IT", "pt_BR", "zh-Hans-CN"): its first subtag, or null when the list has none. */
export function languageOfLocale(locale: string | null | undefined): string | null {
  const first = (locale ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return knownLanguage(ALIASES[first] ?? first);
}

/** The first locale of the system's list that has a language in ours; English when none has (or the list is missing or empty). */
export function systemLanguage(locales: readonly (string | null | undefined)[] | null | undefined): string {
  if (!Array.isArray(locales)) return DEFAULT_LANGUAGE;
  for (const l of locales) {
    const code = languageOfLocale(l);
    if (code) return code;
  }
  return DEFAULT_LANGUAGE;
}

/** The name to show for a code; an unknown code is shown as it is. */
export function languageName(code: string): string {
  return LANGUAGES.find((l) => l.code === code.trim().toLowerCase())?.name ?? code;
}
