// The shortcut that opens and closes the chat timeline: Cmd+J on macOS, Ctrl+J elsewhere. It reaches the chief of staff chat two ways: the View menu
// item (its accelerator also works with focus in the composer) and a key handler on the window, which keeps it working if the menu does not fire.
import { useEffect, useRef } from 'react';
import { isMac } from './platform';

/** Two toggles from different sources within this time count as one press. */
export const TOGGLE_DEDUP_MS = 100;

export type ToggleSource = 'menu' | 'key';

let handler: (() => void) | null = null;
let last: { source: ToggleSource; at: number } | null = null;

/** The chat that owns the timeline registers its toggle here; the last one registered wins. Returns the unregister function. */
export function registerTimelineToggle(fn: () => void): () => void {
  handler = fn;
  last = null;
  return () => {
    if (handler === fn) handler = null;
  };
}

/** A modal dialog is open: the page behind it is not the reader's to work with, so the timeline stays as it is. */
export function isModalOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]');
}

/** Asks the registered chat to toggle its timeline. False when no chat has one (a department chat), when a modal dialog is open, or when the same press just arrived from the other source. */
export function requestTimelineToggle(source: ToggleSource): boolean {
  if (!handler || isModalOpen()) return false;
  const now = performance.now();
  if (last && last.source !== source && now - last.at < TOGGLE_DEDUP_MS) return false;
  last = { source, at: now };
  handler();
  return true;
}

/** Cmd+J on macOS, Ctrl+J elsewhere; no Shift or Alt. */
export function isTimelineShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, mac: boolean = isMac()): boolean {
  if (e.key.toLowerCase() !== 'j' || e.shiftKey || e.altKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** Registers `toggle` for the menu and listens for the key on the window (in the capture phase, so any focus works). Only while `enabled`. */
export function useTimelineShortcut(toggle: () => void, enabled: boolean): void {
  const latest = useRef(toggle);
  latest.current = toggle;
  useEffect(() => {
    if (!enabled) return;
    const off = registerTimelineToggle(() => latest.current());
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || !isTimelineShortcut(e) || isModalOpen()) return;
      e.preventDefault();
      if (!e.repeat) requestTimelineToggle('key');
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      off();
    };
  }, [enabled]);
}
