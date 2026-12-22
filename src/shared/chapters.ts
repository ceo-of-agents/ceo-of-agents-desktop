// Chat chapters: the chief of staff opens a reply with a marker link, `[title](coa:chapter/<slug>)`, when the topic changes. Pure
// rules shared by main and renderer: the marker, the merged chapter list (live markers, thread cards of the hq, chapters found by the
// app's backfill), the live state, the grouping of the index and the text of a "Resume chapter" message. Never throws.
//
// The log of the chief of staff (`cos.jsonl`) is never rewritten: a chapter points into it by entry id only.
import { dict, own } from './own';
import type { PeriodSummaries } from './periods';
import type { ThreadEntry } from './types';
import { cutQuote, quoteBlock } from './quote';

export type ChapterState = 'open' | 'waiting' | 'closed';
export const CHAPTER_STATES: readonly ChapterState[] = ['open', 'waiting', 'closed'];
export const isChapterState = (v: unknown): v is ChapterState => v === 'open' || v === 'waiting' || v === 'closed';

/** Where a chapter or a card came from: the chief of staff in chat, or the app's backfill of the old log. */
export type ChapterSource = 'chat' | 'backfill';

// ---------- marker ----------

/** A chapter slug: 1 to 60 characters, lowercase letters, digits and hyphens, no hyphen at either end. */
export const CHAPTER_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
export const isChapterSlug = (v: unknown): v is string => typeof v === 'string' && CHAPTER_SLUG_RE.test(v);

/** A marker paragraph, whole: `[title](coa:chapter/<slug>)`. The title is 1 to 80 characters with no newline, `[` or `]`. */
export const CHAPTER_LINK_RE = /^\[([^[\]\n\r]{1,80})\]\(coa:chapter\/([a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?)\)$/;
const CHAPTER_HREF_RE = /^coa:chapter\/([a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?)$/;

export interface ChapterMarker {
  slug: string;
  title: string;
}

/** The slug in a `coa:chapter/<slug>` link target, or null for any other form (a wrong slug, a suffix, another `coa:` kind). */
export function parseChapterHref(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  const m = CHAPTER_HREF_RE.exec(href);
  return m ? m[1] : null;
}

/**
 * The marker of an assistant message, or null. A paragraph that is only the link (whitespace aside) as the FIRST paragraph is a marker; the
 * same link elsewhere is a reference. Text that starts with a code fence has no marker (the first paragraph is code). Never throws.
 */
export function chapterMarkerOf(text: unknown): ChapterMarker | null {
  if (typeof text !== 'string' || !text.includes('coa:chapter/')) return null;
  const body = text.replace(/^\uFEFF/, '').replace(/^\s+/, '');
  if (/^(```|~~~)/.test(body)) return null;
  const first = body.split(/\r?\n[ \t]*\r?\n/, 1)[0].trim();
  const m = CHAPTER_LINK_RE.exec(first);
  if (!m) return null;
  const title = m[1].trim();
  return title ? { slug: m[2], title } : null;
}

/** A marker and the place of its link in the message text (`end` is exclusive). */
export interface PlacedMarker extends ChapterMarker {
  at: number;
  end: number;
}

function placed(marker: ChapterMarker, text: string, at: number): PlacedMarker {
  return { ...marker, at, end: text.indexOf(')', text.indexOf('](coa:chapter/', at)) + 1 };
}

interface Fence {
  run: string;
  /** Where the run starts on its line (a fence may open after a list marker). */
  column: number;
}

/** The code fence still open after `line`, given the one open before it. */
function fenceAfter(fence: Fence | null, line: string): Fence | null {
  if (!fence) {
    const m = /^( {0,3}(?:(?:[-*+]|\d{1,9}[.)]) {1,4})?)(`{3,}|~{3,})(.*)$/.exec(line);
    return !m || (m[2][0] === '`' && m[3].includes('`')) ? null : { run: m[2], column: m[1].length };
  }
  const m = /^( *)(`{3,}|~{3,})[ \t]*$/.exec(line);
  return m && m[1].length <= fence.column + 3 && m[2].startsWith(fence.run) ? null : fence;
}

/** True when a code fence opened in `before` is not closed in it. */
function fenceLeftOpen(before: string): boolean {
  return before.replace(/^\uFEFF/, '').split(/\r?\n/).reduce(fenceAfter, null) !== null;
}

/**
 * The markers that open a topic in an assistant entry, in text order, one per slug: the first paragraph of the message
 * (`chapterMarkerOf`), and the first paragraph of any later text block (`blockStarts`) when its link starts its line and no code
 * fence is open there. The same link anywhere else is a reference. Never throws.
 */
export function liveMarkersOf(entry: Pick<ThreadEntry, 'text' | 'blockStarts'>): PlacedMarker[] {
  const { text, blockStarts } = entry;
  if (typeof text !== 'string' || !text.includes('coa:chapter/')) return [];
  const out: PlacedMarker[] = [];
  const first = chapterMarkerOf(text);
  if (first) out.push(placed(first, text, text.indexOf('[')));
  for (const start of Array.isArray(blockStarts) ? blockStarts : []) {
    if (!Number.isInteger(start) || start <= 0 || start >= text.length) continue;
    const rest = text.slice(start);
    const marker = chapterMarkerOf(rest);
    if (!marker || out.some((o) => o.slug === marker.slug)) continue;
    const at = start + rest.indexOf('[');
    // A blank line before and no indent: not the continuation of a list item, not indented code.
    if (!/\n[ \t\r]*\n$/.test(text.slice(0, at)) || fenceLeftOpen(text.slice(0, start))) continue;
    out.push(placed(marker, text, at));
  }
  return out;
}

/**
 * For entries saved without `blockStarts`: every paragraph that is only a marker link, unindented and outside code fences. Too
 * loose to open a topic by itself (`chaptersFromEntries` also asks the hq's card).
 */
export function loneMarkersOf(text: string): PlacedMarker[] {
  if (typeof text !== 'string' || !text.includes('coa:chapter/')) return [];
  const lines = text.split('\n').map((l) => l.replace(/\r$/, '').replace(/^\uFEFF/, ''));
  const blank = (l: string | undefined): boolean => l === undefined || !l.trim();
  const out: PlacedMarker[] = [];
  let fence: Fence | null = null;
  let offset = 0;
  text.split('\n').forEach((raw, i) => {
    const m = !fence && blank(lines[i - 1]) && blank(lines[i + 1]) ? CHAPTER_LINK_RE.exec(lines[i].trimEnd()) : null;
    const title = m?.[1].trim();
    if (m && title) out.push(placed({ slug: m[2], title }, text, offset + raw.indexOf('[')));
    fence = fenceAfter(fence, lines[i]);
    offset += raw.length + 1;
  });
  return out;
}

// ---------- thread card (company/threads/<slug>.md) ----------

export const THREAD_SCHEMA = 'thread/1';
export const THREAD_SCHEMA_2 = 'thread/2';
export const THREAD_SCHEMAS = [THREAD_SCHEMA, THREAD_SCHEMA_2] as const;
export type ThreadSchema = (typeof THREAD_SCHEMAS)[number];
/** What the backfill asks the model for: a line of at most this many characters (a card may hold up to `CHAPTER_LINE_MAX`). */
export const BACKFILL_LINE_MAX = 160;
/** A chapter's one-line status (`line` of a thread/2 card): 1 to 200 characters, a single line. */
export const CHAPTER_LINE_MAX = 200;
export const isChapterLine = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= CHAPTER_LINE_MAX && !/[\r\n]/.test(v);
/** A real calendar date written YYYY-MM-DD. */
export function isRealDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
/** A card body holds at most this many words; more is noted as a problem, never cut. */
export const THREAD_MAX_WORDS = 400;

export type ThreadCardProblem =
  | 'unknownSchema'
  | 'badState'
  | 'tooManyWords'
  | 'invalidFrontmatter'
  | 'missingTitle'
  | 'badTheme'
  | 'badDate'
  | 'badLine'
  | 'badResumedFrom'
  | 'badSource'
  | 'tooLarge'
  | 'unreadable';

/** A card of `company/threads/` as read by the app. `problems` is empty for a good card; a card with problems is still shown where it can be. */
export interface ThreadCard {
  slug: string;
  title: string;
  /** The card's schema. */
  schema: ThreadSchema;
  /** 1 to 60 characters; empty when the card has none. */
  theme: string;
  /** Absent in a thread/2 card that does not write it. */
  state?: ChapterState;
  /** thread/2: the one-line status (1 to 200 characters), when valid. */
  line?: string;
  /** thread/2: YYYY-MM-DD of the line, when valid. */
  lineAsOf?: string;
  /** thread/2: the slug of the chapter this one resumes, when valid. */
  resumedFrom?: string;
  /** YYYY-MM-DD, as written ('' when missing or invalid). */
  opened: string;
  updated: string;
  /** Only when the card is closed. */
  closed?: string;
  /** Pending-item codes the chapter waits on (for example `ACME-A12`); absent when the key is absent. */
  pending?: string[];
  source: ChapterSource;
  summary: string;
  whereItStands: string;
  stillOpen: string[];
  branches: string;
  links: string[];
  /** Words in the body (everything after the frontmatter). */
  words: number;
  problems: ThreadCardProblem[];
}

// ---------- backfill store ----------

export type BackfillCap = '30d' | 'all';
/** What a backfill run does: find chapters in the old chat, redo that with the current rules, or write the missing one-line statuses. */
export type BackfillMode = 'find' | 'redo' | 'lines';
export type BackfillRunStatus = 'none' | 'running' | 'paused' | 'done' | 'failed';

/** A chapter found by the backfill in the old log (`chapters.json` in the app's data folder). It points at the log by entry id only. */
export interface BackfillChapter {
  slug: string;
  title: string;
  startEntryId: string;
  /** The one-line status (1 to 200 characters), when known. */
  line?: string;
  /** YYYY-MM-DD of the line. */
  lineAsOf?: string;
  resumedFrom?: string;
  source: 'backfill';
}

/** The progress of the backfill of one org. `error` is a reason code (`chapters.backfill.err.<code>` in en.json), null while there is none. */
export interface BackfillProgress {
  status: BackfillRunStatus;
  /** What the run (or the last run) does (`find` for a store written before modes existed). */
  mode: BackfillMode;
  cap: BackfillCap;
  fromEntryId: string | null;
  cursorEntryId: string | null;
  chunksDone: number;
  chunksTotal: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export const EMPTY_BACKFILL: BackfillProgress = { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null };

// ---------- merged view ----------

/** One chapter of the chat, merged from live markers, the hq's card and the backfill. */
export interface Chapter {
  slug: string;
  /** The card's title, else the first marker's, else the backfill's. */
  title: string;
  /** The entry where the chapter first starts; null for a card whose chapter is not in this log (another computer, a cleared log). */
  startEntryId: string | null;
  /** The entry ids of each marker (each time the chapter starts or continues), in log order; a backfilled chapter's first segment is its start entry. */
  segments: string[];
  /** ISO time of the first entry, and of the last entry of the last segment. For a card with no log, the card's dates. */
  firstTime: string;
  lastTime: string;
  source: ChapterSource;
  /** The backfill's one-line summary, when the chapter came from it and has no card. */
  summary?: string;
  card?: ThreadCard;
}

interface Boundary {
  index: number;
  slug: string;
  title: string;
  fromBackfill: boolean;
  /** Where the marker is in the entry's text (-1 for a backfill chapter, which starts with the entry). */
  at: number;
}

/** The index of the last `session` divider (the start of the current session), or -1 with none. */
export function lastSessionDivider(entries: readonly ThreadEntry[]): number {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].kind === 'session') return i;
  return -1;
}

/** The index of the first entry of the current session: the one after the last `session` divider (0 with no divider). */
export const currentSessionStart = (entries: readonly ThreadEntry[]): number => lastSessionDivider(entries) + 1;

/** True when `entry` is from an earlier session than the current one (before the last divider); the renderer quotes such a message in a resume. False for an unknown entry. */
export function isOldSession(entry: Pick<ThreadEntry, 'id'>, entries: readonly ThreadEntry[]): boolean {
  const at = entries.findIndex((e) => e.id === entry.id);
  return at >= 0 && at < lastSessionDivider(entries);
}

/** The index of the first live chapter marker in the entries (the backfill reads only before it), or -1. Only assistant messages carry one. */
export function firstLiveMarkerIndex(entries: readonly ThreadEntry[]): number {
  return entries.findIndex((e) => e.kind === 'assistant' && liveMarkersOf(e).length > 0);
}

/**
 * The chapters of the chief of staff thread, in the order they start in the log. Live markers (`liveMarkersOf` of the assistant entries) and
 * backfill chapters (only those before the first live marker, and whose start entry is in `entries`) are merged by slug; a slug seen again is one more segment of the
 * same chapter. Cards add the title; a card whose slug has no entry in the log is a chapter too (it comes first, oldest first). Before
 * that, a card with no start takes the first entry saved without `blockStarts`, on the card's `opened` day, that holds its marker alone
 * in a paragraph.
 */
export function chaptersFromEntries(entries: readonly ThreadEntry[], backfill: readonly BackfillChapter[], cards: readonly ThreadCard[]): Chapter[] {
  const indexOf = dict<number>();
  entries.forEach((e, i) => {
    indexOf[e.id] = i;
  });
  const firstLive = firstLiveMarkerIndex(entries);
  const bounds: Boundary[] = [];
  for (const b of backfill) {
    const at = own(indexOf, b.startEntryId);
    if (at === undefined || !isChapterSlug(b.slug)) continue;
    if (firstLive >= 0 && at >= firstLive) continue;
    bounds.push({ index: at, slug: b.slug, title: b.title, fromBackfill: true, at: -1 });
  }
  entries.forEach((e, i) => {
    if (e.kind !== 'assistant') return;
    for (const m of liveMarkersOf(e)) bounds.push({ index: i, slug: m.slug, title: m.title, fromBackfill: false, at: m.at });
  });
  // A backfill chapter and a live marker on one entry: the live marker wins.
  const dedup = bounds.filter((b) => !(b.fromBackfill && bounds.some((o) => !o.fromBackfill && o.index === b.index)));
  // Old entries, for cards that found no start: added after the rule above, so no found topic is dropped or moved.
  const lost = new Map(cards.filter((c) => !dedup.some((b) => b.slug === c.slug)).map((c) => [c.slug, c]));
  entries.forEach((e, i) => {
    if (!lost.size || e.kind !== 'assistant' || e.blockStarts !== undefined) return;
    for (const m of loneMarkersOf(e.text)) {
      const day = localDayOf(e.time);
      if (!day || lost.get(m.slug)?.opened !== day) continue;
      lost.delete(m.slug);
      dedup.push({ index: i, slug: m.slug, title: m.title, fromBackfill: false, at: m.at });
    }
  });
  // Two topics on one entry: in the order of the text.
  dedup.sort((a, b) => a.index - b.index || a.at - b.at);

  const bySlug = dict<Chapter>();
  const backfillBySlug = dict<BackfillChapter>();
  for (const b of backfill) if (isChapterSlug(b.slug) && own(backfillBySlug, b.slug) === undefined) backfillBySlug[b.slug] = b;
  const cardBySlug = dict<ThreadCard>();
  for (const c of cards) cardBySlug[c.slug] = c;
  const order: Chapter[] = [];

  dedup.forEach((b, n) => {
    const end = n + 1 < dedup.length ? dedup[n + 1].index : entries.length;
    const startEntry = entries[b.index];
    const lastEntry = entries[Math.max(b.index, end - 1)];
    let ch = own(bySlug, b.slug);
    if (!ch) {
      ch = {
        slug: b.slug,
        title: b.title,
        startEntryId: startEntry.id,
        segments: [],
        firstTime: startEntry.time,
        lastTime: lastEntry.time,
        source: b.fromBackfill ? 'backfill' : 'chat',
      };
      bySlug[b.slug] = ch;
      order.push(ch);
    }
    ch.segments.push(startEntry.id);
    if (lastEntry.time > ch.lastTime) ch.lastTime = lastEntry.time;
    if (!b.fromBackfill) ch.source = 'chat';
  });

  for (const ch of order) {
    const card = own(cardBySlug, ch.slug);
    if (!card) continue;
    ch.card = card;
    if (card.title) ch.title = card.title;
  }

  const orphans: Chapter[] = [];
  for (const card of cards) {
    if (own(bySlug, card.slug)) continue;
    orphans.push({
      slug: card.slug,
      title: card.title || card.slug,
      startEntryId: null,
      segments: [],
      firstTime: card.opened,
      lastTime: card.updated || card.opened,
      source: card.source,
      card,
    });
  }
  orphans.sort((a, b) => (a.lastTime < b.lastTime ? -1 : a.lastTime > b.lastTime ? 1 : a.slug < b.slug ? -1 : 1));
  return [...orphans, ...order];
}

/** YYYY-MM-DD in local time ('' for an invalid time). */
export function localDayOf(time: string | Date): string {
  const d = typeof time === 'string' ? new Date(time) : time;
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- an entry split at its topic markers ----------

/** The topics that start at each entry, by entry id (every segment of every chapter of `chaptersFromEntries`). */
export function topicsStartedAt(chapters: readonly Pick<Chapter, 'slug' | 'segments'>[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const c of chapters) for (const id of c.segments) out.set(id, (out.get(id) ?? new Set()).add(c.slug));
  return out;
}

type SplitEntry = Pick<ThreadEntry, 'kind' | 'text' | 'blockStarts'>;

/**
 * The marker paragraphs that opened a topic in an entry, in text order: the live ones and, in an entry saved without `blockStarts`,
 * a later one whose topic is in `started` (the topics that start at this entry, which only `chaptersFromEntries` knows).
 * Every other marker link is a reference and stays text.
 */
export function topicMarkersOf(entry: SplitEntry, started?: ReadonlySet<string>): PlacedMarker[] {
  if (entry.kind !== 'assistant') return [];
  const out = liveMarkersOf(entry);
  if (entry.blockStarts === undefined && started?.size) {
    for (const m of loneMarkersOf(entry.text)) if (started.has(m.slug) && !out.some((o) => o.slug === m.slug)) out.push(m);
  }
  return out.sort((a, b) => a.at - b.at);
}

export interface TopicPiece {
  /** The marker that opens a topic right before this text; null for the text before the first one. */
  marker: PlacedMarker | null;
  text: string;
}

/**
 * An entry cut at the markers of `topicMarkersOf`. A marker goes with its indent and the blank lines after it; every other byte of
 * the text is in exactly one piece. The first piece is the text before the first marker (often empty).
 */
export function splitAtTopics(entry: SplitEntry, started?: ReadonlySet<string>): TopicPiece[] {
  const { text } = entry;
  const pieces: TopicPiece[] = [];
  let marker: PlacedMarker | null = null;
  let from = 0;
  for (const next of topicMarkersOf(entry, started)) {
    pieces.push({ marker, text: text.slice(from, next.at).replace(/[ \t\uFEFF]+$/, '') });
    marker = next;
    from = next.end + (/^(?:[ \t]*(?:\r?\n|$))+/.exec(text.slice(next.end))?.[0].length ?? 0);
  }
  pieces.push({ marker, text: text.slice(from) });
  return pieces;
}

/** What of a message can be quoted or copied: its text without the marker paragraphs that opened a topic. */
export function quotableText(entry: SplitEntry, started?: ReadonlySet<string>): string {
  const pieces = splitAtTopics(entry, started);
  if (pieces.length === 1) return entry.text;
  const joined = pieces.map((p) => p.text).join('');
  return pieces[pieces.length - 1].text.trim() ? joined : joined.replace(/\s+$/, '');
}

/**
 * The link reference and footnote definitions of a Markdown text, so that a part of it drawn on its own still resolves them
 * (they draw nothing by themselves). Empty when there are none.
 */
export function linkDefinitions(text: string): string {
  const out: string[] = [];
  let fence: Fence | null = null;
  let mayStart = true;
  for (const line of text.split(/\r?\n/)) {
    const found: boolean =
      !fence && mayStart && /^ {0,3}(?:\[\^[^\]\s]+\]:.*|\[[^\]^][^\]]*\]:[ \t]*(?:<[^<>]*>|\S+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*)$/.test(line);
    if (found) out.push(line);
    mayStart = found || !line.trim();
    fence = fenceAfter(fence, line);
  }
  return out.join('\n');
}

/** `part` with the definitions of its whole message, unless a code fence is still open at its end. */
export function withDefinitions(part: string, definitions: string): string {
  return definitions && !fenceLeftOpen(part) ? `${part}\n\n${definitions}` : part;
}

// ---------- quoting a message ----------

/** The text of a message for Claude Code when it quotes another one: the quote block, then the user's own text. */
export function quotedWireText(text: string, quote: ResumeQuote): string {
  return [...quoteBlock(quote.author, localDayOf(quote.time), quote.text), '--- New message ---', text].join('\n');
}

// ---------- resume message ----------

/** The first line of a resume message (app to chief of staff). The plugin recognises this exact prefix, so it changes only together with the plugin. */
export const RESUME_PREFIX = '[ceo-of-agents] Resume chapter: ';
export interface ResumeQuote {
  author: string;
  /** ISO time of the quoted entry. */
  time: string;
  text: string;
}

/**
 * The text Claude Code gets when the user continues a chapter: the prefix line with the slug, the instruction to read only the card, the quoted
 * old message when the user replies to one (author, local date, at most `QUOTE_MAX` characters), then the user's own text. The thread shows only the user's text.
 */
export function resumeWireText(slug: string, text: string, quote?: ResumeQuote | null): string {
  const lines = [`${RESUME_PREFIX}${slug}`, `Read only company/threads/${slug}.md and its theme line, never the old transcript.`];
  if (quote) lines.push(...quoteBlock(quote.author, localDayOf(quote.time), cutQuote(quote.text).text));
  lines.push('--- New message ---', text);
  return lines.join('\n');
}

// ---------- API shapes (main <-> renderer) ----------

/** What `getChapters` returns; the renderer merges it with its own entries through `chaptersFromEntries`. */
export interface ChaptersInfo {
  cards: ThreadCard[];
  backfillChapters: BackfillChapter[];
  backfill: BackfillProgress;
  /** The user dismissed the backfill offer for this org. */
  dismissed: boolean;
  /** The read-only period summaries file (`periods/1`); empty when missing or unreadable. */
  periods: PeriodSummaries;
  /** `updateOrg`: the hq has no `company/threads/` folder yet (the plugin's migration creates it): no cards, and the backfill is not offered. */
  notReady?: 'updateOrg';
}

/** The numbers shown before a backfill starts: no model call is made to get them, and no money figure (the app cannot know the plan's price). */
export interface ChapterBackfillEstimate {
  cap: BackfillCap;
  /** User and assistant entries in range that are still to read. */
  entries: number;
  /** Characters of the text that would be sent (after the per-entry cut). */
  chars: number;
  inputTokens: number;
  outputTokens: number;
  /** One call per chunk. */
  calls: number;
  /** The model tier or id the calls use (for example `haiku`). */
  model: string;
  /** ISO times of the first and last entry in range; null with no entries. */
  from: string | null;
  to: string | null;
}

export type ChapterBackfillFailure = 'updateOrg' | 'unknownOrg' | 'cantStart';
export type ChapterBackfillEstimateResult = { ok: true; estimate: ChapterBackfillEstimate } | { ok: false; reason: ChapterBackfillFailure };
export type ChapterBackfillResult = { ok: true; status: BackfillProgress } | { ok: false; reason: ChapterBackfillFailure };

/** Why a resume was refused (`resumeChapter`). */
export type ResumeResult = { ok: true } | { ok: false; reason: 'badSlug' | 'empty' | 'unknownOrg' };
