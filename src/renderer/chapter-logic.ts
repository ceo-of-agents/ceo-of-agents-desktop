// Chat chapters in the renderer: pure helpers (no React) for the marker row, folding, the index strip, the backfill notice and the
// separator tooltip. The rules of what a chapter is live in `shared/chapters.ts`; this file only shapes them for the screen.
import { firstLiveMarkerIndex, lastSessionDivider, localDayOf, type Chapter, type ChaptersInfo } from '../shared/chapters';
import type { ThreadEntry } from '../shared/types';
import type { GroupedRow } from './thread-logic';

// ---------- marker ----------

/** The message text without its marker paragraph (the first paragraph, when it is only the chapter link): the marker shows as a row above the message instead. */
export function withoutMarker(text: string): string {
  const body = text.replace(/^\uFEFF/, '').replace(/^\s+/, '');
  const end = body.search(/\r?\n[ \t]*\r?\n/);
  return end < 0 ? '' : body.slice(end).replace(/^\s+/, '');
}

// ---------- which chapter an entry belongs to ----------

/** The chapter each entry belongs to, by entry id: from a chapter's segment start to the next segment start of any chapter. Entries before the first start belong to none. */
export function entryOwners(entries: readonly ThreadEntry[], chapters: readonly Chapter[]): Map<string, string> {
  const starts = new Map<string, string>();
  for (const c of chapters) for (const id of c.segments) starts.set(id, c.slug);
  const owners = new Map<string, string>();
  let current: string | null = null;
  for (const e of entries) {
    const s = starts.get(e.id);
    if (s) current = s;
    if (current) owners.set(e.id, current);
  }
  return owners;
}

/** The chapter that starts at each entry (every segment of every chapter), by entry id. */
export function segmentStarts(chapters: readonly Chapter[]): Map<string, Chapter> {
  const m = new Map<string, Chapter>();
  for (const c of chapters) for (const id of c.segments) m.set(id, c);
  return m;
}

/** The slug of the chapter the latest entry belongs to (the current one), or null. */
export function currentChapterSlug(entries: readonly ThreadEntry[], owners: ReadonlyMap<string, string>): string | null {
  const last = entries[entries.length - 1];
  return (last && owners.get(last.id)) ?? null;
}

// ---------- folding ----------

/** The chapters that fold into one line: closed, with a place in this log, not the current one, and not expanded by the reader. */
export function foldedSlugs(chapters: readonly Chapter[], current: string | null, expanded: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const c of chapters) if (c.state === 'closed' && c.segments.length > 0 && c.slug !== current && !expanded.has(c.slug)) out.add(c.slug);
  return out;
}

/** A run of rows of one folded chapter, shown as one line. */
export type FoldRow = { type: 'fold'; slug: string; n: number };
export type ListRow = GroupedRow | FoldRow;

const rowEntryId = (r: GroupedRow): string | null => (r.type === 'entry' ? r.entry.id : r.type === 'tools' ? r.id : null);

/**
 * Replaces each run of rows of a folded chapter by one fold row. A session divider always stays, and ends the run. A day separator
 * inside a run goes with it. The rows are the same objects as before, so a list with nothing folded is returned as it is.
 */
export function foldRows(rows: GroupedRow[], owners: ReadonlyMap<string, string>, folded: ReadonlySet<string>): ListRow[] {
  if (folded.size === 0) return rows;
  const out: ListRow[] = [];
  const count = new Map<string, number>();
  let open: string | null = null;
  const ownerAt = (i: number): string | undefined => {
    for (let j = i; j < rows.length; j++) {
      const id = rowEntryId(rows[j]);
      if (id !== null) return owners.get(id);
    }
    return undefined;
  };
  rows.forEach((r, i) => {
    if (r.type === 'day') {
      const next = ownerAt(i + 1);
      if (open && next === open) return;
      open = null;
      out.push(r);
      return;
    }
    if (r.type === 'entry' && r.entry.kind === 'session') {
      open = null;
      out.push(r);
      return;
    }
    const id = rowEntryId(r);
    const owner = id ? owners.get(id) : undefined;
    if (owner && folded.has(owner)) {
      if (open !== owner) {
        const n = (count.get(owner) ?? 0) + 1;
        count.set(owner, n);
        out.push({ type: 'fold', slug: owner, n });
        open = owner;
      }
      return;
    }
    open = null;
    out.push(r);
  });
  return out;
}

// ---------- index strip ----------

/** Where each tick sits along the strip, in percent: proportional to the chapter's place in the log, pushed apart by at least `minGap`, and spread evenly when they cannot fit. `at` is a position in 0..1 or null (a chapter with no place in this log: it goes first). */
export function tickPositions(at: ReadonlyArray<number | null>, minGap = 2.4): number[] {
  const n = at.length;
  if (n === 0) return [];
  const lo = 1.5;
  const hi = 98.5;
  if ((n - 1) * minGap > hi - lo) return at.map((_, i) => (n === 1 ? 50 : lo + ((hi - lo) * i) / (n - 1)));
  const out = at.map((v, i) => (v === null ? lo + i * minGap : Math.min(hi, Math.max(lo, v * 100))));
  for (let i = 1; i < n; i++) if (out[i] < out[i - 1] + minGap) out[i] = out[i - 1] + minGap;
  for (let i = n - 2; i >= 0; i--) if (out[i] > out[i + 1] - minGap) out[i] = out[i + 1] - minGap;
  return out;
}

/** The place of each chapter's start in the log, 0..1 (null for a chapter that is not in this log). Chapters are in log order. */
export function tickPlaces(entries: readonly ThreadEntry[], chapters: readonly Chapter[]): Array<number | null> {
  const index = new Map(entries.map((e, i) => [e.id, i]));
  return chapters.map((c) => {
    const i = c.startEntryId === null ? undefined : index.get(c.startEntryId);
    return i === undefined ? null : entries.length <= 1 ? 0.5 : i / (entries.length - 1);
  });
}

/** The day heading of a closed section: today, yesterday or a short date. */
export function dayHeading(day: string, now: Date): { kind: 'today' | 'yesterday' | 'date'; text: string } {
  if (day === localDayOf(now)) return { kind: 'today', text: '' };
  if (day === localDayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return { kind: 'yesterday', text: '' };
  return { kind: 'date', text: shortDate(`${day}T12:00:00`) };
}

/** "14 Dec" in the user's locale; empty for an invalid date. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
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

// ---------- separator tooltip ----------

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the one-line tooltip of a session separator goes: above the label when there is room inside `bounds` (the chat column), else below it, and
 * never outside the column sideways (`margin` from its edges).
 */
export function placeTip(anchor: Box, bounds: Box, size: { width: number; height: number }, gap = 6, margin = 8): { left: number; top: number; below: boolean } {
  const below = anchor.top - gap - size.height < bounds.top + margin;
  const top = below ? anchor.bottom + gap : anchor.top - gap - size.height;
  const centre = (anchor.left + anchor.right) / 2;
  const max = bounds.right - margin - size.width;
  const left = Math.max(bounds.left + margin, Math.min(centre - size.width / 2, max));
  return { left: Math.round(left), top: Math.round(top), below };
}
