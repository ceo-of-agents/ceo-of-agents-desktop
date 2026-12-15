// The app-wide interface language setting, as main and renderer share it. Not the chat language of an org (languages.ts).
/** What the Settings view and the renderer need: the setting, the language it resolves to, and the choices. */
export interface UiLanguageInfo {
  /** 'system' (follow the system language, English when there is no translation of it) or a language code. */
  setting: string;
  /** The language in use: a code of `available`. */
  resolved: string;
  /** The language the system's own language resolves to (the one "System default" gives). */
  system: string;
  /** The Intl tag the interface formats dates and numbers with (the resolved language, with the system's region when it follows the system). */
  intl: string;
  available: { code: string; name: string }[];
}

export const SYSTEM_LANGUAGE = 'system';
