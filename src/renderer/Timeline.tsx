import { Fragment, memo, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { tl, type TimelineLocale } from '../shared/strings';
import { isLineStale, moreTopicsText, type TimelineNode, type TimelineTopic } from '../shared/timeline';
import { fmtRange, fmtShortDate, shortcutText } from '../shared/timeline-format';
import { pageHits, searchChat, searchEmptyText, searchStatusText, showMoreText, SEARCH_DEBOUNCE_MS, type Range, type SearchHit } from '../shared/timeline-search';
import type { ThreadEntry } from '../shared/types';
import type { BackfillPass } from './chapter-logic';
import { ChevronRight, ChevronsLeft, ChevronsRight, Search, X } from './icons';
import { isMac } from './platform';
import { FOCUSABLE, trapIndex } from './ui/hooks';
import { autoOpenChild, chainFor, defaultOpenIds, inertProps, openStateOf } from './timeline-logic';
import type { TimelinePanel } from './useTimelinePanel';

/** How long the tint on a topic found after opening the panel stays. */
export const FOUND_MS = 1400;
/** How long the pointer rests on a column button before its tooltip shows. */
export const TIP_HOVER_MS = 300;
/** The search box of the panel; focus it with `focusTimelineSearch`. */
export const TIMELINE_SEARCH_SELECTOR = '.tl-search-input';

/** The rows the arrow keys visit in the panel, in DOM order: the search box, the rows, the "picked up from" links and the "more" buttons. */
const PANEL_ITEMS = '.tl-search-input, .tl-list .tl-row, .tl-list .tl-resumed, .tl-list .tl-more, .tl-list .tl-pass';
const CLOSED_FOLD = '.tl-fold[data-open="false"]';

/** The items of the panel that can be reached now: those inside a closed fold are skipped. */
function visibleItems(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(PANEL_ITEMS)).filter((el) => !el.closest(CLOSED_FOLD));
}

/** The period row that holds `el` (its parent in the tree), or null at the top level. */
function parentPeriod(el: HTMLElement): HTMLElement | null {
  const holder = el.closest('.tl-fold')?.parentElement;
  return (holder && Array.from(holder.children).find((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains('tl-period'))) || null;
}

/** Focus reached by keyboard (not by a mouse click). False where the browser cannot tell. */
function focusVisible(el: HTMLElement): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return false;
  }
}

/** Puts the cursor in the timeline's search box (the panel must be open). */
export function focusTimelineSearch(): void {
  document.querySelector<HTMLInputElement>(TIMELINE_SEARCH_SELECTOR)?.focus();
}

interface Props {
  orgId: string;
  topics: TimelineTopic[];
  /** The period tree built from the topics (ThreadView builds it: the sticky topic line reads it too). */
  nodes: TimelineNode[];
  /** The whole chat log and the topic that owns each message: the search reads these, not the rows on screen. */
  entries: ThreadEntry[];
  owners: ReadonlyMap<string, string>;
  locale: TimelineLocale;
  /** The slug of the topic the reader is looking at (from the scroll position of the chat). Marks its rows and tells where the open panel scrolls. */
  inViewSlug: string | null;
  panel: TimelinePanel;
  /** A topic row or a "picked up from" link was clicked: ThreadView scrolls the chat to the topic (or opens its card when it has no messages here). */
  onJump(topic: TimelineTopic): void;
  /** The passes over the earlier chat that apply now (see `backfillPasses`), offered as quiet buttons under the tree; none by default. */
  passes?: readonly BackfillPass[];
  /** A pass button was clicked: ThreadView opens the dialog on that pass (it shows the estimate first and starts nothing). */
  onPass?(pass: BackfillPass): void;
}

interface RowsCtx {
  locale: TimelineLocale;
  panelId: string;
  open: Set<string>;
  more: Set<string>;
  chain: Set<string>;
  inViewSlug: string | null;
  foundSlug: string | null;
  topicsById: Map<string, TimelineTopic>;
  toggle(node: TimelineNode): void;
  showMore(nodeId: string): void;
  onJump(topic: TimelineTopic): void;
}

function TopicRow({ topic, ctx }: { topic: TimelineTopic; ctx: RowsCtx }) {
  const { locale } = ctx;
  const earlier = topic.resumedFrom ? ctx.topicsById.get(topic.resumedFrom) : undefined;
  const stale = isLineStale(topic);
  return (
    <li className="tl-item" data-topic-id={topic.id} data-here={ctx.inViewSlug === topic.id ? 'true' : undefined} data-found={ctx.foundSlug === topic.id ? 'true' : undefined}>
      <button type="button" className="tl-row tl-topic" data-fk={`t:${topic.id}`} onClick={() => ctx.onJump(topic)}>
        <span className="tl-top">
          <span className="tl-label">{topic.title}</span>
          <span className="tl-meta">{fmtRange(topic.start, topic.end, locale)}</span>
        </span>
        {topic.line && <span className="tl-line">{topic.line}</span>}
        {stale && topic.lineAsOf && <span className="tl-stale">{tl(locale, 'timeline.stale', { date: fmtShortDate(topic.lineAsOf, locale) })}</span>}
      </button>
      {earlier && (
        <button type="button" className="tl-resumed" data-fk={`r:${topic.id}`} aria-label={tl(locale, 'timeline.resumedFromAria', { title: earlier.title })} onClick={() => ctx.onJump(earlier)}>
          <span>{tl(locale, 'timeline.resumedFrom', { title: earlier.title })}</span>
        </button>
      )}
    </li>
  );
}

/** The text with its matches wrapped in `mark`. Ranges are sorted and do not overlap. */
function marked(text: string, ranges: Range[]): ReactNode {
  if (ranges.length === 0) return text;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([a, b], i) => {
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={i}>{text.slice(a, b)}</mark>);
    at = b;
  });
  if (at < text.length) out.push(text.slice(at));
  return <Fragment>{out}</Fragment>;
}

function HitRow({ hit, locale, onOpen }: { hit: SearchHit; locale: TimelineLocale; onOpen(hit: SearchHit): void }) {
  const s = hit.snippet;
  return (
    <li className="tl-item" data-topic-id={hit.topicId}>
      <button type="button" className="tl-row tl-hit" data-fk={`h:${hit.topicId}`} onClick={() => onOpen(hit)}>
        <span className="tl-label">{marked(hit.title, hit.titleRanges)}</span>
        <span className="tl-where">{hit.where}</span>
        {s && (
          <span className="tl-snip">
            {s.kind === 'message' ? (
              <>
                <strong>{s.who === 'you' ? tl(locale, 'timeline.you') : `${s.author}:`}</strong> {s.cutStart && '…'}
                {marked(s.text, s.ranges)}
                {s.cutEnd && '…'}
              </>
            ) : (
              marked(s.text, s.ranges)
            )}
          </span>
        )}
      </button>
    </li>
  );
}

function PeriodRow({ node, depth, parent, ctx }: { node: TimelineNode; depth: number; parent: TimelineNode | null; ctx: RowsCtx }) {
  const open = ctx.open.has(node.id);
  // The rows of a fold are built when it is first opened and stay mounted after, so closing it still animates.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  const kidsId = `${ctx.panelId}-${node.id}`;
  const strong = depth === 0 || (node.kind === 'week' && parent?.kind === 'month');
  const c = node.children;
  const shown = c.type === 'topics' ? (ctx.more.has(node.id) ? [...c.topics, ...c.hiddenTopics] : c.topics) : [];
  return (
    <li className="tl-item" data-node-id={node.id} data-kind={node.kind}>
      <button
        type="button"
        className="tl-row tl-period"
        data-fk={`p:${node.id}`}
        data-strong={strong ? 'true' : undefined}
        aria-expanded={open}
        aria-controls={kidsId}
        aria-current={ctx.chain.has(node.id) ? 'true' : undefined}
        onClick={() => ctx.toggle(node)}
      >
        <span className="tl-chev" aria-hidden="true">
          <ChevronRight size={14} />
        </span>
        <span className="tl-main">
          <span className="tl-top">
            <span className="tl-label">{node.name}</span>
            <span className="tl-meta">{node.meta}</span>
          </span>
          {!open && <span className="tl-sum">{node.summary}</span>}
        </span>
      </button>
      <div className="tl-fold" id={kidsId} data-open={open ? 'true' : 'false'} {...inertProps(!open)}>
        <div className="tl-fold-inner">
          {seen && (
            <ul className="tl-kids">
              {c.type === 'periods'
                ? c.nodes.map((n) => <PeriodRow key={n.id} node={n} depth={depth + 1} parent={node} ctx={ctx} />)
                : shown.map((t) => <TopicRow key={t.id} topic={t} ctx={ctx} />)}
              {c.type === 'topics' && c.hiddenCount > 0 && !ctx.more.has(node.id) && (
                <li className="tl-item">
                  <button type="button" className="tl-more" data-fk={`m:${node.id}`} onClick={() => ctx.showMore(node.id)}>
                    {moreTopicsText(c.hiddenCount, ctx.locale)}
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * The chat timeline: a slim column of period buttons, and the panel with the period tree. The column and the panel are one element that grows
 * (docked: the chat narrows beside it) or whose panel floats over the chat (overlay). The hidden side is `inert`.
 * The search box sits between the header and the list; its results replace the tree.
 */
export const Timeline = memo(function Timeline({ orgId, topics, nodes, entries, owners, locale, inViewSlug, panel, onJump, passes = [], onPass }: Props) {
  const panelId = useId();
  const topicsById = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const st = openStateOf(orgId);
  if (!st.seeded && nodes.length > 0) {
    for (const id of defaultOpenIds(nodes)) st.open.add(id);
    st.seeded = true;
  }
  const chain = useMemo(() => chainFor(nodes, inViewSlug), [nodes, inViewSlug]);
  const chainSet = useMemo(() => new Set(chain.ids), [chain]);

  const dockRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);

  // Search: the box holds `query`; the results follow it after a short pause.
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (!query.trim()) {
      setApplied('');
      return;
    }
    const id = setTimeout(() => setApplied(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);
  useEffect(() => setShowAll(false), [applied]);
  // Scanned only while the panel is open and a query is applied, and on a deferred copy of the chat so streaming never waits for it.
  const lateEntries = useDeferredValue(entries);
  const searching = panel.open && applied !== '';
  const result = useMemo(
    () => (searching ? searchChat({ entries: lateEntries, owners, topics, tree: nodes, locale }, applied) : null),
    [searching, lateEntries, owners, topics, nodes, locale, applied],
  );
  const paged = result ? pageHits(result, showAll) : null;
  const clearSearch = () => {
    setQuery('');
    setApplied('');
    inputRef.current?.focus();
  };
  const openHit = (hit: SearchHit) => {
    const topic = topicsById.get(hit.topicId);
    if (topic) jump({ ...topic, startEntryId: hit.targetEntryId });
  };

  // Tooltip of a column button: at once on keyboard focus (not on a click), after a rest on hover; never while the panel is open.
  const [tip, setTip] = useState<{ node: TimelineNode; left: number; top: number } | null>(null);
  const tipId = useId();
  const tipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  const restoringFocus = useRef(false);
  const showTip = (node: TimelineNode, btn: HTMLElement, delay: number) => {
    clearTimeout(tipTimer.current);
    const place = () => {
      const rail = railRef.current?.getBoundingClientRect();
      setTip({ node, left: (rail?.right ?? 0) + 8, top: Math.max(8, btn.getBoundingClientRect().top - 4) });
    };
    if (delay === 0) place();
    else tipTimer.current = setTimeout(place, delay);
  };
  const hideTip = useCallback(() => {
    clearTimeout(tipTimer.current);
    setTip(null);
  }, []);

  // Opening the panel opens the rows that hold the topic in view (and the period a column button asked for), then scrolls there.
  const handled = useRef(-1);
  const [pending, setPending] = useState<{ periodId: string | null; slug: string | null } | null>(null);
  const [foundSlug, setFoundSlug] = useState<string | null>(null);
  const foundTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(foundTimer.current), []);
  const { open: panelOpen, request } = panel;
  useLayoutEffect(() => {
    if (!panelOpen || nodes.length === 0 || request.nonce === handled.current) return;
    handled.current = request.nonce;
    for (const id of chain.ids) st.open.add(id);
    if (chain.hidden && chain.ids.length > 0) st.more.add(chain.ids[chain.ids.length - 1]);
    if (request.periodId) {
      st.open.add(request.periodId);
      const top = nodes.find((n) => n.id === request.periodId);
      const child = top ? autoOpenChild(top) : null;
      if (child) st.open.add(child);
    }
    setPending({ periodId: request.periodId, slug: chain.ids.length > 0 ? inViewSlug : null });
  }, [panelOpen, request, nodes, chain, inViewSlug, st]);
  useLayoutEffect(() => {
    if (!pending) return;
    setPending(null);
    const list = listRef.current;
    if (!list) return;
    const find = (attr: 'nodeId' | 'topicId', value: string): HTMLElement | undefined =>
      Array.from(list.querySelectorAll<HTMLElement>(attr === 'nodeId' ? '[data-node-id]' : '[data-topic-id]')).find((el) => el.dataset[attr] === value);
    const lr = list.getBoundingClientRect();
    if (pending.periodId) {
      const el = find('nodeId', pending.periodId);
      if (el) list.scrollTop += el.getBoundingClientRect().top - lr.top - 8;
    } else if (pending.slug) {
      const el = find('topicId', pending.slug);
      if (el) {
        const r = el.getBoundingClientRect();
        list.scrollTop += r.top - lr.top - (lr.height - r.height) / 2;
        setFoundSlug(pending.slug);
        clearTimeout(foundTimer.current);
        foundTimer.current = setTimeout(() => setFoundSlug(null), FOUND_MS);
      }
    }
  }, [pending]);

  // Opened by a click or a key: the cursor goes to the search box.
  const focused = useRef(0);
  useLayoutEffect(() => {
    if (!panelOpen || !request.focusSearch || request.nonce === focused.current) return;
    focused.current = request.nonce;
    inputRef.current?.focus({ preventScroll: true });
  }, [panelOpen, request]);
  useEffect(() => {
    if (panelOpen) hideTip();
  }, [panelOpen, hideTip]);

  // Closing gives focus back to the control that opened the panel (the expand button when it is gone), unless focus has already gone elsewhere:
  // a press outside or a jump in the floating panel puts it where the reader pointed.
  const { mode, closePanel, opener } = panel;
  const wasOpen = useRef(panelOpen);
  const skipRestore = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !panelOpen) {
      const skip = skipRestore.current;
      skipRestore.current = false;
      const active = document.activeElement;
      const inside = !active || active === document.body || !!panelRef.current?.contains(active);
      if (!skip && inside) {
        const from = opener.current;
        // Focus coming back is not the reader arriving on a column button: no tooltip for it.
        restoringFocus.current = true;
        (from?.isConnected ? from : expandRef.current)?.focus({ preventScroll: true });
        restoringFocus.current = false;
      }
      opener.current = null;
    }
    wasOpen.current = panelOpen;
  }, [panelOpen, opener]);
  const jump = useCallback(
    (topic: TimelineTopic) => {
      if (mode === 'overlay') {
        skipRestore.current = true;
        setTimeout(() => (skipRestore.current = false), 0);
      }
      onJump(topic);
    },
    [mode, onJump],
  );

  // A floating panel closes on a press outside the column and the panel, and on Esc; Tab stays inside it.
  useEffect(() => {
    if (!panelOpen || mode !== 'overlay') return;
    const onDown = (e: MouseEvent) => {
      if (dockRef.current?.contains(e.target as Node)) return;
      skipRestore.current = true;
      setTimeout(() => (skipRestore.current = false), 0);
      closePanel();
    };
    const onKey = (e: KeyboardEvent) => {
      const el = panelRef.current;
      if (e.defaultPrevented || !el) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closePanel();
      } else if (e.key === 'Tab') {
        // Focus in a dialog opened from the panel (or anywhere else outside it) is not ours to move.
        const now = document.activeElement;
        if (now && now !== document.body && !el.contains(now)) return;
        const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => !x.closest(CLOSED_FOLD) && !x.closest('[inert]'));
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const idx = items.indexOf(document.activeElement as HTMLElement);
        if (idx < 0 || (e.shiftKey ? idx === 0 : idx === items.length - 1)) {
          e.preventDefault();
          items[trapIndex(items.length, idx, e.shiftKey)].focus();
        }
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [panelOpen, mode, closePanel]);

  // A pass button opens a dialog over the chat: a floating panel gets out of its way (the saved choice stays).
  const openPass = (pass: BackfillPass) => {
    if (mode === 'overlay') closePanel({ persist: false });
    onPass?.(pass);
  };

  // Focus in the panel is remembered by a stable key (data-fk). When a render removes the focused element (a "more" button that has done its job),
  // focus goes to the element with the same key, else to the item now at the same place.
  const lastFocus = useRef<{ key: string; index: number } | null>(null);
  const onPanelFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const key = el.dataset.fk;
    lastFocus.current = key ? { key, index: visibleItems(e.currentTarget).indexOf(el) } : null;
  };
  useEffect(() => {
    const forget = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) lastFocus.current = null;
    };
    document.addEventListener('focusin', forget);
    document.addEventListener('mousedown', forget, true);
    return () => {
      document.removeEventListener('focusin', forget);
      document.removeEventListener('mousedown', forget, true);
    };
  }, []);
  useLayoutEffect(() => {
    const el = panelRef.current;
    const last = lastFocus.current;
    if (!panelOpen || !el || !last) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const items = visibleItems(el);
    const same = items.find((x) => x.dataset.fk === last.key);
    const target = same ?? items[Math.min(Math.max(last.index, 0), items.length - 1)];
    if (target) {
      target.focus({ preventScroll: true });
      lastFocus.current = { key: target.dataset.fk ?? last.key, index: items.indexOf(target) };
    }
  });

  const onPanelKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePanel();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    const items = visibleItems(e.currentTarget);
    const at = items.indexOf(target);
    if (at < 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[Math.min(Math.max(at + (e.key === 'ArrowDown' ? 1 : -1), 0), items.length - 1)]?.focus();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && target.tagName === 'BUTTON') {
      const isPeriod = target.classList.contains('tl-period');
      const expanded = target.getAttribute('aria-expanded') === 'true';
      if (e.key === 'ArrowRight') {
        if (isPeriod && !expanded) {
          e.preventDefault();
          target.click();
        }
      } else if (isPeriod && expanded) {
        e.preventDefault();
        target.click();
      } else {
        const up = parentPeriod(target);
        if (up) {
          e.preventDefault();
          up.focus();
        }
      }
    }
  };
  // The column: Up and Down move between the period buttons and the expand button.
  const onRailKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const btns = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button'));
    const at = btns.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    btns[Math.min(Math.max(at + (e.key === 'ArrowDown' ? 1 : -1), 0), btns.length - 1)].focus();
  };

  const toggle = useCallback(
    (node: TimelineNode) => {
      if (st.open.has(node.id)) st.open.delete(node.id);
      else {
        st.open.add(node.id);
        const child = autoOpenChild(node);
        if (child) st.open.add(child);
      }
      bump();
    },
    [st],
  );
  const showMore = useCallback(
    (nodeId: string) => {
      st.more.add(nodeId);
      bump();
    },
    [st],
  );

  const ctx: RowsCtx = { locale, panelId, open: st.open, more: st.more, chain: chainSet, inViewSlug, foundSlug, topicsById, toggle, showMore, onJump: jump };
  const shortcut = shortcutText(isMac() ? 'darwin' : 'other');

  return (
    <div
      ref={dockRef}
      className="tl-dock"
      data-mode={panel.mode}
      data-open={panel.open ? 'true' : 'false'}
      data-instant={panel.instant ? 'true' : undefined}
    >
      <aside
        ref={railRef}
        className="tl-rail"
        aria-label={tl(locale, 'timeline.columnLabel')}
        {...inertProps(panel.open)}
        onKeyDown={onRailKey}
        onClick={(e) => {
          // A press on empty column space opens the panel too.
          if (!(e.target as HTMLElement).closest('button')) panel.openPanel(undefined, true);
        }}
      >
        <ul className="tl-rail-list">
          {nodes.slice(0, 6).map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className="tl-rail-btn"
                aria-label={n.ariaLabel ?? n.name}
                aria-current={chainSet.has(n.id) ? 'true' : undefined}
                aria-describedby={tip?.node.id === n.id && !panel.open ? tipId : undefined}
                onClick={(e) => panel.openPanel(n.id, true, e.currentTarget)}
                onFocus={(e) => {
                  if (!restoringFocus.current && focusVisible(e.currentTarget)) showTip(n, e.currentTarget, 0);
                }}
                onBlur={hideTip}
                onMouseEnter={(e) => showTip(n, e.currentTarget, TIP_HOVER_MS)}
                onMouseLeave={hideTip}
              >
                {(n.rail?.lines ?? [n.name]).map((line, i) => (
                  <span key={i} className="tl-rail-line">
                    {line}
                  </span>
                ))}
              </button>
            </li>
          ))}
        </ul>
        <button
          ref={expandRef}
          type="button"
          className="icon-btn tl-expand"
          aria-label={tl(locale, 'timeline.open', { shortcut })}
          aria-expanded={panel.open}
          aria-controls={panelId}
          aria-keyshortcuts={isMac() ? 'Meta+J' : 'Control+J'}
          onClick={(e) => panel.openPanel(undefined, true, e.currentTarget)}
        >
          <ChevronsRight />
        </button>
      </aside>
      <div ref={panelRef} className="tl-panel" id={panelId} onKeyDown={onPanelKey} onFocus={onPanelFocus} {...inertProps(!panel.open)}>
        <div className="tl-head">
          <button type="button" className="icon-btn" aria-label={tl(locale, 'timeline.close')} onClick={() => panel.closePanel()}>
            <ChevronsLeft />
          </button>
          <h2 className="tl-title">{tl(locale, 'timeline.title')}</h2>
          <span className="tl-hint">{shortcut}</span>
        </div>
        <div className="tl-search">
          <span className="tl-search-icon" aria-hidden="true">
            <Search size={16} />
          </span>
          <input
            ref={inputRef}
            data-fk="s"
            type="text"
            className="tl-search-input"
            value={query}
            placeholder={tl(locale, 'timeline.searchPlaceholder')}
            aria-label={tl(locale, 'timeline.searchPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="tl-search-clear" aria-label={tl(locale, 'timeline.searchClear')} onClick={clearSearch}>
              <X size={14} />
            </button>
          )}
        </div>
        <p className="tl-status" role="status" aria-live="polite" data-empty={result && result.total === 0 ? 'true' : undefined}>
          {result ? (result.total === 0 ? searchEmptyText(applied, locale) : searchStatusText(result.total, locale)) : ''}
        </p>
        <div className="tl-list" ref={listRef} data-instant={pending || panel.instant ? 'true' : undefined}>
          {paged ? (
            <ul className="tl-hits">
              {paged.shown.map((h) => (
                <HitRow key={h.topicId} hit={h} locale={locale} onOpen={openHit} />
              ))}
              {paged.more > 0 && (
                <li className="tl-item">
                  <button type="button" className="tl-more" data-fk="m:hits" onClick={() => setShowAll(true)}>
                    {showMoreText(paged.more, locale)}
                  </button>
                </li>
              )}
            </ul>
          ) : (
            <ul className="tl-tree">
              {nodes.map((n) => (
                <PeriodRow key={n.id} node={n} depth={0} parent={null} ctx={ctx} />
              ))}
            </ul>
          )}
          {!paged && passes.length > 0 && (
            <div className="tl-passes">
              {passes.map((pass) => (
                <button key={pass} type="button" className="tl-pass" data-fk={`p:${pass}`} onClick={() => openPass(pass)}>
                  {tl(locale, `timeline.backfill.${pass}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {tip &&
        !panel.open &&
        createPortal(
          <div id={tipId} role="tooltip" className="tl-tip" style={{ left: tip.left, top: tip.top }}>
            <span className="tl-tip-name">{tip.node.name}</span>
            <span className="tl-tip-sum">{tip.node.summary}</span>
            <span className="tl-tip-meta">{tip.node.meta}</span>
          </div>,
          document.body,
        )}
    </div>
  );
});
