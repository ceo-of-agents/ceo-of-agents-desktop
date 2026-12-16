import type { AnsweredMessage } from './thread-logic';

/** One answer section: the number and label of its marker line, and the text that follows (the rest of the marker line included). */
export interface QuoteSection {
  n: number;
  label: string;
  text: string;
}

/** A reply cut at its marker lines: the text before the first marker, then one section per marker. */
export interface QuoteSplit {
  lead: string;
  sections: QuoteSection[];
}

/** A section placed for display: the message it quotes, or null when the marker names none (then `label` is shown, not clickable). */
export interface PlacedSection {
  quote: AnsweredMessage | null;
  label: string;
  text: string;
}

export interface PlacedQuotes {
  /** The messages no marker claimed, for the stack at the top of the reply. */
  top: AnsweredMessage[];
  sections: PlacedSection[];
  lead: string;
}

/**
 * `[label](coa:quote/<n>)` at the start of a line (up to 3 spaces), then optional text. The model sometimes decorates the line, so these
 * are accepted before the link: a list bullet (`- `, `* `, `+ `, `1. `, `1) `) or a heading prefix (`# ` to `###### `), and a bold or
 * italic opener (`**`, `__`, `*`, `_`) whose matching closer right after the link is dropped.
 */
const MARKER_RE = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]+)?(\*\*|__|\*|_)?\[([^[\]\n]{1,160})\]\(coa:quote\/([1-9]\d?)\)(.*)$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * Cuts a reply at its quote markers: a line that starts with `[a few words](coa:quote/<n>)`, n from 1 to 99, outside fenced code blocks
 * (a bullet, heading prefix or bold/italic wrapper around the link is allowed, see `MARKER_RE`).
 * Each marker starts a section; text after the marker (and its closing wrapper) on the same line is the section's first line. A link of
 * that form anywhere else (mid-line, in code) is not a marker. Text without markers gives no sections.
 */
export function splitQuoteMarkers(text: string): QuoteSplit {
  const lead: string[] = [];
  const sections: { n: number; label: string; lines: string[] }[] = [];
  let fence: { char: string; len: number } | null = null;
  for (const line of text.split('\n')) {
    const f = FENCE_RE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === '') fence = null;
    } else if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = { char: f[1][0], len: f[1].length };
    } else {
      const m = MARKER_RE.exec(line);
      if (m) {
        const rest = m[1] && m[4].startsWith(m[1]) ? m[4].slice(m[1].length) : m[4];
        sections.push({ n: Number(m[3]), label: m[2], lines: [rest.trim()] });
        continue;
      }
    }
    (sections.length ? sections[sections.length - 1].lines : lead).push(line);
  }
  if (sections.length === 0) return { lead: text, sections: [] };
  return {
    lead: lead.join('\n').trim(),
    sections: sections.map((s) => ({ n: s.n, label: s.label, text: s.lines.join('\n').trim() })),
  };
}

/**
 * Matches the markers to the quotes the reply answers (`quotes` is in send order; each carries its own n, which may skip numbers
 * taken by handoffs). A marker whose n is a quote's n and not used before resolves it: that quote moves from the top stack to its section. Any other marker (no such quote, a handoff's n, a repeated n,
 * no quotes at all) keeps its label and no quote; the top stack stays as it is.
 */
export function placeQuotes(split: QuoteSplit, quotes: AnsweredMessage[] | undefined): PlacedQuotes {
  const list = quotes ?? [];
  const used = new Set<number>();
  const sections = split.sections.map((s): PlacedSection => {
    const quote = list.find((q) => q.n === s.n);
    if (!quote || used.has(s.n)) return { quote: null, label: s.label, text: s.text };
    used.add(s.n);
    return { quote, label: s.label, text: s.text };
  });
  return { top: list.filter((q) => !used.has(q.n)), sections, lead: split.lead };
}

/**
 * The text the Copy button puts on the clipboard: each marker line becomes a Markdown quote line (the message's first line, or the
 * label when no quote matches), a blank line, then the section's text. Text without markers comes back unchanged.
 */
export function copyTextWithQuotes(text: string, quotes: AnsweredMessage[] | undefined): string {
  const split = splitQuoteMarkers(text);
  if (split.sections.length === 0) return text;
  const placed = placeQuotes(split, quotes);
  const parts: string[] = [];
  if (placed.lead) parts.push(placed.lead);
  for (const s of placed.sections) {
    const quoted = `> ${(s.quote?.line ?? s.label).replace(/\s*\n\s*/g, ' ')}`;
    parts.push(s.text ? `${quoted}\n\n${s.text}` : quoted);
  }
  return parts.join('\n\n');
}
