// The Streams section and view, the parts that need no React: what the section shows, the dates, the names and the waiting items of
// a stream.
import type { StreamFind, StreamsInfo, StreamSummary, StreamFindFailure } from '../shared/streams';
import { MIN_TOPICS_TO_OFFER, STREAMS_SHOWN } from '../shared/streams';
import type { WaitingEntry, WaitingItem } from '../shared/types';
import { formatDate, formatDateLong } from '../shared/format';
import { t } from '../shared/strings';
import { asksTheCeo, isParsedWaiting } from '../shared/waiting';
import { shortDate } from './chapter-logic';
import { dueEnd } from './panel-logic';

export type BannerKind = 'offer' | 'running' | 'paused' | 'failed' | 'ready' | 'nothing';

/** The banner that works out the first streams, null when none shows. */
export function bannerOf(info: StreamsInfo): BannerKind | null {
  if (info.state !== 'ready' || info.dismissed || info.readOnly) return null;
  if (info.find.status !== 'none') return info.find.status;
  return !info.everOpened && info.topicCount >= MIN_TOPICS_TO_OFFER ? 'offer' : null;
}

export type SectionBody =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'unreadable' }
  | { kind: 'content'; rows: StreamSummary[]; banner: BannerKind | null; empty: boolean };

/**
 * What the section shows. `closing` are the slugs hidden while their closing waits for its undo time or its write. Before the first
 * read, `hasStreams` (from the org's view) says whether there is a section to wait for.
 */
export function sectionBody(info: StreamsInfo | null, closing: ReadonlySet<string>, dismissed = false, hasStreams = false): SectionBody {
  if (!info) return { kind: hasStreams ? 'loading' : 'hidden' };
  if (info.state === 'hidden') return { kind: 'hidden' };
  if (info.state === 'unreadable') return { kind: 'unreadable' };
  const rows = info.open.filter((s) => !closing.has(s.slug));
  const banner = dismissed ? null : bannerOf(info);
  return { kind: 'content', rows, banner, empty: rows.length === 0 && banner === null };
}

/** The numbers of a search: `find.done` counts finished parts, so the one being worked on is the next. */
export const searchProgress = (find: Pick<StreamFind, 'done' | 'total'>): { done: number; total: number } => ({ done: Math.min(find.done + 1, find.total), total: find.total });

export const visibleRows = <T,>(rows: readonly T[], all: boolean): readonly T[] => (all ? rows : rows.slice(0, STREAMS_SHOWN));

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const localDay = (day: string): Date | null => {
  const m = DAY_RE.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** "27 Dec"; with the year when it is not the current one. Empty when there is no date. */
export function streamDate(day: string | null, now: Date = new Date()): string {
  const d = day ? localDay(day) : null;
  if (!d) return '';
  return d.getFullYear() === now.getFullYear() ? shortDate(d.toISOString()) : formatDate(d);
}

const rowDay = (s: StreamSummary): string | null => s.lastEvent ?? s.opened;

/** Under a row's title: "Last event 27 Dec", "Opened 27 Dec" for a stream with no event, nothing without a date. */
export function rowDate(s: StreamSummary, now: Date = new Date()): string {
  const date = streamDate(rowDay(s), now);
  return date && t(s.lastEvent ? 'streams.row.lastEvent' : 'streams.row.opened', { date });
}

export const lineOf = (s: Pick<StreamSummary, 'line' | 'unreadable'>): string =>
  s.unreadable ? t('streams.oneUnreadable') : (s.line ?? t('streams.noLine'));

/** A row's accessible name: title, "last event {full date}" or "opened {full date}", line. */
export function rowName(s: StreamSummary): string {
  const d = localDay(rowDay(s) ?? '');
  return [s.title, d ? t(s.lastEvent ? 'streams.lastEvent' : 'streams.opened', { date: formatDateLong(d) }) : '', lineOf(s)].filter(Boolean).join(', ');
}

const URGENCY = { high: 0, normal: 1, low: 2 } as const;

/**
 * The waiting items of a stream that ask the CEO (a `{wait}` group heading asks nothing): urgent first, then by due date. An item
 * whose marker names a stream the org knows belongs to that one (a merged slug reads as the one it was merged into); any other
 * belongs to the stream that lists its code (`listed`).
 */
export function streamWaiting(entries: readonly WaitingEntry[], aliases: Readonly<Record<string, string>>, slug: string, listed: readonly string[] = []): WaitingItem[] {
  const due = (i: WaitingItem) => dueEnd(i.due)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const rank = (i: WaitingItem) => URGENCY[i.urgency ?? 'normal'];
  const mine = (i: WaitingItem) => (i.stream && Object.prototype.hasOwnProperty.call(aliases, i.stream) ? aliases[i.stream] === slug : listed.includes(i.code));
  const seen = new Set<string>();
  return entries
    .filter(isParsedWaiting)
    .filter((i) => asksTheCeo(i) && mine(i) && !seen.has(i.code) && !!seen.add(i.code))
    .sort((a, b) => rank(a) - rank(b) || due(a) - due(b));
}

/** The reason the main process gave for refusing to estimate or start the search, as a sentence. */
export function refusedText(reason: StreamFindFailure | string): string {
  if (reason === 'cantStart' || reason === 'unknownOrg') return t(`chapters.backfill.refused.${reason}`);
  if (reason === 'updateOrg' || reason === 'closedOrg') return t(`streams.intro.err.${reason}`);
  return reason;
}
