// Reading the streams of an hq: `streams/README.md` (the index), `streams/<slug>/stream.md` (the page) and `events.md` (the diary), and the topic
// cards that name a stream. Tolerant: what cannot be read is left out or flagged, a broken stream never hides the others, nothing throws.
// Every read is hardened (no link on the way, inside the hq, size caps).
import fs from 'node:fs';
import path from 'node:path';
import { stripMarkdown } from '../../shared/strip-markdown';
import { dict, own } from '../../shared/own';
import { isStreamSlug, type StreamDetailResult, type StreamsInfo, type StreamSummary } from '../../shared/streams';
import { isChapterSlug } from '../../shared/chapters';
import { readHqText, resolveHqPath } from '../skills/safe-fs';
import { field, indexEntries, oneLine, parseEvents, realDay, slugWords, splitCard, type DiaryLine } from './stream-format';
import { MAX_CARD_BYTES, MAX_CARDS } from './threads';

export const PAGE_CAP = 64 * 1024;
export const DIARY_CAP = 2 * 1024 * 1024;
export const INDEX_CAP = 512 * 1024;
export const MAX_STREAMS = 500;

export type StreamsState = StreamsInfo['state'];

const lstat = (p: string): fs.Stats | null | 'error' => {
  try {
    return fs.lstatSync(p);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? null : 'error';
  }
};

/** `hidden` without `streams/README.md`; `unreadable` when it is there but the folder or the index is not what it should be. */
export function streamsState(hqPath: string): StreamsState {
  const folder = path.join(hqPath, 'streams');
  const st = lstat(folder);
  if (st === null) return 'hidden';
  if (st === 'error') return 'unreadable';
  const readme = lstat(path.join(folder, 'README.md'));
  if (readme === null) return 'hidden';
  if (st.isSymbolicLink() || !st.isDirectory() || readme === 'error' || !readme.isFile()) return 'unreadable';
  try {
    fs.readdirSync(folder);
  } catch {
    return 'unreadable';
  }
  return 'ready';
}

function text(hqPath: string, rel: string[], cap: number): string | null {
  const r = readHqText(hqPath, rel, cap);
  return r.kind === 'ok' ? r.text : null;
}

export interface StreamRecord {
  slug: string;
  summary: StreamSummary;
  status: 'open' | 'closed';
  mergedInto: string | null;
  question: string;
  /** Valid events, in file order. */
  events: DiaryLine[];
}

/** Every stream folder of the hq, in name order. Empty when the streams are not `ready`. */
export function readStreamRecords(hqPath: string): StreamRecord[] {
  if (streamsState(hqPath) !== 'ready') return [];
  try {
    const folder = path.join(hqPath, 'streams');
    const listed = indexEntries(text(hqPath, ['streams', 'README.md'], INDEX_CAP) ?? '');
    const names = fs.readdirSync(folder).filter(isStreamSlug).sort();
    const out: StreamRecord[] = [];
    for (const slug of names) {
      if (out.length >= MAX_STREAMS) break;
      try {
        const st = fs.lstatSync(path.join(folder, slug));
        if (!st.isDirectory() || fs.readdirSync(path.join(folder, slug)).length === 0) continue;
        out.push(readOne(hqPath, slug, listed.get(slug)?.section === 'Closed'));
      } catch {
        // a folder that cannot be looked into is left out
      }
    }
    return out;
  } catch {
    return [];
  }
}

function readOne(hqPath: string, slug: string, listedClosed: boolean): StreamRecord {
  const page = text(hqPath, ['streams', slug, 'stream.md'], PAGE_CAP);
  const { front } = splitCard(page ?? '');
  const status = field(front, 'status');
  const readable = field(front, 'schema') === 'stream/1' && (status === 'open' || status === 'closed');
  const diary = text(hqPath, ['streams', slug, 'events.md'], DIARY_CAP);
  const events = diary === null ? [] : parseEvents(diary).events.filter((e) => e.date !== null);
  const newest = events.reduce<string | null>((best, e) => (best === null || e.date! > best ? e.date : best), null);
  const str = (key: string, max: number): string => {
    const v = readable ? field(front, key) : undefined;
    return typeof v === 'string' ? oneLine(v).slice(0, max) : '';
  };
  const opened = readable ? realDay(field(front, 'opened')) : null;
  const merged = readable ? field(front, 'merged_into') : undefined;
  return {
    slug,
    status: readable ? (status as 'open' | 'closed') : listedClosed ? 'closed' : 'open',
    mergedInto: isStreamSlug(merged) ? merged : null,
    question: str('question', 500),
    events,
    summary: {
      slug,
      title: str('title', 200) || slugWords(slug),
      line: str('line', 500) || null,
      lineAsOf: readable ? realDay(field(front, 'line_as_of')) : null,
      opened,
      lastEvent: newest ?? opened,
      ...(readable ? {} : { unreadable: true as const }),
    },
  };
}

/** Every known slug to the one it reads as: `merged_into` followed, stopping at an unknown stream or a loop. */
export function resolveAliases(records: readonly StreamRecord[]): Record<string, string> {
  const by = new Map(records.map((r) => [r.slug, r] as const));
  const out = dict<string>();
  for (const r of records) {
    let slug = r.slug;
    const seen = new Set([slug]);
    for (let next = r.mergedInto; next && by.has(next) && !seen.has(next); next = by.get(next)!.mergedInto) {
      seen.add(next);
      slug = next;
    }
    out[r.slug] = slug;
  }
  return out;
}

export interface TopicCard {
  slug: string;
  /** Null when the card cannot be read. */
  front: Record<string, unknown> | null;
  body: string;
}

/** The topic cards of `company/threads/` (regular files with a slug name), readable or not, in name order. */
export function readTopicCards(hqPath: string): TopicCard[] {
  try {
    const dir = resolveHqPath(hqPath, ['company', 'threads'], false);
    if (!dir?.exists || !fs.lstatSync(dir.abs).isDirectory()) return [];
    return fs
      .readdirSync(dir.abs, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'README.md' && isChapterSlug(e.name.slice(0, -3)))
      .map((e) => e.name)
      .sort()
      .slice(0, MAX_CARDS)
      .map((name) => {
        const raw = text(hqPath, ['company', 'threads', name], MAX_CARD_BYTES);
        return { slug: name.slice(0, -3), ...(raw === null ? { front: null, body: '' } : splitCard(raw)) };
      });
  } catch {
    return [];
  }
}

/** The stream slugs a topic card names (a list, or a single string). */
export function cardTags(front: Record<string, unknown> | null): string[] {
  const v = front ? own(front, 'streams') : undefined;
  return (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter((x): x is string => typeof x === 'string');
}

const newestFirst = (a: StreamSummary, b: StreamSummary): number => {
  const x = a.lastEvent ?? '';
  const y = b.lastEvent ?? '';
  return x !== y ? (x < y ? 1 : -1) : a.title.localeCompare(b.title) || (a.slug < b.slug ? -1 : 1);
};

export type StreamsRead = Pick<StreamsInfo, 'state' | 'open' | 'everOpened' | 'aliases' | 'topicCount'>;

export function readStreams(hqPath: string): StreamsRead {
  const state = streamsState(hqPath);
  const records = readStreamRecords(hqPath);
  return {
    state,
    open: records.filter((r) => r.status === 'open').map((r) => r.summary).sort(newestFirst),
    everOpened: records.length > 0,
    aliases: resolveAliases(records),
    topicCount: readTopicCards(hqPath).length,
  };
}

/** One open stream; a merged slug reads as the stream it was merged into. `gone` when it is closed or not there. */
export function readStream(hqPath: string, slug: string): StreamDetailResult {
  if (streamsState(hqPath) === 'unreadable') return { ok: false, reason: 'unreadable' };
  const records = readStreamRecords(hqPath);
  const aliases = resolveAliases(records);
  const to = isStreamSlug(slug) ? own(aliases, slug) : undefined;
  const r = records.find((x) => x.slug === to);
  if (!r || r.status !== 'open') return { ok: false, reason: 'gone' };
  if (r.summary.unreadable) return { ok: false, reason: 'unreadable' };
  // Newest first; among one day the file's order stays.
  const events = [...r.events].sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : 0));
  return {
    ok: true,
    stream: {
      ...r.summary,
      events: events.map((e) => ({ date: e.date!, kind: e.kind, text: stripMarkdown(e.text) })),
      topics: readTopicCards(hqPath)
        .filter((c) => cardTags(c.front).some((t) => own(aliases, t) === r.slug))
        .map((c) => c.slug),
    },
  };
}
