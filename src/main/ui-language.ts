// The interface language: one app-wide value (not per org) kept in <dataDir>/ui-language.json as { "language": "system" | "<code>" }.
// 'system' follows the operating system's language. Main sets its own t() from it; the renderer is told through `getUiLanguage`
// and the `ui-language` event. The chat language of an org is a different setting (shared/languages.ts).
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './claude/local-settings';
import { availableUiLanguages, intlLocale, matchUiLanguage, resolveUiLanguage, setUiLanguage, uiLanguage } from '../shared/strings';
import { SYSTEM_LANGUAGE, type UiLanguageInfo } from '../shared/ui-language';

export interface UiLanguageOptions {
  dataDir: string;
  /** The system's languages, most preferred first. */
  systemLanguages: () => string[];
  /** Called after the language in use changed (rebuild the menu, tell the windows). */
  onChange?: (info: UiLanguageInfo) => void;
}

const CODE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export class UiLanguageStore {
  constructor(private readonly o: UiLanguageOptions) {}

  private file(): string {
    return path.join(this.o.dataDir, 'ui-language.json');
  }

  /** The stored setting; a missing, unreadable or odd file means 'system'. */
  setting(): string {
    try {
      const v = (JSON.parse(fs.readFileSync(this.file(), 'utf8')) as { language?: unknown }).language;
      return typeof v === 'string' && (v === SYSTEM_LANGUAGE || CODE.test(v)) ? v : SYSTEM_LANGUAGE;
    } catch {
      return SYSTEM_LANGUAGE;
    }
  }

  /** Sets main's own language from the stored setting. Call once at start, before the menu and the windows. */
  apply(): void {
    const s = this.setting();
    setUiLanguage(s === SYSTEM_LANGUAGE ? this.o.systemLanguages() : s);
  }

  info(): UiLanguageInfo {
    return { setting: this.setting(), resolved: uiLanguage(), system: resolveUiLanguage(this.o.systemLanguages()), intl: intlLocale(), available: availableUiLanguages() };
  }

  /** Saves and applies a new setting. A value that is neither 'system' nor an available language is refused (null). */
  set(setting: string): UiLanguageInfo | null {
    if (setting !== SYSTEM_LANGUAGE && (typeof setting !== 'string' || !matchUiLanguage(setting))) return null;
    writeFileAtomic(this.file(), JSON.stringify({ language: setting }, null, 2) + '\n');
    this.apply();
    const info = this.info();
    this.o.onChange?.(info);
    return info;
  }
}
