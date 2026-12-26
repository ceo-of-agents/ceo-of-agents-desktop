// The width the person chose for the side panel: one per computer (it depends on the screen), in localStorage. Absent means the
// default. The design system's AppShell draws the handle and keeps the width inside the range of the window, so nothing here
// looks at the window: the saved value changes only when the person changes it.
import { useState } from 'react';
import type { SideResize } from '@ceo-of-agents/design-system';
import { formatNumber } from '../shared/format';
import { t } from '../shared/strings';
import type { KeyValueStorage } from './logic';

export const SIDE_WIDTH_KEY = 'coa.sideWidth';
/** The side area while it shows a result has a width of its own. */
export const PREVIEW_WIDTH_KEY = 'coa.previewWidth';

/** The saved width in px, or null (the default) when there is none, it is not a whole number or storage cannot be read. */
export function loadSideWidth(storage: KeyValueStorage, key: string = SIDE_WIDTH_KEY): number | null {
  try {
    const raw = storage.getItem(key);
    const px = raw && /^\d+$/.test(raw) ? Number(raw) : 0;
    return px > 0 && Number.isSafeInteger(px) ? px : null;
  } catch {
    return null;
  }
}

/** Stores the width; null removes it, so a later default reaches this computer. */
export function saveSideWidth(storage: KeyValueStorage, px: number | null, key: string = SIDE_WIDTH_KEY): void {
  try {
    if (px === null) storage.removeItem?.(key);
    else storage.setItem(key, String(Math.round(px)));
  } catch {
    // storage full or blocked: the width just is not remembered
  }
}

/** `localStorage` itself can throw when it is blocked. */
const browserStorage: KeyValueStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

function useSavedWidth(storage: KeyValueStorage, key: string, label: string): SideResize {
  const [width, setWidth] = useState(() => loadSideWidth(storage, key));
  return {
    width,
    label,
    valueText: (px) => t('panel.resize.value', { n: formatNumber(px) }),
    hint: t('panel.resize.hint'),
    onCommit: (px) => {
      saveSideWidth(storage, px, key);
      setWidth(px);
    },
  };
}

/** The `sideResize` of the AppShell. `disabled` (no handle) is for the caller to add. */
export const useSideResize = (storage: KeyValueStorage = browserStorage): SideResize => useSavedWidth(storage, SIDE_WIDTH_KEY, t('panel.resize'));

/** The `previewResize` of the AppShell: absent means half of the chat and the side area (the design system's rule). */
export const usePreviewResize = (storage: KeyValueStorage = browserStorage): SideResize => useSavedWidth(storage, PREVIEW_WIDTH_KEY, t('result.resize'));
