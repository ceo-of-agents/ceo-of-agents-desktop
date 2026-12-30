// The streams of the waiting items: which stream an item shows, its name and color, and what the stream filter shows. Pure, no React.
import { streamColorNames, type StreamColorName } from '@ceo-of-agents/design-system';
import { isStreamSlug, type StreamsInfo, type StreamSummary } from '../shared/streams';
import type { ScheduledProblem } from '../shared/scheduled';
import type { WaitingEntry, WaitingItem } from '../shared/types';
import { asksTheCeo, isParsedWaiting } from '../shared/waiting';

const NONE: ReadonlySet<string> = new Set();

/** The open streams in the order of the Streams section; `closing` are the slugs it hides while their closing waits. None unless the org's streams could be read. */
export const openStreams = (info: StreamsInfo | null | undefined, closing: ReadonlySet<string> = NONE): StreamSummary[] =>
  info?.state === 'ready' ? info.open.filter((s) => !closing.has(s.slug)) : [];

/** The name of a stream wherever a label or a chip shows it. */
export const streamName = (stream: Pick<StreamSummary, 'title'>): string => stream.title;

/**
 * The open stream of an item, null when it has none. A marker that names a stream the org knows decides (a merged slug reads as its
 * target), also when that stream is closed: then the item has none. Without one, or with a marker nobody knows, it is the stream
 * that lists the item's code under "To tag". The same rule as `streamWaiting`, so a stream's view lists every item that shows it.
 * A child never takes its parent's stream.
 */
export function streamOfItem(item: Pick<WaitingItem, 'code' | 'stream'>, info: StreamsInfo | null | undefined, closing?: ReadonlySet<string>): StreamSummary | null {
  if (info?.state !== 'ready') return null;
  const slug = item.stream && Object.prototype.hasOwnProperty.call(info.aliases, item.stream)
    ? info.aliases[item.stream]
    : info.open.find((s) => s.items?.includes(item.code))?.slug;
  return openStreams(info, closing).find((s) => s.slug === slug) ?? null;
}

const asksIn = (waiting: readonly WaitingEntry[]): WaitingItem[] => waiting.filter(isParsedWaiting).filter(asksTheCeo);

interface StreamTally { stream: StreamSummary; count: number; oldest: string | null }

/** The streams with a waiting item, with how many and since when the longest one waits. */
function tally(items: readonly WaitingItem[], info: StreamsInfo | null | undefined, closing?: ReadonlySet<string>): StreamTally[] {
  const bySlug = new Map<string, StreamTally>();
  for (const item of items) {
    const stream = streamOfItem(item, info, closing);
    if (!stream) continue;
    const was = bySlug.get(stream.slug) ?? { stream, count: 0, oldest: null };
    const oldest = item.since && (!was.oldest || item.since < was.oldest) ? item.since : was.oldest;
    bySlug.set(stream.slug, { stream, count: was.count + 1, oldest });
  }
  return [...bySlug.values()];
}

/** Longest waiting first, an unknown day last. */
const byWait = (a: StreamTally, b: StreamTally): number => (a.oldest ?? '￿').localeCompare(b.oldest ?? '￿');

// ---------- colors ----------

/**
 * Slug to color. In it: the streams with a waiting item, null for one that found none free and stays neutral; and other streams
 * that have a color, those visible elsewhere (`others`). One of those without a color is left out, so null always means a neutral
 * stream that waits.
 */
export type StreamColors = ReadonlyMap<string, StreamColorName | null>;

/**
 * The colors after a reading of the list. A stream keeps what it has while it has a waiting item. One that starts to wait takes the
 * first free color (the longest waiting first, then by slug), or stays neutral until it has nothing waiting.
 *
 * `others` are streams visible elsewhere, most important first; they come after the waiting ones. One keeps the color it has, also
 * the one it had while it waited, or takes a free one in that order, at any later reading too. When none is free for a stream that
 * starts to wait, it takes the color of the last of `others` that has one and nothing waiting.
 *
 * A stream neither waiting nor in `others` loses its color.
 *
 * `others` is null while nobody has said what is visible elsewhere. A stream not waiting then keeps its color as long as it could
 * be visible there: it has a topic, or the topics could not be read. None of them gets a new one, and the one with the fewest
 * topics gives its color first.
 *
 * `prev` itself when nothing changes. Call it only with a list and streams that were read.
 */
export function assignColors(prev: StreamColors, waiting: readonly WaitingEntry[], info: StreamsInfo, others: readonly string[] | null = null): StreamColors {
  if (info.state !== 'ready') return prev;
  const waitingNow = tally(asksIn(waiting), info);
  const held = new Set(waitingNow.map((x) => x.stream.slug));
  // A stream whose page could not be read may have lost the items it lists: it is left as it is.
  for (const s of info.open) if (s.unreadable && prev.has(s.slug)) held.add(s.slug);
  const topicCounts = info.topicStreams && new Map(info.topicStreams.map((s) => [s.slug, s.topics.length]));
  const visible = (slug: string) => (others ? others.includes(slug) : !topicCounts || (topicCounts.get(slug) ?? 0) > 0);
  const next = new Map([...prev].filter(([slug, color]) => held.has(slug) || (color !== null && visible(slug))));
  const count = (slug: string) => topicCounts?.get(slug) ?? 0;
  // Most important first: the last one gives its color away first.
  const ranked = others ?? [...next.keys()].sort((a, b) => count(b) - count(a) || a.localeCompare(b));
  const free = () => streamColorNames.find((c) => ![...next.values()].includes(c));
  const fresh = waitingNow.filter((x) => !next.has(x.stream.slug)).sort((a, b) => byWait(a, b) || a.stream.slug.localeCompare(b.stream.slug));
  for (const { stream } of fresh) {
    let color = free();
    if (!color) {
      const last = [...ranked].reverse().find((slug) => !held.has(slug) && next.get(slug));
      if (last !== undefined) {
        color = next.get(last) ?? undefined;
        next.delete(last);
      }
    }
    next.set(stream.slug, color ?? null);
  }
  for (const slug of others ?? []) {
    const color = held.has(slug) || next.has(slug) ? undefined : free();
    if (color) next.set(slug, color);
  }
  const same = next.size === prev.size && [...next].every(([slug, color]) => prev.get(slug) === color);
  return same ? prev : next;
}

const colorKey = (orgId: string): string => `coa.streamColors.${orgId}`;

/** The stored colors of an org. What is not a color, is a color already taken or is not a slug is dropped; anything else unreadable is empty. */
export function loadColors(storage: Pick<Storage, 'getItem'>, orgId: string): StreamColors {
  const out = new Map<string, StreamColorName | null>();
  try {
    const raw: unknown = JSON.parse(storage.getItem(colorKey(orgId)) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [slug, value] of Object.entries(raw)) {
      const color = streamColorNames.find((c) => c === value);
      if (!isStreamSlug(slug) || (value !== null && (!color || [...out.values()].includes(color)))) continue;
      out.set(slug, color ?? null);
    }
  } catch {
    // bad JSON or no storage: start over
  }
  return out;
}

export function saveColors(storage: Pick<Storage, 'setItem'>, orgId: string, colors: StreamColors): void {
  try {
    storage.setItem(colorKey(orgId), JSON.stringify(Object.fromEntries(colors)));
  } catch {
    // full or no storage: the colors last as long as the app
  }
}

// ---------- the filter ----------

/** The id of the "No stream" chip; never a slug. */
export const NO_STREAM = ':none';

export interface FilterChip { id: string; label: string; count: number }

export interface StreamFilterView {
  /** The chips of the streams with a waiting item: most items first, then longest waiting, then name. Empty: no filter is shown. */
  streams: FilterChip[];
  /** The "No stream" chip, when something is under it. */
  none: number | null;
  /** The chips that are on, of those shown. Empty: all. */
  selected: string[];
  /** A group (a parent with its children) is shown when it or one of them matches. */
  shows(group: readonly WaitingItem[]): boolean;
  /** Problem cards and lines the app could not read: they go with "No stream". */
  showsOther: boolean;
  /** Of the header's count, how many are not shown, and how many of those are urgent. */
  hidden: number;
  hiddenUrgent: number;
  /** Lines the app could not read are among what is hidden. */
  hidesUnread: boolean;
}

/** Each parent with its children; an item whose parent is not in the list is on its own (as `groupWaiting`). */
function families(items: readonly WaitingItem[]): WaitingItem[][] {
  const codes = new Set(items.map((i) => i.code));
  const top = (i: WaitingItem) => (i.parent && i.parent !== i.code && codes.has(i.parent) ? i.parent : i.code);
  const out = new Map<string, WaitingItem[]>();
  for (const i of items) out.set(top(i), [...(out.get(top(i)) ?? []), i]);
  return [...out.values()];
}

export function filterWaiting(waiting: readonly WaitingEntry[], problems: readonly ScheduledProblem[], info: StreamsInfo | null | undefined, closing: ReadonlySet<string> | undefined, selected: readonly string[]): StreamFilterView {
  const items = waiting.filter(isParsedWaiting);
  const asks = items.filter(asksTheCeo);
  const streams = tally(asks, info, closing)
    .sort((a, b) => b.count - a.count || byWait(a, b) || streamName(a.stream).localeCompare(streamName(b.stream)))
    .map((x) => ({ id: x.stream.slug, label: streamName(x.stream), count: x.count }));
  const streamId = (item: WaitingItem) => streamOfItem(item, info, closing)?.slug ?? NO_STREAM;
  const unread = items.length < waiting.length;
  const count = asks.filter((i) => streamId(i) === NO_STREAM).length + problems.length;
  const none = streams.length > 0 && (count > 0 || unread) ? count : null;
  const ids = new Set(streams.map((s) => s.id));
  if (none !== null) ids.add(NO_STREAM);
  const on = streams.length > 0 ? selected.filter((id) => ids.has(id)) : [];
  const shows = (group: readonly WaitingItem[]) => on.length === 0 || group.some((i) => on.includes(streamId(i)));
  const showsOther = on.length === 0 || on.includes(NO_STREAM);
  const gone = families(items).filter((g) => !shows(g)).flat().filter(asksTheCeo);
  return {
    streams,
    none,
    selected: on,
    shows,
    showsOther,
    hidden: gone.length + (showsOther ? 0 : problems.length),
    hiddenUrgent: gone.filter((i) => i.urgency === 'high').length,
    hidesUnread: unread && !showsOther,
  };
}

/** The codes of the items the filter shows, null while it is off. */
export function shownCodes(waiting: readonly WaitingEntry[], view: StreamFilterView): ReadonlySet<string> | null {
  if (view.selected.length === 0) return null;
  return new Set(families(waiting.filter(isParsedWaiting)).filter((g) => view.shows(g)).flat().map((i) => i.code));
}

/** The selection without the streams that have nothing waiting any more; `selected` itself when all still have. */
export function pruneSelection(selected: readonly string[], waiting: readonly WaitingEntry[], problems: readonly ScheduledProblem[], info: StreamsInfo): readonly string[] {
  if (info.state !== 'ready') return selected;
  // A closing that can still be undone keeps its place: `closing` is left out.
  const next = filterWaiting(waiting, problems, info, undefined, selected).selected;
  return next.length === selected.length ? selected : next;
}
