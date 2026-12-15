// The interface language in the renderer. `startUiLanguage` runs before the first render; after that a change (the setting in
// Settings, or the system language when the setting is "system") arrives as a `ui-language` event and re-renders the tree in place.
import { useSyncExternalStore } from 'react';
import { intlLocale, onUiLanguageChange, setUiLanguage, uiLanguage } from '../shared/strings';
import type { UiLanguageInfo } from '../shared/ui-language';
import { api } from './api';

/** The info of the last answer from main (the setting and the choices), for the Settings view. */
let last: UiLanguageInfo | null = null;
const infoListeners = new Set<() => void>();

export function applyUiLanguageInfo(info: UiLanguageInfo): void {
  last = info;
  setUiLanguage(info.intl);
  for (const fn of [...infoListeners]) fn();
}

/** Reads the language from main and applies it. Never throws: on a failure the interface stays in English. */
export async function startUiLanguage(): Promise<void> {
  try {
    applyUiLanguageInfo(await api().getUiLanguage());
  } catch {
    // English stays in use
  }
  try {
    api().onEvent((e) => {
      if (e.type === 'ui-language') applyUiLanguageInfo(e.info);
    });
  } catch {
    // no event channel (a harness without one)
  }
}

/**
 * Re-renders the component when the interface language changes. Call it at the App root, and in every component wrapped in
 * React.memo that shows interface text or dates (a memoized component does not re-render with its parent). Returns the language.
 */
export function useUiLanguage(): string {
  const snapshot = () => `${uiLanguage()}|${intlLocale()}`;
  useSyncExternalStore(onUiLanguageChange, snapshot, snapshot);
  return uiLanguage();
}

/** The last info main sent (null before the first answer), kept current by events. */
export function useUiLanguageInfo(): UiLanguageInfo | null {
  return useSyncExternalStore(
    (fn) => {
      infoListeners.add(fn);
      return () => void infoListeners.delete(fn);
    },
    () => last,
    () => last,
  );
}
