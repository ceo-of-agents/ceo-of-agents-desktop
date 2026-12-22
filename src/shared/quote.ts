// A quoted message or passage: its length limit, the block Claude Code gets, and what the log keeps. Pure; used by main and renderer.
import type { MessageQuote, ThreadEntry } from './types';

/** A quote is cut to this many characters, at a word end. */
export const QUOTE_MAX = 2000;

/** `text` without surrounding blank space, cut to `max` characters at a word end (inside a word only when there is no space at all). `cut` says it was cut. */
export function cutQuote(text: string, max = QUOTE_MAX): { text: string; cut: boolean } {
  const whole = text.trim();
  if (whole.length <= max) return { text: whole, cut: false };
  let end = max;
  if (!/\s/.test(whole[max])) {
    while (end > 0 && !/\s/.test(whole[end - 1])) end--;
    if (end === 0) end = max;
  }
  // Never half of a character made of two code units.
  if (/[\uD800-\uDBFF]/.test(whole[end - 1])) end--;
  return { text: whole.slice(0, end).trimEnd(), cut: true };
}

/** A quoted line that looks like a block marker ("--- New message ---") is indented as a Markdown quote, so it cannot end the block. */
const MARKER_LINE = /^\s*---\s.*\s---\s*$/;

/** The quoted message as Claude Code gets it: a header with author and local date, then the text. The "New message" marker comes after it. */
export function quoteBlock(author: string, day: string, text: string): string[] {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/).map((l) => (MARKER_LINE.test(l) ? `> ${l}` : l));
  return [`--- Quoted message (${author.replace(/\s+/g, ' ')}, ${day}) ---`, ...lines];
}

/**
 * The quote a send request asks for, or null when it holds none. The renderer is not trusted: author and time come from the
 * log entry when it is there, and the text is cut here again.
 */
export function readQuote(entries: readonly ThreadEntry[], input: unknown): MessageQuote | null {
  if (!input || typeof input !== 'object') return null;
  const q = input as Partial<Record<keyof MessageQuote, unknown>>;
  if (typeof q.entryId !== 'string' || typeof q.text !== 'string') return null;
  const { text, cut } = cutQuote(q.text);
  if (!text) return null;
  const source = entries.find((e) => e.id === q.entryId && (e.kind === 'user' || e.kind === 'assistant'));
  return {
    entryId: q.entryId,
    author: source?.author ?? (typeof q.author === 'string' ? q.author : ''),
    time: source?.time ?? (typeof q.time === 'string' ? q.time : ''),
    text,
    ...(cut || q.cut === true ? { cut: true } : {}),
  };
}
