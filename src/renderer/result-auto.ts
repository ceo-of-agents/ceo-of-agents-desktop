// Whether a result opens by itself beside the chat once a turn ends. Pure: every input is given (`result-auto-run.ts` reads them).
// In doubt there is only the card.
import type { FileVersion, ShownRecord } from './result-seen';

/** Narrower than this, opening by itself would take too much from the chat. */
export const AUTO_OPEN_MIN_WIDTH = 1280;

export interface AutoOpenPlace {
  windowWidth: number;
  windowActive: boolean;
  /** The chat follows its end: the person is not reading above. */
  chatAtEnd: boolean;
  /** Anything held by the side area of this org, also behind the Panel tab or while hidden. */
  resultOpen: boolean;
  panelHidden: boolean;
  pointerInPanel: boolean;
  /** The focus is in the side area, or in a field other than the composer. A button or a tab outside the side area holds nothing. */
  focusHeld: boolean;
  /** An input method is composing text. */
  composing: boolean;
  composerEmpty: boolean;
  /** A dialog, a menu, another view or a floating timeline is over the chat or the side area. */
  covered: boolean;
}

export interface AutoOpenAnswer {
  /** The turn said an error or a line of the app's own: stopped, failed or unfinished. */
  turnFailed: boolean;
  /** The entries of the turn. */
  entries: ReadonlySet<string>;
  /** The results of the whole turn, one for each file. */
  results: ReadonlyArray<{ openable: boolean; versions: readonly FileVersion[] }>;
  /** As read when the turn ended; null when it cannot be read. */
  shown: ShownRecord | null;
  closed: ReadonlySet<string> | null;
}

export type AutoOpenBlock =
  | 'narrow' | 'window' | 'reading' | 'result-open' | 'panel-hidden' | 'pointer' | 'focus' | 'composing' | 'composer' | 'covered'
  | 'turn-failed' | 'count' | 'not-openable' | 'unknown-version' | 'storage' | 'closed' | 'shown-before';

/** What the window itself says against it, whatever the answer holds. */
export function placeBlock(p: AutoOpenPlace): AutoOpenBlock | null {
  if (!(p.windowWidth >= AUTO_OPEN_MIN_WIDTH)) return 'narrow';
  if (!p.windowActive) return 'window';
  if (!p.chatAtEnd) return 'reading';
  if (p.resultOpen) return 'result-open';
  if (p.panelHidden) return 'panel-hidden';
  if (p.pointerInPanel) return 'pointer';
  if (p.focusHeld) return 'focus';
  if (p.composing) return 'composing';
  if (!p.composerEmpty) return 'composer';
  return p.covered ? 'covered' : null;
}

export function autoOpenBlock(p: AutoOpenPlace, a: AutoOpenAnswer): AutoOpenBlock | null {
  const place = placeBlock(p);
  if (place) return place;
  if (a.turnFailed) return 'turn-failed';
  if (a.results.length !== 1) return 'count';
  const [one] = a.results;
  if (!one.openable) return 'not-openable';
  if (one.versions.length === 0) return 'unknown-version';
  if (!a.shown || !a.closed) return 'storage';
  if (one.versions.some((v) => a.closed!.has(v.fileId))) return 'closed';
  const before = one.versions.some((v) => {
    const by = a.shown!.get(v.fileId)?.get(v.version);
    return by !== undefined && !a.entries.has(by);
  });
  return before ? 'shown-before' : null;
}
