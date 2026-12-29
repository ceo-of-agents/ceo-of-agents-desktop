// What a "Find my streams" answer is worth: the proposals read from it (the plugin's `salvage`, a cut answer included) and the suggestions made of
// them with the format's rules. The answer is untrusted text.
import { own } from '../../shared/own';
import { isStreamSlug } from '../../shared/streams';
import {
  ABOUT_MAX, DONE_WHEN_MAX, KEYWORD_MAX, KEYWORDS_MAX, len, LINE_MAX, oneLine, OPEN_DAYS, OPEN_FACTS, QUESTION_MAX, shorten, slugOf,
  stripCodes, TITLE_MAX, titleProblem,
} from '../hq/stream-format';
import { newStreamFiles } from '../hq/stream-write';

export type Proposal = Record<string, unknown>;

export interface Suggestion {
  id: string;
  slug: string;
  title: string;
  question: string;
  about: string;
  doneWhen?: string;
  line: string;
  keywords: string[];
  /** Fact ids of the snapshot. */
  facts: string[];
  similarTo?: string;
}

const isObject = (v: unknown): v is Proposal => !!v && typeof v === 'object' && !Array.isArray(v);

/** The end (exclusive) of the object that starts at `from`, or -1 when it does not close. */
function objectEnd(raw: string, from: number): number {
  let depth = 0;
  let inString = false;
  for (let i = from; i < raw.length; i++) {
    const c = raw[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (--depth === 0) return i + 1;
    }
  }
  return -1;
}

function parseObject(raw: string, from: number): { value: unknown; end: number } | null {
  const end = objectEnd(raw, from);
  if (end < 0) return null;
  try {
    return { value: JSON.parse(raw.slice(from, end)), end };
  } catch {
    return null;
  }
}

/** The proposals of an answer; null when there is nothing to read. A cut answer keeps its complete proposal objects. */
export function salvage(raw: string): { found: Proposal[] | null; cut: boolean } {
  const start = raw.indexOf('{');
  const whole = start < 0 ? null : parseObject(raw, start); // text around the object is ignored
  if (whole && isObject(whole.value) && own(whole.value, 'proposals') !== undefined) {
    const list = whole.value.proposals;
    return { found: Array.isArray(list) && list.every(isObject) ? list : null, cut: false };
  }
  const m = /"proposals"\s*:\s*\[/.exec(raw);
  const found: Proposal[] = [];
  let at = m ? m.index + m[0].length : raw.length;
  for (;;) {
    at += /^[\s,]*/.exec(raw.slice(at))![0].length;
    if (raw[at] !== '{') break;
    const item = parseObject(raw, at);
    if (!item || !isObject(item.value)) break;
    found.push(item.value);
    at = item.end;
  }
  return { found: found.length > 0 ? found : null, cut: true };
}

const titleKey = (p: Proposal): string => oneLine(String(own(p, 'title') ?? '')).toLowerCase();

/** A cut answer: what it still holds, plus the subjects found before whose title is not in it. */
export function mergeFound(salvaged: readonly Proposal[], before: readonly Proposal[]): Proposal[] {
  const titles = new Set(salvaged.map(titleKey));
  return [...salvaged, ...before.filter((p) => !titles.has(titleKey(p)))];
}

const value = (v: unknown): string => (typeof v === 'string' ? stripCodes(v.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')).replaceAll('|', '/') : '');

function keywords(v: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(v) ? v : []) {
    const word = [...oneLine(value(raw).replace(/[,"/]+/g, ' '))].slice(0, KEYWORD_MAX).join('').trim();
    if (!word || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push(word);
  }
  return out.slice(0, KEYWORDS_MAX);
}

export interface Suggested {
  suggestions: Suggestion[];
  /** A subject that met the opening rule could not be made valid. */
  dropped: boolean;
}

/**
 * The suggestions of the proposals: `dates` is fact id -> date of the snapshot, `existing` the slugs already taken. A proposal that does not meet the
 * opening rule, or whose slug is an existing stream, is left out; one that cannot be written (on `today`, YYYY-MM-DD) is left out and reported.
 * Most facts first.
 */
export function makeSuggestions(found: readonly Proposal[], dates: ReadonlyMap<string, string>, existing: ReadonlySet<string>, today: string): Suggested {
  const batch = new Set<string>();
  const out: Array<Omit<Suggestion, 'id'>> = [];
  let dropped = false;
  let unnamed = 0;
  for (const p of found) {
    const get = (key: string): unknown => own(p as Record<string, unknown>, key);
    const raw = get('facts');
    const facts = [...new Set((Array.isArray(raw) ? raw : []).filter((f): f is string => typeof f === 'string' && dates.has(f)))];
    if (facts.length < OPEN_FACTS || new Set(facts.map((f) => dates.get(f)).filter(Boolean)).size < OPEN_DAYS) continue;
    const title = value(get('title'));
    const question = shorten(value(get('question')), QUESTION_MAX);
    const about = shorten(value(get('about')), ABOUT_MAX);
    const line = shorten(value(get('line')), LINE_MAX);
    const words = keywords(get('keywords'));
    const ok = title && len(title) <= TITLE_MAX && !titleProblem(title) && !title.includes('](') && question && about && line && words.length > 0;
    if (!ok) {
      dropped = true;
      continue;
    }
    let base = slugOf(title);
    if (base && existing.has(base)) continue;
    const doneWhen = shorten(value(get('done_when')), DONE_WHEN_MAX);
    // The same check as the write: a subject it would refuse could be ticked and then fail every time.
    if (!newStreamFiles({ slug: base, title, question, about, line, keywords: words, events: [], ...(doneWhen ? { doneWhen } : {}) }, today)) {
      dropped = true;
      continue;
    }
    if (!isStreamSlug(base)) base = `stream-${++unnamed}`;
    let slug = base;
    for (let n = 2; batch.has(slug) || existing.has(slug); n++) slug = `${base}-${n}`;
    batch.add(slug);
    const similar = get('similar_to');
    out.push({
      slug,
      title,
      question,
      about,
      line,
      keywords: words,
      facts,
      ...(doneWhen ? { doneWhen } : {}),
      ...(typeof similar === 'string' && existing.has(similar) ? { similarTo: similar } : {}),
    });
  }
  out.sort((a, b) => b.facts.length - a.facts.length);
  return { suggestions: out.map((s, i) => ({ id: `s${i + 1}`, ...s })), dropped };
}

/** Fact id -> date of the fact lines of a snapshot. */
export function factDates(parts: readonly string[][]): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of parts.flat()) {
    const [id, date] = line.split(' | ', 2);
    out.set(id, date ?? '');
  }
  return out;
}
