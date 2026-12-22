// Whole-chat search for the timeline. Pure: no DOM, no IPC; it runs over every entry the renderer holds.
import { liveMarkersOf, loneMarkersOf } from './chapters';
import { t, tn, type TimelineLocale } from './strings';
import { compareTopics, type TimelineNode, type TimelineTopic } from './timeline';
import { fmtRange } from './timeline-format';
import type { ThreadEntry } from './types';

export const SEARCH_PAGE = 7;
export const SEARCH_DEBOUNCE_MS = 120;
const SNIPPET_LENGTH = 120;
const SNIPPET_LEAD = 36;

export type Range = [number, number];

const MARKS = /[̀-ͯ]/g;

/** Lower-case, accent-free text for matching; `map[i]` is the index in the original of normalised char i, with a final sentinel (the original length). */
export function normalizeForSearch(s: string): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  let i = 0;
  for (const ch of s) {
    const norm = ch.normalize('NFD').replace(MARKS, '').toLowerCase().normalize('NFD').replace(MARKS, '');
    for (let k = 0; k < norm.length; k++) map.push(i);
    text += norm;
    i += ch.length;
  }
  map.push(s.length);
  return { text, map };
}

/** Non-overlapping matches of `query` in `original`, left to right, as [start, end) in original indices. */
export function findRanges(original: string, query: string): Range[] {
  const q = normalizeForSearch(query.trim()).text;
  if (!q) return [];
  const { text, map } = normalizeForSearch(original);
  const out: Range[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(q, from);
    if (at < 0) break;
    const end = at + q.length;
    const start = map[at];
    // The end is the first original index after the char holding the last matched normalised char.
    let j = end;
    while (j < map.length - 1 && map[j] === map[end - 1]) j++;
    const stop = end >= map.length ? map[map.length - 1] : map[j];
    if (out.length === 0 || start >= out[out.length - 1][1]) out.push([start, stop]);
    from = end;
  }
  return out;
}

export interface SearchSnippetMessage {
  kind: 'message';
  who: 'you' | 'assistant';
  author: string;
  text: string;
  ranges: Range[];
  cutStart: boolean;
  cutEnd: boolean;
}
export interface SearchSnippetLine {
  kind: 'line';
  text: string;
  ranges: Range[];
}
export interface SearchHit {
  topicId: string;
  title: string;
  titleRanges: Range[];
  where: string;
  matchCount: number;
  targetEntryId: string | null;
  snippet: SearchSnippetMessage | SearchSnippetLine | null;
}
export interface SearchResult {
  hits: SearchHit[];
  total: number;
}
export interface SearchInput {
  entries: ThreadEntry[];
  owners: ReadonlyMap<string, string>;
  topics: TimelineTopic[];
  tree: TimelineNode[];
  locale: TimelineLocale;
}

/** For every topic id (hidden week topics included), the top-level node whose subtree holds it. */
export function topLevelByTopic(tree: TimelineNode[]): Map<string, TimelineNode> {
  const out = new Map<string, TimelineNode>();
  const walk = (n: TimelineNode, top: TimelineNode): void => {
    if (n.children.type === 'topics') {
      for (const t of n.children.topics) out.set(t.id, top);
      for (const t of n.children.hiddenTopics) out.set(t.id, top);
    } else for (const c of n.children.nodes) walk(c, top);
  };
  for (const n of tree) walk(n, n);
  return out;
}

/**
 * The text of an assistant entry without the marker paragraphs that opened a topic. `started`: the topics that start at this entry,
 * which is how a later paragraph of an entry saved without `blockStarts` is known to have opened one.
 */
function searchableText(e: ThreadEntry, started: ReadonlySet<string> | undefined): string {
  if (e.kind !== 'assistant') return e.text;
  const old = e.blockStarts === undefined && started ? loneMarkersOf(e.text).filter((m) => started.has(m.slug)) : [];
  const cuts = new Map([...liveMarkersOf(e), ...old].map((m) => [m.at, m.end]));
  if (!cuts.size) return e.text;
  let text = e.text;
  for (const [at, end] of [...cuts].sort((a, b) => b[0] - a[0])) text = text.slice(0, at) + text.slice(end);
  return text.replace(/^\s+/, '');
}

function snippetOf(e: ThreadEntry, text: string, query: string): SearchSnippetMessage {
  const flat = text.replace(/\s+/g, ' ').trim();
  const all = findRanges(flat, query);
  const hit = all[0] ?? [0, 0];
  const start = Math.max(0, hit[0] - SNIPPET_LEAD);
  const end = Math.min(flat.length, start + SNIPPET_LENGTH);
  const ranges: Range[] = [];
  for (const [a, b] of all) {
    const s = Math.max(a, start);
    const f = Math.min(b, end);
    if (s < f) ranges.push([s - start, f - start]);
  }
  const user = e.kind === 'user';
  return {
    kind: 'message',
    who: user ? 'you' : 'assistant',
    author: user ? t('timeline.you') : e.author,
    text: flat.slice(start, end),
    ranges,
    cutStart: start > 0,
    cutEnd: end < flat.length,
  };
}

export function searchChat(input: SearchInput, query: string): SearchResult | null {
  const q = query.trim();
  if (!q) return null;
  const { entries, owners, topics, tree, locale } = input;
  const byId = new Map(topics.map((t) => [t.id, t]));
  const tops = topLevelByTopic(tree);
  const startedAt = new Map<string, Set<string>>();
  for (const t of topics) if (t.startEntryId) startedAt.set(t.startEntryId, (startedAt.get(t.startEntryId) ?? new Set()).add(t.id));
  const matches = new Map<string, Array<{ entry: ThreadEntry; text: string }>>();
  for (const e of entries) {
    if (e.kind !== 'user' && e.kind !== 'assistant') continue;
    const topicId = owners.get(e.id);
    if (!topicId || !byId.has(topicId)) continue;
    const text = searchableText(e, startedAt.get(e.id));
    if (findRanges(text, q).length === 0) continue;
    const list = matches.get(topicId);
    if (list) list.push({ entry: e, text });
    else matches.set(topicId, [{ entry: e, text }]);
  }
  const hits: SearchHit[] = [];
  for (const topic of [...topics].sort(compareTopics)) {
    const titleRanges = findRanges(topic.title, q);
    const lineRanges = topic.line ? findRanges(topic.line, q) : [];
    const msgs = matches.get(topic.id) ?? [];
    if (!titleRanges.length && !lineRanges.length && !msgs.length) continue;
    const period = tops.get(topic.id)?.name;
    let where = [period, fmtRange(topic.start, topic.end, locale)].filter(Boolean).join(', ');
    if (msgs.length >= 1) where += `, ${tn('timeline.messages', msgs.length)}`;
    let snippet: SearchHit['snippet'] = null;
    if (msgs.length) snippet = snippetOf(msgs[0].entry, msgs[0].text, q);
    else if (topic.line) snippet = { kind: 'line', text: topic.line, ranges: lineRanges };
    hits.push({
      topicId: topic.id,
      title: topic.title,
      titleRanges,
      where,
      matchCount: msgs.length,
      targetEntryId: msgs.length ? msgs[0].entry.id : topic.startEntryId,
      snippet,
    });
  }
  return { hits, total: hits.length };
}

export function pageHits(result: SearchResult, showAll: boolean): { shown: SearchHit[]; more: number } {
  if (showAll) return { shown: result.hits, more: 0 };
  return { shown: result.hits.slice(0, SEARCH_PAGE), more: Math.max(0, result.hits.length - SEARCH_PAGE) };
}

export const searchStatusText = (total: number): string => tn('timeline.found', total);
export const searchEmptyText = (query: string): string => t('timeline.empty', { query: query.trim() });
export const showMoreText = (n: number): string => t('timeline.showMore', { count: n });
