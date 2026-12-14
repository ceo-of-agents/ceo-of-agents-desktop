// The backfill's range and chunks (pure): which entries of the old chat are read, and how they are cut into prompts of about 12k tokens.
import { firstLiveMarkerIndex, type BackfillCap } from '../../shared/chapters';
import type { ThreadEntry } from '../../shared/types';

/** Size of one chunk in tokens, estimated as characters / 4. */
export const CHUNK_TOKENS = 12_000;
/** Each entry's text is cut to this many characters in the chunk. */
export const ENTRY_MAX_CHARS = 4_000;
/** The fixed part of every prompt (instructions and the previous chapter), in tokens. */
export const PROMPT_TOKENS = 700;
/** The answer of one call, in tokens, for the estimate. */
export const OUTPUT_TOKENS = 800;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const CAP_DAYS = 30;

export interface RangeEntry {
  id: string;
  /** Position in the whole log. */
  index: number;
  author: string;
  time: string;
  /** Cut to `ENTRY_MAX_CHARS`. */
  text: string;
}

export interface Chunk {
  entries: RangeEntry[];
  /** The prompt body: every entry as `--- <id> | <author> | <time> ---` and its text, separated by a blank line. */
  text: string;
}

export const tokensOf = (chars: number): number => Math.ceil(chars / 4);

const oneLine = (s: string): string => s.replace(/[\r\n|]+/g, ' ').trim();

/** One entry as it goes in a chunk. */
export function entryBlock(e: RangeEntry): string {
  return `--- ${e.id} | ${oneLine(e.author)} | ${e.time} ---\n${e.text}`;
}

/**
 * The user and assistant entries the backfill reads: only those BEFORE the first live chapter marker of the log, and with `cap` '30d' only
 * those of the last 30 days. `from` is the entry the run starts with (null: the first of the range). Entries without text are left out.
 */
export function backfillRange(entries: readonly ThreadEntry[], cap: BackfillCap, now: Date, cutoffFrom?: Date | null): RangeEntry[] {
  const stop = firstLiveMarkerIndex(entries);
  const end = stop < 0 ? entries.length : stop;
  const cutoff = cap === '30d' ? (cutoffFrom ?? now).getTime() - CAP_DAYS * DAY_MS : null;
  const out: RangeEntry[] = [];
  for (let i = 0; i < end; i++) {
    const e = entries[i];
    if ((e.kind !== 'user' && e.kind !== 'assistant') || typeof e.text !== 'string' || !e.text.trim()) continue;
    if (cutoff !== null) {
      const at = new Date(e.time).getTime();
      if (Number.isNaN(at) || at < cutoff) continue;
    }
    out.push({ id: e.id, index: i, author: e.author, time: e.time, text: e.text.length > ENTRY_MAX_CHARS ? e.text.slice(0, ENTRY_MAX_CHARS) : e.text });
  }
  return out;
}

/** The entries of `range` after the one with id `cursor` (all of them when there is no cursor or it is not in the range). */
export function afterCursor(range: readonly RangeEntry[], entries: readonly ThreadEntry[], cursor: string | null): RangeEntry[] {
  if (!cursor) return [...range];
  const at = entries.findIndex((e) => e.id === cursor);
  return at < 0 ? [...range] : range.filter((r) => r.index > at);
}

/** Cuts entries into chunks of at most `maxTokens` (characters / 4); an entry never splits, and a chunk holds at least one. */
export function chunkEntries(range: readonly RangeEntry[], maxTokens = CHUNK_TOKENS): Chunk[] {
  const budget = maxTokens * 4;
  const chunks: Chunk[] = [];
  let cur: RangeEntry[] = [];
  let parts: string[] = [];
  let size = 0;
  const flush = () => {
    if (cur.length) chunks.push({ entries: cur, text: parts.join('\n\n') });
    cur = [];
    parts = [];
    size = 0;
  };
  for (const e of range) {
    const block = entryBlock(e);
    const add = block.length + (parts.length ? 2 : 0);
    if (cur.length > 0 && size + add > budget) flush();
    cur.push(e);
    parts.push(block);
    size += block.length + (parts.length > 1 ? 2 : 0);
  }
  flush();
  return chunks;
}
