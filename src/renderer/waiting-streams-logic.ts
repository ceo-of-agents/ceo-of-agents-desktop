// The streams of the waiting items: which stream an item shows, and the "Waiting on you" cards under their streams. Pure, no React.
import type { LookName } from '@ceo-of-agents/design-system';
import type { StreamsInfo, StreamSummary } from '../shared/streams';
import type { WaitingItem } from '../shared/types';

const NONE: ReadonlySet<string> = new Set();

/** The open streams in the order of the Streams section; `closing` are the slugs it hides while their closing waits. None unless the org's streams could be read. */
export const openStreams = (info: StreamsInfo | null | undefined, closing: ReadonlySet<string> = NONE): StreamSummary[] =>
  info?.state === 'ready' ? info.open.filter((s) => !closing.has(s.slug)) : [];

/** The dots of the streams: the look colours of the mockup. More streams than colours repeat them: the name is always beside the dot. */
export const STREAM_COLORS = ['blue', 'pink', 'lime', 'fuchsia'] as const satisfies readonly LookName[];

/** The colour of each open stream, by the order they were opened in, so a new event or a new stream changes no other stream's colour. */
export function streamColors(info: StreamsInfo | null | undefined): ReadonlyMap<string, LookName> {
  const byAge = [...openStreams(info)].sort((a, b) => (a.opened ?? '').localeCompare(b.opened ?? '') || a.slug.localeCompare(b.slug));
  return new Map(byAge.map((s, i) => [s.slug, STREAM_COLORS[i % STREAM_COLORS.length]]));
}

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

export interface StreamRows<T> {
  /** Null: the rows with no stream. */
  stream: StreamSummary | null;
  rows: T[];
}

/** The rows under their streams, in the order of `open`, those with none last; a stream with no row is left out. Inside a group the rows keep their order. */
export function groupByStream<T>(rows: readonly T[], open: readonly StreamSummary[], streamOf: (row: T) => StreamSummary | null): StreamRows<T>[] {
  const bySlug = new Map<string | null, T[]>();
  for (const row of rows) {
    const found = streamOf(row)?.slug;
    const slug = found !== undefined && open.some((s) => s.slug === found) ? found : null;
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), row]);
  }
  return [...open, null].flatMap((stream) => {
    const mine = bySlug.get(stream?.slug ?? null);
    return mine ? [{ stream, rows: mine }] : [];
  });
}
