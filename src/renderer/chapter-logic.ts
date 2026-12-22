// Chat chapters in the renderer: pure helpers (no React) for the marker row, the backfill notice and the
// separator tooltip. The rules of what a chapter is live in `shared/chapters.ts`; this file only shapes them for the screen.
import { firstLiveMarkerIndex, lastSessionDivider, linkDefinitions, splitAtTopics, topicMarkersOf, localDayOf, type BackfillMode, type Chapter, type ChaptersInfo } from '../shared/chapters';
import type { ThreadEntry } from '../shared/types';
import { formatDayMonth } from '../shared/format';

// ---------- which chapter an entry belongs to ----------

/** Of the topics that start at one entry, the one whose marker comes last in its text: what follows belongs to it. */
function lastInText(e: ThreadEntry, slugs: readonly string[]): string {
  return topicMarkersOf(e, new Set(slugs)).filter((m) => slugs.includes(m.slug)).pop()?.slug ?? slugs[0];
}

/** The chapter each entry belongs to, by entry id: from a chapter's segment start to the next segment start of any chapter. Entries before the first start belong to none. */
export function entryOwners(entries: readonly ThreadEntry[], chapters: readonly Chapter[]): Map<string, string> {
  const starts = new Map<string, string[]>();
  for (const c of chapters) for (const id of c.segments) starts.set(id, [...(starts.get(id) ?? []), c.slug]);
  const owners = new Map<string, string>();
  let current: string | null = null;
  for (const e of entries) {
    const s = starts.get(e.id);
    if (s) current = s.length > 1 ? lastInText(e, s) : s[0];
    if (current) owners.set(e.id, current);
  }
  return owners;
}

/** The chapters that start at each entry (every segment of every chapter), by entry id. */
export function segmentStarts(chapters: readonly Chapter[]): Map<string, Chapter[]> {
  const m = new Map<string, Chapter[]>();
  for (const c of chapters) for (const id of c.segments) if (!m.get(id)?.includes(c)) m.set(id, [...(m.get(id) ?? []), c]);
  return m;
}

// ---------- the dividers of one message ----------

export interface TopicLayout {
  /** Dividers above the message: a topic with no marker in the text, and those whose marker comes before any text. */
  above: Chapter[];
  /** The message in order, each part with the divider drawn right before it. */
  parts: Array<{ topic: Chapter | null; text: string }>;
  /** The link definitions of the whole text, when it is drawn in several parts. */
  definitions: string;
  /** The slugs of the topics that start here. */
  started: Set<string>;
}

/** Where the dividers of an entry go: `starts` are the chapters that start at it. */
export function topicLayout(entry: ThreadEntry, starts: readonly Chapter[]): TopicLayout {
  const started = new Set(starts.map((c) => c.slug));
  const bySlug = new Map(starts.map((c) => [c.slug, c]));
  const [first, ...rest] = splitAtTopics(entry, started);
  const marked = new Set(rest.map((p) => p.marker!.slug));
  const above = starts.filter((c) => !marked.has(c.slug));
  const parts: TopicLayout['parts'] = first.text.trim() ? [{ topic: null, text: rest.length ? first.text.trimEnd() : first.text }] : [];
  for (const piece of rest) {
    const topic = bySlug.get(piece.marker!.slug) ?? null;
    const text = piece.text.trim() ? piece.text.trimEnd() : '';
    if (parts.length) parts.push({ topic, text });
    else {
      if (topic) above.push(topic);
      if (text) parts.push({ topic: null, text });
    }
  }
  return { above, parts, definitions: parts.length > 1 ? linkDefinitions(entry.text) : '', started };
}

/** The slug of the chapter the latest entry belongs to (the current one), or null. */
export function currentChapterSlug(entries: readonly ThreadEntry[], owners: ReadonlyMap<string, string>): string | null {
  const last = entries[entries.length - 1];
  return (last && owners.get(last.id)) ?? null;
}

/** The day heading of a section: today, yesterday or a short date. */
export function dayHeading(day: string, now: Date): { kind: 'today' | 'yesterday' | 'date'; text: string } {
  if (day === localDayOf(now)) return { kind: 'today', text: '' };
  if (day === localDayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return { kind: 'yesterday', text: '' };
  return { kind: 'date', text: shortDate(`${day}T12:00:00`) };
}

/** "14 Dec" in the user's locale; empty for an invalid date. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : formatDayMonth(d, 'short', false);
}

// ---------- backfill notice ----------

/** True when the log has messages before its first chapter marker (the backfill would have something to read). */
export function hasEarlierChat(entries: readonly ThreadEntry[]): boolean {
  const first = firstLiveMarkerIndex(entries);
  const end = first < 0 ? entries.length : first;
  for (let i = 0; i < end; i++) if (entries[i].kind === 'user' || entries[i].kind === 'assistant') return true;
  return false;
}

export type BackfillNotice = 'offer' | 'updateOrg' | 'running' | 'paused' | 'failed' | 'done';

/**
 * What the backfill notice shows. Nothing runs without a click: `offer` only asks. `done` shows once, while the app is open and the run ended in front of the user
 * (`finishedNow`). A dismissed offer, an org that is not ready for the offer with nothing to read, and a log with nothing before its first marker show nothing.
 */
export function backfillNotice(info: ChaptersInfo | null, entries: readonly ThreadEntry[], finishedNow: boolean): BackfillNotice | null {
  if (!info) return null;
  const status = info.backfill.status;
  if (status === 'running') return 'running';
  if (status === 'done') return finishedNow ? 'done' : null;
  if (info.dismissed) return null;
  if (status === 'paused' || status === 'failed') return info.notReady ? null : status;
  if (!hasEarlierChat(entries)) return null;
  return info.notReady === 'updateOrg' ? 'updateOrg' : 'offer';
}

/** The two extra passes the timeline offers for a chat that was already backfilled. */
export type BackfillPass = Exclude<BackfillMode, 'find'>;

/**
 * Which passes to offer: `redo` for a chat with backfilled chapters or a finished first run, unless the last finished run was already a redo (the store keeps
 * only the last run); `lines` when a backfilled chapter has no line (only those can be written). Nothing while a run is going, paused or failed (the notice
 * continues that one), and nothing while the org is not ready.
 */
export function backfillPasses(info: ChaptersInfo | null): BackfillPass[] {
  if (!info || info.notReady) return [];
  const { status, mode } = info.backfill;
  if (status !== 'none' && status !== 'done') return [];
  const out: BackfillPass[] = [];
  const found = info.backfillChapters.length > 0 || status === 'done';
  if (found && !(status === 'done' && mode === 'redo')) out.push('redo');
  if (info.backfillChapters.some((c) => !c.line)) out.push('lines');
  return out;
}

// ---------- old messages ----------

/** The ids of the entries from before the current session (before the last session divider). */
export function oldEntryIds(entries: readonly ThreadEntry[]): Set<string> {
  const end = lastSessionDivider(entries);
  const out = new Set<string>();
  for (let i = 0; i < end; i++) out.add(entries[i].id);
  return out;
}

/** The one line a quote chip shows: the first non-empty line of the text, cut. */
export function quoteLine(text: string, max = 140): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
