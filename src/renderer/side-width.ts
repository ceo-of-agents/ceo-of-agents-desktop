// The width the person chose for the side panel: one per computer (it depends on the screen), in localStorage. Absent means the
// default. The design system's AppShell draws the handle and keeps the width inside the range of the window, so nothing here
// looks at the window: the saved value changes only when the person changes it.
import { useState } from 'react';
import type { SideResize } from '@ceo-of-agents/design-system';
import { formatNumber } from '../shared/format';
import { t } from '../shared/strings';
import type { KeyValueStorage } from './logic';

export const SIDE_WIDTH_KEY = 'coa.sideWidth';

/** The saved width in px, or null (the default) when there is none, it is not a whole number or storage cannot be read. */
export function loadSideWidth(storage: KeyValueStorage): number | null {
  try {
    const raw = storage.getItem(SIDE_WIDTH_KEY);
    const px = raw && /^\d+$/.test(raw) ? Number(raw) : 0;
    return px > 0 && Number.isSafeInteger(px) ? px : null;
  } catch {
    return null;
  }
}

/** Stores the width; null removes it, so a later default reaches this computer. */
export function saveSideWidth(storage: KeyValueStorage, px: number | null): void {
  try {
    if (px === null) storage.removeItem?.(SIDE_WIDTH_KEY);
    else storage.setItem(SIDE_WIDTH_KEY, String(Math.round(px)));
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

/** The `sideResize` of the AppShell. `disabled` (no handle) is for the caller to add. */
export function useSideResize(storage: KeyValueStorage = browserStorage): SideResize {
  const [width, setWidth] = useState(() => loadSideWidth(storage));
  return {
    width,
    label: t('panel.resize'),
    valueText: (px) => t('panel.resize.value', { n: formatNumber(px) }),
    hint: t('panel.resize.hint'),
    onCommit: (px) => {
      saveSideWidth(storage, px);
      setWidth(px);
    },
  };
}
