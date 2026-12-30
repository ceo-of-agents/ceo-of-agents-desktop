import { Fragment, memo, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  EmptyState,
  PickedUpRow,
  Timeline as TimelineList,
  TimelineHit,
  TimelinePanel,
  TimelinePeriod,
  TimelineRail,
  TimelineTopic,
  type TimelineRailPeriod,
} from '@ceo-of-agents/design-system';
import { t, tn, type TimelineLocale } from '../shared/strings';
import { useUiLanguage } from './ui-language';
import { filterTimeline, isLineStale, moreTopicsText, type TimelineNode, type TimelineTopic as TopicData } from '../shared/timeline';
import { fmtShortDate, shortcutText } from '../shared/timeline-format';
import { pageHits, searchChat, searchEmptyText, searchStatusText, showMoreText, SEARCH_DEBOUNCE_MS, type Range, type SearchHit } from '../shared/timeline-search';
import type { ThreadEntry } from '../shared/types';
import type { BackfillPass } from './chapter-logic';
import { isMac } from './platform';
import { isModalOpen } from './timeline-shortcut';
import { filterTopics, type TimelineStreams } from './timeline-streams-logic';
import { FOCUSABLE, trapIndex } from './ui/hooks';
import { autoOpenChild, chainFor, defaultOpenIds, openStateOf, railPress } from './timeline-logic';
import type { TimelinePanel as PanelState } from './useTimelinePanel';
import { StreamChips } from './WaitingStreamFilter';

/** The search box of the panel; focus it with `focusTimelineSearch`. */
export const TIMELINE_SEARCH_SELECTOR = '[role="region"] input[type="search"]';

/** What the arrow keys visit: the search box and everything in the list and the passes (not the header or the clear button). */
const PANEL_ITEMS = 'input[type="search"], .ds-tl-panel__body button, .ds-tl-panel__passes button';

/** The items Up and Down visit in the panel, in DOM order: the search box, the period buttons, the topics, the links, the "more" and pass buttons. Those inside a closed period are skipped, and so are a row's action buttons (Left and Right reach them). */
function visibleItems(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(PANEL_ITEMS)).filter((el) => !el.closest('[inert], [hidden], .ds-timeline-topic-actions'));
}

/** The period button that heads the period holding `el` (its parent in the tree), or null at the top level. */
function parentPeriod(el: HTMLElement): HTMLElement | null {
  const own = el.closest('section');
  // A period button heads its own section: its parent is the section around that one. A topic or a link sits in its period's section.
  const holder = el.hasAttribute('aria-expanded') ? own?.parentElement?.closest('section') : own;
  return holder?.querySelector<HTMLElement>('button[aria-expanded]') ?? null;
}

/** Puts the cursor in the timeline's search box (the panel must be open). */
export function focusTimelineSearch(): void {
  document.querySelector<HTMLInputElement>(TIMELINE_SEARCH_SELECTOR)?.focus();
}

interface Props {
  orgId: string;
  topics: TopicData[];
  /** The period tree built from the topics (ThreadView builds it: the sticky topic line reads it too). */
  nodes: TimelineNode[];
  /** The whole chat log and the topic that owns each message: the search reads these, not the rows on screen. */
  entries: ThreadEntry[];
  owners: ReadonlyMap<string, string>;
  locale: TimelineLocale;
  /** The slug of the topic the reader is looking at (from the scroll position of the chat). Marks its rows and tells where the open panel scrolls. */
  inViewSlug: string | null;
  panel: PanelState;
  /** A topic row, its chat button or a "picked up from" link was pressed: ThreadView scrolls the chat to the topic (a search hit with no message opens its card instead). */
  onJump(topic: TopicData): void;
  /** A topic's details button: ThreadView opens its card. The panel stays as it is. */
  onDetails(topic: TopicData): void;
  /** The passes over the earlier chat that apply now (see `backfillPasses`), offered as quiet buttons under the tree; none by default. */
  passes?: readonly BackfillPass[];
  /** A pass button was clicked: ThreadView opens the dialog on that pass (it shows the estimate first and starts nothing). */
  onPass?(pass: BackfillPass): void;
  /** The stream filter of the panel; none without it. */
  streams?: TimelineStreams;
  /** The chat and its chapters are read, so the topics are all there. */
  loaded?: boolean;
}

interface RowsCtx {
  open: Set<string>;
  more: Set<string>;
  chain: Set<string>;
  inViewSlug: string | null;
  topicsById: Map<string, TopicData>;
  toggle(node: TimelineNode): void;
  /** `focusId`: the first topic the click reveals; focus goes there, the button having done its job. */
  showMore(nodeId: string, focusId?: string): void;
  onJump(topic: TopicData): void;
  onDetails(topic: TopicData): void;
  locale: TimelineLocale;
}

/** Why a topic cannot be gone to, when it cannot. */
const notHere = (topic: TopicData): string | undefined => (topic.startEntryId === null ? t('topic.notHere') : undefined);

/** A topic: its row, and under it (when it picks up an earlier topic) the link to that one. */
function topicRows(topic: TopicData, ctx: RowsCtx): ReactNode[] {
  const earlier = topic.resumedFrom ? ctx.topicsById.get(topic.resumedFrom) : undefined;
  const stale = isLineStale(topic);
  const rows: ReactNode[] = [
    <TimelineTopic
      key={`t-${topic.id}`}
      title={topic.title}
      summary={topic.line || undefined}
      asOf={stale && topic.lineAsOf ? t('timeline.stale', { date: fmtShortDate(topic.lineAsOf, ctx.locale) }) : undefined}
      here={ctx.inViewSlug === topic.id}
      data-topic-id={topic.id}
      data-fk={`t:${topic.id}`}
      actions={{
        onDetails: () => ctx.onDetails(topic),
        detailsLabel: t('topic.detailsOf', { title: topic.title }),
        detailsTooltip: t('topic.details'),
        goToChatLabel: t('topic.goToOf', { title: topic.title }),
        goToChatTooltip: t('topic.goTo'),
      }}
      unavailableReason={notHere(topic)}
      onClick={() => ctx.onJump(topic)}
    />,
  ];
  if (earlier) {
    rows.push(
      <li key={`r-${topic.id}`} className="tl-resumed">
        <PickedUpRow
          // The row takes no other attribute: the key that restores focus is set on its button.
          ref={(el) => {
            if (el) el.dataset.fk = `r:${topic.id}`;
          }}
          label={t('timeline.resumedFrom', { title: earlier.title })}
          ariaLabel={t('timeline.resumedFromAria', { title: earlier.title })}
          unavailableReason={notHere(earlier)}
          onClick={() => ctx.onJump(earlier)}
        />
      </li>,
    );
  }
  return rows;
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

function hitRow(hit: SearchHit, onOpen: (hit: SearchHit) => void): ReactNode {
  const s = hit.snippet;
  return (
    <TimelineHit
      key={hit.topicId}
      data-topic-id={hit.topicId}
      title={marked(hit.title, hit.titleRanges)}
      where={hit.where}
      snippet={
        s ? (
          s.kind === 'message' ? (
            <>
              <strong>{s.who === 'you' ? t('timeline.you') : `${s.author}:`}</strong> {s.cutStart && '…'}
              {marked(s.text, s.ranges)}
              {s.cutEnd && '…'}
            </>
          ) : (
            marked(s.text, s.ranges)
          )
        ) : undefined
      }
      onClick={() => onOpen(hit)}
    />
  );
}

/** One period and what is under it: its periods, or its topics (six, then "and N more topics"). */
function PeriodRow({ node, parent, ctx }: { node: TimelineNode; parent: TimelineNode | null; ctx: RowsCtx }) {
  const open = ctx.open.has(node.id);
  // The rows of a fold are built when it is first opened and stay mounted after, so closing it still animates.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  const c = node.children;
  const shown = c.type === 'topics' ? (ctx.more.has(node.id) ? [...c.topics, ...c.hiddenTopics] : c.topics) : [];
  const children: ReactNode[] = [];
  if (seen) {
    if (c.type === 'periods') c.nodes.forEach((n) => children.push(<PeriodRow key={n.id} node={n} parent={node} ctx={ctx} />));
    else {
      shown.forEach((tp) => children.push(...topicRows(tp, ctx)));
      if (c.hiddenCount > 0 && !ctx.more.has(node.id))
        children.push(
          <li key={`more-${node.id}`}>
            <Button variant="ghost" size="sm" data-fk={`m:${node.id}`} onClick={() => ctx.showMore(node.id, c.hiddenTopics[0]?.id)}>
              {moreTopicsText(c.hiddenCount)}
            </Button>
          </li>,
        );
    }
  }
  return (
    <TimelinePeriod
      title={node.name}
      meta={node.meta}
      open={open}
      onOpenChange={() => ctx.toggle(node)}
      aria-current={ctx.chain.has(node.id) ? 'true' : undefined}
      nested={parent !== null}
      data-node-id={node.id}
      data-parent-id={parent?.id}
    >
      {children}
    </TimelinePeriod>
  );
}

/**
 * The chat timeline: a slim column of period buttons, and the panel with the period tree. The column and the panel are one element that grows
 * (docked: the chat narrows beside it) or whose panel floats over the chat (overlay). The hidden side is `inert`.
 * The search box sits between the header and the list; its results replace the tree.
 */
export const Timeline = memo(function Timeline({ orgId, topics, nodes, entries, owners, locale, inViewSlug, panel, onJump, onDetails, passes = [], onPass, streams, loaded = false }: Props) {
  useUiLanguage(); // memoized: re-render when the interface language changes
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

  // The stream filter waits for the topics and the streams to be read: before that there is no chip, the choice is kept as it is
  // and no visible stream is reported, so no color is freed on a partial list.
  const info = streams?.info;
  const selected = streams?.selected;
  const filterReady = loaded && info?.state === 'ready' && info.topicStreams !== null;
  const filter = useMemo(() => filterTopics(topics, filterReady ? info : null, selected ?? []), [topics, filterReady, info, selected]);
  const { shown } = filter;
  // The panel's tree; the rail keeps `nodes`.
  const tree = useMemo(() => filterTimeline(nodes, shown), [nodes, shown]);
  // The rows to open for the topic in view: as the filtered tree splits them, unless the filter hides the topic.
  const openChain = useMemo(() => {
    const inTree = chainFor(tree, inViewSlug);
    return inTree.ids.length > 0 ? inTree : chain;
  }, [tree, inViewSlug, chain]);
  const onSelect = streams?.onSelect;
  const onVisible = streams?.onVisible;
  useEffect(() => {
    if (filterReady && selected && filter.selected.length !== selected.length) onSelect?.(filter.selected);
  }, [filterReady, selected, filter, onSelect]);
  // With no chip to draw there is no row to say what is visible: nothing is.
  const noChips = panel.open && filterReady && filter.streams.length === 0;
  useLayoutEffect(() => {
    if (noChips) onVisible?.(orgId, []);
  }, [noChips, orgId, onVisible]);

  const dockRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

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
  const hits = result && shown ? result.hits.filter((h) => shown.has(h.topicId)) : result?.hits;
  const paged = hits ? pageHits({ hits, total: hits.length }, showAll) : null;
  const openHit = (hit: SearchHit) => {
    const topic = topicsById.get(hit.topicId);
    if (topic) jump({ ...topic, startEntryId: hit.targetEntryId });
  };

  // Opening the panel opens the rows that hold the topic in view (and the period a column button asked for), then scrolls there.
  const handled = useRef(-1);
  const [pending, setPending] = useState<{ periodId: string | null; slug: string | null; select: boolean } | null>(null);
  const { open: panelOpen, request } = panel;
  useLayoutEffect(() => {
    if (!panelOpen || nodes.length === 0 || request.nonce === handled.current) return;
    handled.current = request.nonce;
    for (const id of openChain.ids) st.open.add(id);
    if (openChain.hidden && openChain.ids.length > 0) st.more.add(openChain.ids[openChain.ids.length - 1]);
    if (request.periodId) {
      st.open.add(request.periodId);
      const top = tree.find((n) => n.id === request.periodId);
      const child = top ? autoOpenChild(top) : null;
      if (child) st.open.add(child);
    }
    setPending({ periodId: request.periodId, slug: openChain.ids.length > 0 ? inViewSlug : null, select: !request.focusSearch });
  }, [panelOpen, request, nodes, tree, openChain, inViewSlug, st]);
  useLayoutEffect(() => {
    if (!pending) return;
    setPending(null);
    const panelEl = panelRef.current;
    if (!panelEl) return;
    const find = (attr: 'nodeId' | 'topicId', value: string): HTMLElement | undefined =>
      Array.from(panelEl.querySelectorAll<HTMLElement>(attr === 'nodeId' ? '[data-node-id]' : '[data-topic-id]')).find((el) => el.dataset[attr] === value);
    if (pending.periodId) {
      const row = find('nodeId', pending.periodId);
      row?.scrollIntoView({ block: 'start' });
      // A date pressed while the panel was open: the period is selected (its row takes focus), no cursor in the search box.
      if (pending.select) row?.querySelector<HTMLElement>('.ds-section-head__toggle')?.focus({ preventScroll: true });
    }
    else if (pending.slug) find('topicId', pending.slug)?.scrollIntoView({ block: 'center' });
  }, [pending]);

  // Opened by a click or a key: the cursor goes to the search box.
  const focused = useRef(0);
  useLayoutEffect(() => {
    if (!panelOpen || !request.focusSearch || request.nonce === focused.current) return;
    focused.current = request.nonce;
    document.querySelector<HTMLInputElement>(TIMELINE_SEARCH_SELECTOR)?.focus({ preventScroll: true });
  }, [panelOpen, request]);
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
        const expand = railRef.current?.querySelector<HTMLElement>('button.ds-tl-rail__toggle');
        (from?.isConnected ? from : expand)?.focus({ preventScroll: true });
      }
      opener.current = null;
    }
    wasOpen.current = panelOpen;
  }, [panelOpen, opener]);
  const jump = useCallback(
    (topic: TopicData) => {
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
      // A press in a dialog (a topic's details) or on its scrim leaves the panel open behind it.
      if (dockRef.current?.contains(e.target as Node) || isModalOpen()) return;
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
        // The list is one Tab stop: its other buttons carry tabindex -1.
        const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => x.tabIndex >= 0 && !x.closest('[inert], [hidden]'));
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const idx = items.indexOf(now as HTMLElement);
        // From a button that is no Tab stop (a row's action) the browser goes on by itself, as long as a stop lies that way.
        const side = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
        const between = idx < 0 && !!now && el.contains(now) && items.some((x) => now.compareDocumentPosition(x) & side);
        if (between) return;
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
  // The topic to focus once a "more" button has revealed it (the button itself leaves with an exit animation, which no render of ours follows).
  const focusAfter = useRef<string | null>(null);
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

  useLayoutEffect(() => {
    const id = focusAfter.current;
    const el = panelRef.current;
    if (!id || !el) return;
    focusAfter.current = null;
    Array.from(el.querySelectorAll<HTMLElement>('[data-topic-id]')).find((x) => x.dataset.topicId === id)?.focus({ preventScroll: true });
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
      const isPeriod = target.hasAttribute('aria-expanded');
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
  // The column: Up and Down move between the period buttons and the expand button. It runs in the capture phase: the package's own
  // arrow keys stop at the last period button, and the expand button is part of the same line here.
  const onRailKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const btns = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button'));
    const at = btns.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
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
    (nodeId: string, focusId?: string) => {
      st.more.add(nodeId);
      focusAfter.current = focusId ?? null;
      bump();
    },
    [st],
  );

  const ctx: RowsCtx = { locale, open: st.open, more: st.more, chain: chainSet, inViewSlug, topicsById, toggle, showMore, onJump: jump, onDetails };
  const shortcut = shortcutText(isMac() ? 'darwin' : 'other');
  const railPeriods = useMemo<TimelineRailPeriod[]>(
    () =>
      nodes.slice(0, 6).map((n) => ({
        id: n.id,
        label: (n.rail?.lines ?? [n.name]).slice(0, 2) as [string] | [string, string],
        ariaLabel: n.ariaLabel ?? n.name,
        tooltip: (
          <>
            <strong>{n.name}</strong> {n.summary} {n.meta}
          </>
        ),
        current: chainSet.has(n.id),
      })),
    [nodes, chainSet],
  );
  let status = '';
  if (hits) status = hits.length > 0 ? searchStatusText(hits.length) : shown ? t('timeline.filter.none') : searchEmptyText(applied);
  else if (shown) status = tn('timeline.filter.status', topics.length, { n: shown.size, total: topics.length });
  const chips = useRef<HTMLDivElement>(null);
  const showEverything = () => {
    // The link goes with the filter: the "All" chip, first of the row, takes the focus.
    chips.current?.querySelector('button')?.focus();
    onSelect?.([]);
  };

  // The column stays beside the panel; docked, both take room from the chat, floating, the panel lies over the chat from the column's right edge.
  return (
    <div ref={dockRef} className="tl-dock" data-mode={panel.mode} data-open={panel.open ? 'true' : 'false'}>
      <TimelineRail
        ref={railRef}
        label={t('timeline.columnLabel')}
        periods={railPeriods}
        openLabel={t('timeline.open', { shortcut })}
        closeLabel={t('timeline.close', { shortcut })}
        expandShortcut={isMac() ? 'Meta+J' : 'Control+J'}
        panelId={panelId}
        open={panel.open}
        onKeyDownCapture={onRailKey}
        // Every date press arrives here, panel open or closed (the empty column does nothing): closed, it opens the panel at that period; open, it takes the panel there and keeps it open.
        onSelectPeriod={(periodId) => {
          const press = railPress(periodId, panel.open);
          // A period with nothing the filter shows: the filter goes, to show what was asked for.
          if (press.kind !== 'none' && shown && !tree.some((n) => n.id === press.periodId)) onSelect?.([]);
          if (press.kind === 'open') panel.openPanel(press.periodId, true);
          else if (press.kind === 'goto') panel.openPanel(press.periodId, false);
        }}
        onToggle={() => (panel.open ? panel.closePanel() : panel.openPanel(undefined, true))}
      />
      {panel.open && (
        <div className="tl-anchor">
          <TimelinePanel
            ref={panelRef}
            id={panelId}
            overlay={panel.mode === 'overlay'}
            label={t('timeline.title')}
            title={t('timeline.title')}
            onClose={() => panel.closePanel()}
            shortcut={shortcut}
            searchLabel={t('timeline.searchPlaceholder')}
            query={query}
            onQueryChange={setQuery}
            clearLabel={t('timeline.searchClear')}
            filters={
              streams && filter.streams.length > 0 ? (
                <StreamChips
                  ref={chips}
                  streams={filter.streams}
                  none={filter.none}
                  selected={filter.selected}
                  colors={streams.colors}
                  onSelectedChange={streams.onSelect}
                  onUnfilteredChange={(ids) => streams.onVisible(orgId, ids)}
                />
              ) : undefined
            }
            searchStatus={status}
            searchStatusAction={shown ? { label: t('waiting.filter.showAll'), onAction: showEverything } : undefined}
            passes={!paged ? passes.map((pass) => ({ id: pass, label: t(`timeline.backfill.${pass}`), onPress: () => openPass(pass) })) : undefined}
            onKeyDown={onPanelKey}
            onFocus={onPanelFocus}
          >
            {paged ? (
              <>
                {paged.shown.map((h) => hitRow(h, openHit))}
                {paged.more > 0 && (
                  <Button variant="ghost" size="sm" data-fk="m:hits" onClick={() => setShowAll(true)}>
                    {showMoreText(paged.more)}
                  </Button>
                )}
              </>
            ) : nodes.length === 0 ? (
              <EmptyState title={t('topic.none')} />
            ) : (
              <TimelineList>
                {tree.map((n) => (
                  <PeriodRow key={n.id} node={n} parent={null} ctx={ctx} />
                ))}
              </TimelineList>
            )}
          </TimelinePanel>
        </div>
      )}
    </div>
  );
});
