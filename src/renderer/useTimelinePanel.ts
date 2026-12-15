import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { timelineMode, type TimelineMode } from './timeline-logic';

/** A request to show the open panel: the node to open and scroll to (a column button), or none (the topic in view). `nonce` grows with every request. */
export interface OpenRequest {
  nonce: number;
  periodId: string | null;
  /** Move focus to the search box once the panel shows (a click or key opened it, not a restore at launch). */
  focusSearch: boolean;
}

export interface TimelinePanel {
  open: boolean;
  mode: TimelineMode;
  /** True for a moment after the mode changed: the layout switches without animation. */
  instant: boolean;
  request: OpenRequest;
  /** Opens the panel (and the given period when it comes from a column button); `focusSearch` puts the cursor in the search box. `opener` is the control that asked (default: the focused element); closing gives focus back to it. */
  openPanel(periodId?: string, focusSearch?: boolean, opener?: HTMLElement | null): void;
  /** The control that opened the panel; null when it was restored at launch. */
  opener: MutableRefObject<HTMLElement | null>;
  closePanel(): void;
  toggle(): void;
  /** A jump to a topic was made: the floating panel closes, the docked one stays. */
  afterJump(): void;
}

interface Options {
  /** The saved "panel open" value of the org (`timelineOpen`); undefined until the settings are known. */
  saved: boolean | undefined;
  rightPanelOpen: boolean;
  /** Saves the new state (toggling). */
  persist(open: boolean): void;
}

/**
 * Whether the timeline panel is open, and in which mode. The panel is restored open at launch only when it was saved open and there is room to dock it;
 * after that the reader's choice wins, also across a mode change (resize, side panel toggled), which switches without animation.
 */
export function useTimelinePanel({ saved, rightPanelOpen, persist }: Options): TimelinePanel {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const mode = timelineMode(width, rightPanelOpen);

  const [choice, setChoice] = useState<boolean | null>(() => (saved === true && mode === 'docked' ? true : null));
  const [request, setRequest] = useState<OpenRequest>({ nonce: 0, periodId: null, focusSearch: false });
  const nonce = useRef(0);
  const ask = useCallback((periodId: string | null, focusSearch = false) => {
    nonce.current += 1;
    setRequest({ nonce: nonce.current, periodId, focusSearch });
  }, []);
  // The saved value can arrive after the first render (settings load later): restore it once, if the reader has not chosen yet.
  useEffect(() => {
    if (choice === null && saved === true && mode === 'docked') {
      setChoice(true);
      ask(null);
    }
  }, [choice, saved, mode, ask]);
  const open = choice === true;

  const [seenMode, setSeenMode] = useState(mode);
  const [instant, setInstant] = useState(false);
  if (seenMode !== mode) {
    setSeenMode(mode);
    setInstant(true);
  }
  useEffect(() => {
    if (!instant) return;
    const id = setTimeout(() => setInstant(false), 80);
    return () => clearTimeout(id);
  }, [instant]);

  const latest = useRef({ open, persist });
  latest.current = { open, persist };
  const opener = useRef<HTMLElement | null>(null);
  const openPanel = useCallback(
    (periodId?: string, focusSearch = false, from?: HTMLElement | null) => {
      ask(periodId ?? null, focusSearch);
      if (!latest.current.open) {
        const now = document.activeElement;
        opener.current = from ?? (now instanceof HTMLElement && now !== document.body ? now : null);
        setChoice(true);
        latest.current.persist(true);
      }
    },
    [ask],
  );
  const closePanel = useCallback(() => {
    if (!latest.current.open) return;
    setChoice(false);
    latest.current.persist(false);
  }, []);
  const toggle = useCallback(() => (latest.current.open ? closePanel() : openPanel(undefined, true)), [openPanel, closePanel]);
  const afterJump = useCallback(() => {
    if (mode === 'overlay') closePanel();
  }, [mode, closePanel]);

  return useMemo(
    () => ({ open, mode, instant, request, openPanel, opener, closePanel, toggle, afterJump }),
    [open, mode, instant, request, openPanel, opener, closePanel, toggle, afterJump],
  );
}
