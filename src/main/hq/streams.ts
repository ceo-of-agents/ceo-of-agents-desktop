// Reading the streams of an hq: `streams/README.md` (the index), `streams/<slug>/stream.md` (the page), `events.md` (the diary) and, for one stream,
// the optional `state.md`, and the topic cards that name a stream. Tolerant: what cannot be read is left out or flagged, a broken stream never hides the others, nothing throws.
// Every read is hardened (no link on the way, inside the hq, size caps).
import fs from 'node:fs';
import path from 'node:path';
import { stripMarkdown } from '../../shared/strip-markdown';
import { dict, own } from '../../shared/own';
import { isStreamSlug, type StreamDetailResult, type StreamsInfo, type StreamSummary, type StreamTopics } from '../../shared/streams';
import { isChapterSlug } from '../../shared/chapters';
import { readHqText, resolveHqPath } from '../skills/safe-fs';
import { eventLines, field, indexEntries, oneLine, parseEvents, parseState, parseToTag, realDay, slugWords, splitCard, STATE_FILE_MAX, type DiaryLine, type ToTag } from './stream-format';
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
  /** The text of `events.md`; empty when there is none to read. */
  diary: string;
  /** The `## To tag` section of the page. */
  toTag: ToTag;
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
  const diary = readHqText(hqPath, ['streams', slug, 'events.md'], DIARY_CAP);
  // A diary that is there but cannot be read (over the cap, or no plain file) is not a stream without events.
  const diaryUnreadable = diary.kind === 'tooLarge' || diary.kind === 'unreadable';
  const events = diary.kind === 'ok' ? parseEvents(diary.text).events.filter((e) => e.date !== null) : [];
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
    diary: diary.kind === 'ok' ? diary.text : '',
    toTag: readable ? parseToTag(page ?? '') : { topics: [], items: [] },
    summary: {
      slug,
      title: str('title', 200) || slugWords(slug),
      line: str('line', 500) || null,
      lineAsOf: readable ? realDay(field(front, 'line_as_of')) : null,
      opened,
      lastEvent: newest,
      ...(readable && !diaryUnreadable ? {} : { unreadable: true as const }),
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

/**
 * The items each open stream lists under `## To tag`, its own page's and those of the streams merged into it. An item listed by several
 * open streams goes to the first by slug.
 */
export function listedByStream(records: readonly StreamRecord[], aliases: Readonly<Record<string, string>>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const taken = new Set<string>();
  // The records come in slug order.
  for (const target of records) {
    if (target.status !== 'open') continue;
    const from = records.filter((r) => own(aliases, r.slug) === target.slug);
    const items = [...new Set(from.flatMap((r) => r.toTag.items))].filter((c) => !taken.has(c));
    items.forEach((c) => taken.add(c));
    out.set(target.slug, items);
  }
  return out;
}

const withItems = (summary: StreamSummary, items: string[] | undefined): StreamSummary => (items?.length ? { ...summary, items } : summary);

export interface TopicCard {
  slug: string;
  /** Null when the card cannot be read. */
  front: Record<string, unknown> | null;
  body: string;
}

/** As `readTopicCards`, but null when the folder is there (or may be) and cannot be read. */
function scanTopicCards(hqPath: string): TopicCard[] | null {
  try {
    const dir = resolveHqPath(hqPath, ['company', 'threads'], false);
    if (!dir) return null;
    // `exists: false` also covers a folder that cannot be looked at.
    if (!dir.exists) return lstat(dir.abs) === null ? [] : null;
    if (!fs.lstatSync(dir.abs).isDirectory()) return null;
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
    return null;
  }
}

/** The topic cards of `company/threads/` (regular files with a slug name), readable or not, in name order. */
export const readTopicCards = (hqPath: string): TopicCard[] => scanTopicCards(hqPath) ?? [];

/** The stream slugs a topic card names (a list, or a single string). */
export function cardTags(front: Record<string, unknown> | null): string[] {
  const v = front ? own(front, 'streams') : undefined;
  return (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter((x): x is string => typeof x === 'string');
}

/**
 * The topics of each stream, open or closed: the cards that name it (or a slug that reads as it) and those its page, or a page merged
 * into it, lists under `## To tag`. A card can be in several streams; only the cards given count.
 */
function topicsByStream(cards: readonly TopicCard[], records: readonly StreamRecord[], aliases: Readonly<Record<string, string>>): Map<string, string[]> {
  const listed = new Map<string, string[]>();
  for (const r of records) {
    for (const topic of r.toTag.topics) {
      const to = listed.get(topic);
      if (to) to.push(aliases[r.slug]);
      else listed.set(topic, [aliases[r.slug]]);
    }
  }
  const out = new Map<string, string[]>();
  for (const c of cards) {
    const tagged = cardTags(c.front).map((t) => own(aliases, t)).filter((t): t is string => t !== undefined);
    for (const slug of new Set([...tagged, ...(listed.get(c.slug) ?? [])])) {
      const topics = out.get(slug);
      if (topics) topics.push(c.slug);
      else out.set(slug, [c.slug]);
    }
  }
  return out;
}

const newestFirst = (a: StreamSummary, b: StreamSummary): number => {
  const x = a.lastEvent ?? a.opened ?? '';
  const y = b.lastEvent ?? b.opened ?? '';
  return x !== y ? (x < y ? 1 : -1) : a.title.localeCompare(b.title) || (a.slug < b.slug ? -1 : 1);
};

export type StreamsRead = Pick<StreamsInfo, 'state' | 'open' | 'everOpened' | 'aliases' | 'topicCount' | 'topicStreams'>;

export function readStreams(hqPath: string): StreamsRead {
  const state = streamsState(hqPath);
  const records = readStreamRecords(hqPath);
  const aliases = resolveAliases(records);
  const listed = listedByStream(records, aliases);
  const cards = scanTopicCards(hqPath);
  let topicStreams: StreamTopics[] | null = null;
  if (cards && state !== 'unreadable') {
    const topics = topicsByStream(cards, records, aliases);
    topicStreams = records.flatMap((r): StreamTopics[] => {
      const found = topics.get(r.slug);
      return found ? [{ slug: r.slug, title: r.summary.title, ...(r.status === 'closed' ? { closed: true as const } : {}), topics: found }] : [];
    });
  }
  return {
    state,
    open: records.filter((r) => r.status === 'open').map((r) => withItems(r.summary, listed.get(r.slug))).sort(newestFirst),
    everOpened: records.length > 0,
    aliases,
    topicCount: cards?.length ?? 0,
    topicStreams,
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
  // Only for this view; the cap leaves room for CRLF, the format's own limit counts the text without it.
  const state = text(hqPath, ['streams', r.slug, 'state.md'], 2 * STATE_FILE_MAX);
  const digest = state === null ? null : parseState(state, eventLines(r.diary));
  // Newest first; among one day the file's order stays.
  const events = [...r.events].sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : 0));
  const listed = listedByStream(records, aliases).get(r.slug);
  return {
    ok: true,
    stream: {
      ...(digest ? { digest } : {}),
      ...withItems(r.summary, listed),
      events: events.map((e) => ({ date: e.date!, kind: e.kind, text: stripMarkdown(e.text) })),
      topics: topicsByStream(readTopicCards(hqPath), records, aliases).get(r.slug) ?? [],
    },
  };
}
