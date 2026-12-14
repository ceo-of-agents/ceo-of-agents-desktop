import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { groupChaptersForIndex, type Chapter, type ChapterSection } from '../shared/chapters';
import { t } from '../shared/strings';
import type { ThreadEntry } from '../shared/types';
import { dayHeading, shortDate, tickPlaces, tickPositions } from './chapter-logic';
import { useDismiss } from './ui/hooks';

/** The state chip of a chapter: "Open", "Waiting on you", "Closed" (sentence case, a coloured dot and the word: colour never carries it alone). */
export function StateChip({ state }: { state: Chapter['state'] }) {
  return (
    <span className="ch-chip" data-state={state}>
      {t(`chapters.state.${state}`)}
    </span>
  );
}

function sectionTitle(s: ChapterSection, now: Date): string {
  switch (s.kind) {
    case 'waiting':
      return t('chapters.state.waiting');
    case 'open':
      return t('chapters.state.open');
    case 'day': {
      const h = dayHeading(s.day, now);
      return t('chapters.index.closedDay', { day: h.kind === 'today' ? t('chapters.day.today') : h.kind === 'yesterday' ? t('chapters.day.yesterday') : h.text });
    }
    case 'theme':
      return t('chapters.index.earlier', { theme: s.theme ?? t('chapters.noTheme') });
  }
}

const sectionKey = (s: ChapterSection): string => (s.kind === 'day' ? `day-${s.day}` : s.kind === 'theme' ? `theme-${s.theme ?? ''}` : s.kind);

interface Props {
  chapters: Chapter[];
  entries: ThreadEntry[];
  /** The backfill notice, shown at the top of the panel. */
  notice?: ReactNode;
  /** A row was chosen: the thread scrolls to an open chapter and opens the card of a closed one. */
  onPick(chapter: Chapter): void;
  now?: Date;
}

/**
 * The index of the chat's chapters: a thin strip on the left edge of the chat with one tick per chapter. The panel opens on hover and on the keyboard
 * (the strip is a button: Enter or Space opens it and moves focus to the first row, arrows move through the rows, Escape closes it and gives focus back).
 */
export function ChapterIndex({ chapters, entries, notice, onPick, now }: Props) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const panelId = useId();
  useEffect(() => () => clearTimeout(leave.current), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the clock is read again whenever the chapters change
  const clock = useMemo(() => now ?? new Date(), [now, chapters]);
  const sections = useMemo(() => groupChaptersForIndex(chapters, clock), [chapters, clock]);
  const places = useMemo(() => tickPositions(tickPlaces(entries, chapters)), [entries, chapters]);

  const close = useCallback((giveFocusBack: boolean) => {
    clearTimeout(leave.current);
    setOpen(false);
    setPinned(false);
    if (giveFocusBack) strip.current?.focus();
  }, []);
  useDismiss(open, () => close(true), wrap);
  const rows = () => Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-ch-row]') ?? []);
  // Opened by the keyboard or a click: focus goes to the first row.
  useEffect(() => {
    if (open && pinned) (rows()[0] ?? panel.current)?.focus();
  }, [open, pinned]);

  const onStripClick = () => {
    if (open && pinned) close(true);
    else {
      setOpen(true);
      setPinned(true);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) {
      if (e.target === strip.current && e.key === 'ArrowDown') {
        e.preventDefault();
        setOpen(true);
        setPinned(true);
      }
      return;
    }
    const list = rows();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[Math.max(0, Math.min(list.length - 1, i))]?.focus();
    };
    if (e.key === 'ArrowDown') go(e.target === strip.current ? 0 : at + 1);
    else if (e.key === 'ArrowUp') go(at < 0 ? list.length - 1 : at - 1);
    else if (e.key === 'Home' && at >= 0) go(0);
    else if (e.key === 'End' && at >= 0) go(list.length - 1);
  };

  if (chapters.length === 0 && !notice) return null;
  return (
    <div
      ref={wrap}
      className="ch-index"
      data-open={open ? 'true' : 'false'}
      onMouseEnter={() => {
        clearTimeout(leave.current);
        setOpen(true);
      }}
      onMouseLeave={() => {
        if (pinned) return;
        clearTimeout(leave.current);
        leave.current = setTimeout(() => setOpen(false), 180);
      }}
      onKeyDown={onKeyDown}
    >
      <button ref={strip} type="button" className="ch-strip" aria-label={t('chapters.index.label')} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={onStripClick}>
        {chapters.map((c, i) => (
          <span key={c.slug} className="ch-tick" data-state={c.state} style={{ top: `${places[i]}%` }} aria-hidden="true" />
        ))}
      </button>
      {open && (
        <div ref={panel} id={panelId} className="ch-panel" role="region" aria-label={t('chapters.index.panel')} tabIndex={-1}>
          {notice}
          <div className="ch-scroll">
            {sections.length === 0 && <p className="ch-empty">{t('chapters.index.empty')}</p>}
            {sections.map((s) => (
              <section key={sectionKey(s)} className="ch-sec" aria-label={sectionTitle(s, clock)}>
                <h3 className="ch-sec-head">
                  <span>{sectionTitle(s, clock)}</span>
                  <span className="ch-count">{s.chapters.length}</span>
                </h3>
                {s.chapters.map((c) => (
                  <button
                    key={c.slug}
                    type="button"
                    className="ch-row"
                    data-ch-row=""
                    data-slug={c.slug}
                    data-state={c.state}
                    onClick={() => {
                      close(false);
                      onPick(c);
                    }}
                  >
                    <span className="ch-dot" data-state={c.state} aria-hidden="true" />
                    <span className="ch-row-title">{c.title}</span>
                    <span className="ch-row-meta">
                      {c.state !== 'closed' && <StateChip state={c.state} />}
                      <span className="ch-date">{shortDate(c.lastTime)}</span>
                    </span>
                  </button>
                ))}
              </section>
            ))}
            <div className="ch-end" aria-hidden="true" />
          </div>
        </div>
      )}
    </div>
  );
}
