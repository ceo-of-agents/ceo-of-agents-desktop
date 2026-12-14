// Chat chapters: the chief of staff opens a reply with a marker link, `[title](coa:chapter/<slug>)`, when the topic changes. Pure
// rules shared by main and renderer: the marker, the merged chapter list (live markers, thread cards of the hq, chapters found by the
// app's backfill), the live state, the grouping of the index and the text of a "Resume chapter" message. Never throws.
//
// The log of the chief of staff (`cos.jsonl`) is never rewritten: a chapter points into it by entry id only.
import { dict, own } from './own';
import type { PeriodSummaries } from './periods';
import type { ThreadEntry } from './types';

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

/**
 * The state a card shows now: `closed` stays closed; else `waiting` when any `pending` code is on the live pending list, or when the card says
 * `waiting` and has no `pending` key; else `open`.
 */
export function liveState(card: Pick<ThreadCard, 'state' | 'pending'>, liveCodes: Iterable<string>): ChapterState {
  if (card.state === 'closed') return 'closed';
  const live = liveCodes instanceof Set ? (liveCodes as Set<string>) : new Set(liveCodes);
  if (card.pending && card.pending.some((c) => live.has(c))) return 'waiting';
  if (card.state === 'waiting' && card.pending === undefined) return 'waiting';
  return 'open';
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
  /** What the run (or the last run) does. The app always sets it (`find` for a store written before modes existed); optional so older callers still compile. */
  mode?: BackfillMode;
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
  theme?: string;
  /** The live state (see `liveState`); a chapter with no card is `open`, or the backfill's state. */
  state: ChapterState;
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
  return entries.findIndex((e) => e.kind === 'assistant' && chapterMarkerOf(e.text) !== null);
}

/**
 * The chapters of the chief of staff thread, in the order they start in the log. Live markers (assistant entries whose first paragraph is only a chapter link) and
 * backfill chapters (only those before the first live marker, and whose start entry is in `entries`) are merged by slug; a slug seen again is one more segment of the
 * same chapter. Cards add title, theme and the live state; a card whose slug has no entry in the log is a chapter too (it comes first, oldest first).
 */
export function chaptersFromEntries(entries: readonly ThreadEntry[], backfill: readonly BackfillChapter[], cards: readonly ThreadCard[], liveCodes: Iterable<string>): Chapter[] {
  const live = new Set(liveCodes);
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
    bounds.push({ index: at, slug: b.slug, title: b.title, fromBackfill: true });
  }
  entries.forEach((e, i) => {
    if (e.kind !== 'assistant') return;
    const m = chapterMarkerOf(e.text);
    if (m) bounds.push({ index: i, slug: m.slug, title: m.title, fromBackfill: false });
  });
  // Two boundaries on one entry cannot really happen; if they do, the live marker wins.
  bounds.sort((a, b) => a.index - b.index || Number(a.fromBackfill) - Number(b.fromBackfill));
  const dedup = bounds.filter((b, i, all) => !(b.fromBackfill && all.some((o, j) => j !== i && !o.fromBackfill && o.index === b.index)));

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
        state: 'open',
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
    if (card.theme) ch.theme = card.theme;
    ch.state = liveState(card, live);
  }

  const orphans: Chapter[] = [];
  for (const card of cards) {
    if (own(bySlug, card.slug)) continue;
    orphans.push({
      slug: card.slug,
      title: card.title || card.slug,
      ...(card.theme ? { theme: card.theme } : {}),
      state: liveState(card, live),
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

// ---------- grouping for the index ----------

export type ChapterSection =
  | { kind: 'waiting'; chapters: Chapter[] }
  | { kind: 'open'; chapters: Chapter[] }
  /** Closed in the last 7 local days, one section per local day (`day` is YYYY-MM-DD), newest day first. */
  | { kind: 'day'; day: string; chapters: Chapter[] }
  /** Older closed chapters, one section per theme (alphabetical); `theme` null is the "No theme" bucket, last. */
  | { kind: 'theme'; theme: string | null; chapters: Chapter[] };

/** YYYY-MM-DD in local time ('' for an invalid time). */
export function localDayOf(time: string | Date): string {
  const d = typeof time === 'string' ? new Date(time) : time;
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const newest = (a: Chapter, b: Chapter): number => (a.lastTime < b.lastTime ? 1 : a.lastTime > b.lastTime ? -1 : a.slug < b.slug ? -1 : 1);

/** The local day a closed chapter belongs to: the card's `closed` date when it has a valid one, else the day of its last activity. */
function closedDay(c: Chapter): string {
  const d = c.card?.closed;
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : localDayOf(c.lastTime);
}

/** The sections of the chapter index: waiting, open, then closed ones by local day for the last 7 days (today and the 6 before), then older closed ones by theme. Empty sections are left out. */
export function groupChaptersForIndex(chapters: readonly Chapter[], now: Date): ChapterSection[] {
  const out: ChapterSection[] = [];
  const waiting = chapters.filter((c) => c.state === 'waiting').sort(newest);
  const open = chapters.filter((c) => c.state === 'open').sort(newest);
  if (waiting.length) out.push({ kind: 'waiting', chapters: waiting });
  if (open.length) out.push({ kind: 'open', chapters: open });
  const edge = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const firstDay = localDayOf(edge);
  const days = dict<Chapter[]>();
  const themes = dict<Chapter[]>();
  const noTheme: Chapter[] = [];
  for (const c of chapters) {
    if (c.state !== 'closed') continue;
    const day = closedDay(c);
    if (day && day >= firstDay) {
      (days[day] ??= []).push(c);
    } else if (c.theme) {
      (themes[c.theme] ??= []).push(c);
    } else {
      noTheme.push(c);
    }
  }
  for (const day of Object.keys(days).sort().reverse()) out.push({ kind: 'day', day, chapters: days[day].sort(newest) });
  for (const theme of Object.keys(themes).sort((a, b) => a.localeCompare(b))) out.push({ kind: 'theme', theme, chapters: themes[theme].sort(newest) });
  if (noTheme.length) out.push({ kind: 'theme', theme: null, chapters: noTheme.sort(newest) });
  return out;
}

// ---------- resume message ----------

/** The first line of a resume message (app to chief of staff). The plugin recognises this exact prefix, so it changes only together with the plugin. */
export const RESUME_PREFIX = '[ceo-of-agents] Resume chapter: ';
/** A quoted message is cut to this many characters. */
export const RESUME_QUOTE_MAX = 600;

export interface ResumeQuote {
  author: string;
  /** ISO time of the quoted entry. */
  time: string;
  text: string;
}

const cutText = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The text Claude Code gets when the user continues a chapter: the prefix line with the slug, the instruction to read only the card, the quoted
 * old message when the user replies to one (author, local date, at most 600 characters), then the user's own text. The thread shows only the user's text.
 */
export function resumeWireText(slug: string, text: string, quote?: ResumeQuote | null): string {
  const lines = [`${RESUME_PREFIX}${slug}`, `Read only company/threads/${slug}.md and its theme line, never the old transcript.`];
  if (quote) lines.push(`--- Quoted message (${quote.author}, ${localDayOf(quote.time)}) ---`, cutText(quote.text, RESUME_QUOTE_MAX));
  lines.push('--- New message ---', text);
  return lines.join('\n');
}

// ---------- API shapes (main <-> renderer) ----------

/** What `getChapters` returns; the renderer merges it with its own entries and the live pending list through `chaptersFromEntries`. */
export interface ChaptersInfo {
  cards: ThreadCard[];
  backfillChapters: BackfillChapter[];
  backfill: BackfillProgress;
  /** The user dismissed the backfill offer for this org. */
  dismissed: boolean;
  /** The read-only period summaries file (`periods/1`); empty when missing or unreadable (optional only for the screenshot mock). */
  periods?: PeriodSummaries;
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
