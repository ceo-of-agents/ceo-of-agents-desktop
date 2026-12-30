// The file formats of streams (plugin schema `stream/1`): limits, the shape of a page, a diary and the index, and the text rules of a value.
// Also the diary's fingerprint and the optional `state.md` (`stream-state/1`), which the app only reads.
// Pure: no file access. The app's writes are checked with the same rules the plugin checks them with, so what it writes passes there.
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { isChapterSlug } from '../../shared/chapters';
import { own } from '../../shared/own';
import { isStreamSlug, STREAM_EVENT_KINDS, STREAM_SLUG_RE, type StreamDigest, type StreamEventKind } from '../../shared/streams';
import { stripMarkdown } from '../../shared/strip-markdown';

export const PAGE_SCHEMA = 'stream/1';
export const TITLE_WORDS = 4;
export const TITLE_MAX = 60;
export const QUESTION_MAX = 120;
export const LINE_MAX = 160;
export const ABOUT_MAX = 160;
export const DONE_WHEN_MAX = 160;
export const KEYWORDS_MAX = 8;
export const KEYWORD_MAX = 40;
export const EVENT_TEXT_MAX = 200;
export const EVENT_LINE_MAX = 300;
export const SLUG_AIM = 30;
export const OPEN_FACTS = 5;
export const OPEN_DAYS = 2;
export const STATE_SCHEMA = 'stream-state/1';
export const STATE_FILE_MAX = 4096;
export const STATE_LINE_MAX = 300;
export const STATE_SUMMARY = 5;
export const STATE_STANDS = 3;
export const STATE_MARKED = 10;

export const EVENT_RE = new RegExp(`^- (\\d{4}-\\d{2}-\\d{2}) (${STREAM_EVENT_KINDS.join('|')}): (.+?)(?: \\(see ([^\\s()]+)\\))?$`);
export const OPEN_LINE_RE = /^- \[(.+?)\]\(([A-Za-z0-9_-]+)\/stream\.md\): ([^|]+) \| ([^|]+) \| ([^|]+)$/;
export const CLOSED_LINE_RE = /^- \[(.+?)\]\(([A-Za-z0-9_-]+)\/stream\.md\)$/;
const INDEX_REFUSED_RE = /^- (\d{4}-\d{2}-\d{2}) open: (\S.*)$/;
const REFUSED_RE = /^- (\d{4}-\d{2}-\d{2}) (?:merge with (\S+)|split|reopen): \S.*$/;
const LAST_RE = /^Last proposals: (none|\d{4}-\d{2}-\d{2})$/;
/** A pending code such as ACME-A12, ACME-D3 or ACME-T7. */
export const CODE_RE = /\b[A-Z][A-Z0-9]{1,9}-[ADT]\d+\b/;
const CODES_RE = new RegExp(CODE_RE.source, 'g');
const PENDING_COUNT_RE = /\b\d+\s+(?:pending|waiting|open\s+(?:items?|points?|threads?|topics?))\b/i;

/** Length in characters (not in UTF-16 units). */
export const len = (s: string): number => [...s].length;

/** A real calendar day written YYYY-MM-DD, else null. */
export function realDay(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === v ? v : null;
}

/** Text with any line ending as `\n` and no byte order mark, for reading only (writes keep the file's own bytes). */
export const normalized = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export interface Card {
  front: Record<string, unknown> | null;
  body: string;
}

/** The frontmatter and the body of a page; `front` null when there is no readable frontmatter. */
export function splitCard(raw: string): Card {
  const text = normalized(raw);
  const end = text.startsWith('---\n') ? text.indexOf('\n---', 3) : -1;
  if (end < 0) return { front: null, body: text };
  const body = text.slice(end + 4).replace(/^\n+/, '');
  try {
    const v: unknown = parseYaml(text.slice(4, end), { logLevel: 'error' });
    return v && typeof v === 'object' && !Array.isArray(v) ? { front: v as Record<string, unknown>, body } : { front: null, body: text };
  } catch {
    return { front: null, body: text };
  }
}

export const field = (front: Record<string, unknown> | null, key: string): unknown => (front ? own(front, key) : undefined);

/** The keywords as strings, or null when they are not a list of plain values. */
export function keywordsOf(front: Record<string, unknown> | null): string[] | null {
  const words = field(front, 'keywords');
  if (!Array.isArray(words) || words.some((w) => w === null || typeof w === 'object')) return null;
  return words.map(String);
}

export function titleProblem(title: string): string | null {
  if (title.split(/\s+/).filter(Boolean).length > TITLE_WORDS) return `title must be 1 to ${TITLE_WORDS} words`;
  if (/[?？؟]$/.test(title.trimEnd())) return 'title must not be a question';
  return null;
}

/** Problems of one `stream.md`. */
export function pageProblems(text: string): string[] {
  const { front, body } = splitCard(text);
  if (!front) return ['no readable frontmatter'];
  if (field(front, 'schema') !== PAGE_SCHEMA) return ['wrong schema'];
  const out: string[] = [];
  const title = field(front, 'title');
  if (typeof title !== 'string' || len(title) < 1 || len(title) > TITLE_MAX || title.includes('\n')) out.push('bad title');
  else if (titleProblem(title)) out.push(titleProblem(title)!);
  const status = field(front, 'status');
  if (status !== 'open' && status !== 'closed') out.push('bad status');
  const line = field(front, 'line');
  if (typeof line !== 'string' || !line.trim()) out.push('line is missing or empty');
  else {
    if (len(line) > LINE_MAX) out.push('line is too long');
    if (/[\r\n]/.test(line)) out.push('line must be on a single line');
    if (CODE_RE.test(line)) out.push('line holds a code');
    if (PENDING_COUNT_RE.test(line)) out.push('line holds a pending count');
  }
  const words = keywordsOf(front);
  if (!words || words.length < 1 || words.length > KEYWORDS_MAX) out.push('bad keywords list');
  else if (words.some((w) => !w || len(w) > KEYWORD_MAX || w.includes(',') || w.includes('\n'))) out.push('bad keyword');
  for (const [key, limit, required] of [['question', QUESTION_MAX, true], ['about', ABOUT_MAX, true], ['done_when', DONE_WHEN_MAX, false]] as const) {
    const v = field(front, key);
    if (!required && v === undefined) continue;
    if (typeof v !== 'string' || !v.trim() || len(v) > limit || /[\r\n]/.test(v)) out.push(`bad ${key}`);
  }
  for (const [key, values] of [['title', [title]], ['question', [field(front, 'question')]], ['about', [field(front, 'about')]], ['keywords', words ?? []]] as const) {
    if (values.some((v) => typeof v === 'string' && v.includes('|'))) out.push(`${key} may not contain '|'`);
  }
  const dates = { line_as_of: realDay(field(front, 'line_as_of')), opened: realDay(field(front, 'opened')), updated: realDay(field(front, 'updated')) };
  for (const [key, v] of Object.entries(dates)) if (!v) out.push(`${key} must be a date`);
  if (dates.updated) for (const key of ['opened', 'line_as_of'] as const) if (dates[key] && dates.updated < dates[key]) out.push(`updated is before ${key}`);
  const closed = realDay(field(front, 'closed'));
  if (status === 'closed' && !closed) out.push('a closed stream needs closed');
  else if (status !== 'closed' && field(front, 'closed') !== undefined) out.push('closed is only for a closed stream');
  else if (closed) {
    if (dates.opened && closed < dates.opened) out.push('closed is before opened');
    if (dates.updated && closed > dates.updated) out.push('closed is after updated');
  }
  for (const key of ['merged_into', 'split_from']) {
    const v = field(front, key);
    if (v !== undefined && !(typeof v === 'string' && STREAM_SLUG_RE.test(v))) out.push(`${key} must be a stream slug`);
  }
  if (field(front, 'merged_into') !== undefined && status !== 'closed') out.push('merged_into is only for a closed stream');
  out.push(...refusedProblems(body));
  const heading = /^# (.+?)\s*$/m.exec(body);
  if (!heading) out.push('no H1 with the title');
  else if (typeof title === 'string' && heading[1] !== title) out.push('the H1 differs from the title');
  return out;
}

function refusedProblems(body: string): string[] {
  const out: string[] = [];
  const headings: string[] = [];
  let inside = false;
  for (const line of body.split('\n')) {
    if (line.startsWith('## ')) {
      headings.push(line.slice(3).trim());
      inside = headings[headings.length - 1] === 'Refused';
    } else if (inside && line.trim()) {
      const m = REFUSED_RE.exec(line.trimEnd());
      if (!m || !realDay(m[1]) || (m[2] && !STREAM_SLUG_RE.test(m[2]))) out.push(`bad Refused line ${line}`);
    }
  }
  if (headings.includes('Refused') && headings.includes('Links') && headings.indexOf('Refused') < headings.indexOf('Links')) out.push('the Refused section comes after Links');
  const tags = headings.indexOf('To tag');
  if (tags >= 0 && tags < headings.length - 1) out.push('the To tag section is not last');
  return out;
}

/** What a page lists under `## To tag`: topic card slugs and item codes to be tagged with the stream. */
export interface ToTag {
  topics: string[];
  items: string[];
}

export const TAG_LINE_RE = /^- (?:topic:([a-z0-9-]+)|item:([A-Za-z0-9]+-[ADT]\d+))$/;

/** The `## To tag` section of a page, each entry once; a line that is not one is ignored. */
export function parseToTag(text: string): ToTag {
  const topics = new Set<string>();
  const items = new Set<string>();
  let inside = false;
  for (const line of splitCard(text).body.split('\n')) {
    if (line.startsWith('## ')) inside = line.slice(3).trim() === 'To tag';
    else if (inside) {
      const m = TAG_LINE_RE.exec(line.trimEnd());
      if (m?.[1] && isChapterSlug(m[1])) topics.add(m[1]);
      else if (m?.[2]) items.add(m[2]);
    }
  }
  return { topics: [...topics], items: [...items] };
}

export interface DiaryLine {
  /** Null when the day is not a real one. */
  date: string | null;
  kind: StreamEventKind;
  text: string;
  ref: string | null;
  raw: string;
}

/** An hq path reference, decoded and without fragment; null for a URL. */
export function referencePath(ref: string): string | null {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(ref)) return null;
  let p = ref.split('#', 1)[0].replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

/** The events of a diary in file order, and its problems (without line numbers, so two readings can be compared). */
export function parseEvents(raw: string): { events: DiaryLine[]; problems: string[] } {
  const events: DiaryLine[] = [];
  const problems: string[] = [];
  const lines = normalized(raw).split('\n');
  if (!(lines.find((l) => l.trim()) ?? '').startsWith('# ')) problems.push('no H1');
  let previous: string | null = null;
  let none = false;
  for (const line of lines) {
    if (!line.startsWith('- ')) continue;
    if (line.trimEnd() === '- none') {
      none = true;
      continue;
    }
    const m = EVENT_RE.exec(line.trimEnd());
    if (!m) {
      problems.push('a line does not follow the event shape');
      continue;
    }
    const [, day, kind, text, ref] = m;
    const date = realDay(day);
    if (!date) problems.push(`${day} is not a real date`);
    else {
      if (previous && date > previous) problems.push('not newest first');
      previous = date;
    }
    if (len(text) > EVENT_TEXT_MAX) problems.push('event text is too long');
    if (len(line) > EVENT_LINE_MAX) problems.push('event line is too long');
    if (CODE_RE.test(text)) problems.push('event text holds a code');
    if (ref === undefined) {
      if (text.includes('(see ') && text.endsWith(')')) problems.push('bad reference');
      if (kind === 'decision' || kind === 'fact') problems.push(`a ${kind} needs a reference`);
    } else {
      const p = referencePath(ref);
      if (p !== null && (p.startsWith('/') || p.split('/').includes('..'))) problems.push('the reference is not a path from the hq root');
      else if (p !== null && p.startsWith('inbox/')) problems.push('the reference points into inbox/');
      if (kind === 'decision' && (p === null || !p.startsWith('decisions/'))) problems.push('the reference of a decision must be a record');
    }
    events.push({ date, kind: kind as StreamEventKind, text, ref: ref ?? null, raw: line.trimEnd() });
  }
  if (none && events.length > 0) problems.push("says '- none' but has events");
  return { events, problems };
}

// ---------- the state ----------

// The plugin's check is Python: its line breaks (`str.splitlines`) and trailing whitespace (`str.rstrip`) are not JavaScript's.
// eslint-disable-next-line no-control-regex
const LINE_BREAK_RE = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const TRAILING_SPACE_RE = /(?<![\t\x1f \xa0\u1680\u2000-\u200a\u202f\u205f\u3000])[\t\x1f \xa0\u1680\u2000-\u200a\u202f\u205f\u3000]+$/;
const rstrip = (s: string): string => s.replace(TRAILING_SPACE_RE, '');

/** The event lines of a diary as the plugin counts and hashes them, in file order; a day that is not a real date counts too. */
export function eventLines(raw: string): string[] {
  return raw
    .split(LINE_BREAK_RE)
    .filter((l) => l.startsWith('- '))
    .map(rstrip)
    .filter((l) => l !== '- none' && EVENT_RE.test(l));
}

/** The fingerprint of diary lines, newest first. */
export const eventsId = (lines: readonly string[]): string => createHash('sha1').update(lines.join('\n'), 'utf8').digest('hex').slice(0, 8);

const STATE_SECTIONS = ['Summary', 'Where it stands', 'Open questions', 'Marked items'] as const;
const CITED = `\\d{4}-\\d{2}-\\d{2} (?:${STREAM_EVENT_KINDS.join('|')})`;
const CITES = `\\(${CITED}(?:, ${CITED})*\\)$`;
const CITES_RE = new RegExp(CITES);
/** The citations as they are cut from a text that is shown, with the space before them. */
const SHOWN_CITES_RE = new RegExp(`(?:^| )${CITES}`);
const CITED_RE = new RegExp(`(\\d{4}-\\d{2}-\\d{2}) (${STREAM_EVENT_KINDS.join('|')})`, 'g');
const MARKED_RE = /^.+ \([A-Za-z0-9]+-[ADT]\d+\)$/;

const eventKey = (day: string, kind: string): string => `${realDay(day)} ${kind}`;

/** The list lines of the four sections, without their `- `; null when the body does not have that shape. */
function stateSections(body: string): string[][] | null {
  if (!/(?:^|\n)# \S/.test(body)) return null;
  const headings: string[] = [];
  const sections: string[][] = [];
  let name = '';
  for (const line of body.split(LINE_BREAK_RE)) {
    if (line.startsWith('## ')) {
      name = line.slice(3).trim();
      headings.push(name);
      sections.push([]);
    } else if (name && line.startsWith('- ')) sections[sections.length - 1].push(rstrip(line.slice(2)));
    else if (name && rstrip(line)) return null;
  }
  return headings.length === STATE_SECTIONS.length && STATE_SECTIONS.every((s, i) => headings[i] === s) ? sections : null;
}

const shown = (lines: readonly string[]): string[] => lines.map((l) => stripMarkdown(l.replace(SHOWN_CITES_RE, ''))).filter(Boolean);

/**
 * What a `state.md` says, or null when it breaks its format; `lines` are those of `eventLines` for the diary of its stream. A state
 * built on events that changed, or on more than there are, is not broken: its `newer` is null.
 */
export function parseState(raw: string, lines: readonly string[]): StreamDigest | null {
  // The plugin reads any line ending as `\n`, and a byte order mark hides the frontmatter from it.
  if (raw.startsWith('\uFEFF')) return null;
  const text = raw.replace(/\r\n?/g, '\n');
  if (Buffer.byteLength(text, 'utf8') > STATE_FILE_MAX) return null;
  const { front, body } = splitCard(text);
  if (field(front, 'schema') !== STATE_SCHEMA) return null;
  const asOf = realDay(field(front, 'as_of'));
  const count = field(front, 'events_read');
  const id = field(front, 'events_id');
  if (!asOf || !/^\d{1,6}$/.test(typeof count === 'number' || typeof count === 'string' ? String(count) : '')) return null;
  if (!/^[0-9a-f]{8}$/.test(typeof id === 'number' || typeof id === 'string' ? String(id) : '')) return null;
  const sections = stateSections(body);
  if (!sections) return null;
  const [summary, stands, questions, marked] = sections;
  const none = (l: string): boolean => l === 'none';
  if (!summary.length || summary.some(none) || summary.length > STATE_SUMMARY) return null;
  if (!stands.length || stands.some(none) || stands.length > STATE_STANDS) return null;
  if (!questions.length || !marked.length || marked.length > STATE_MARKED) return null;
  if (sections.some((s) => s.some((l) => len(l) + 2 > STATE_LINE_MAX))) return null;
  if (!marked.every((l) => none(l) || MARKED_RE.test(l))) return null;
  if ([...summary, ...stands, ...questions].some((l) => CODE_RE.test(l))) return null;

  // The events it read are the oldest ones: the last of a diary that is newest first.
  const read = Number(count);
  const known = read <= lines.length ? lines.slice(lines.length - read) : null;
  const unchanged = known !== null && eventsId(known) === String(id);
  if (unchanged && read > 0) {
    const events = new Set(known.map((l) => EVENT_RE.exec(l)!).map((m) => eventKey(m[1], m[2])));
    const cited = [...summary, ...stands.slice(1), ...questions.filter((l) => !none(l))];
    const citesRead = (line: string): boolean => {
      const found = CITES_RE.exec(line);
      return found !== null && [...found[0].matchAll(CITED_RE)].every((m) => events.has(eventKey(m[1], m[2])));
    };
    if (!cited.every(citesRead)) return null;
  }
  const shownSummary = shown(summary);
  if (!shownSummary.length) return null;
  return { asOf, lines: shownSummary, questions: shown(questions.filter((l) => !none(l))), newer: unchanged ? lines.length - read : null };
}

/** The problems of `after` that `before` did not have. */
export function newProblems(before: readonly string[], after: readonly string[]): string[] {
  const left = [...before];
  return after.filter((p) => {
    const i = left.indexOf(p);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

// ---------- the index ----------

export interface IndexParts {
  last: string[];
  headings: string[];
  sections: Map<string, string[]>;
  loose: string[];
}

export function splitIndex(raw: string): IndexParts {
  const parts: IndexParts = { last: [], headings: [], sections: new Map(), loose: [] };
  let section: string | null = null;
  for (const row of normalized(raw).split('\n')) {
    const line = row.trimEnd();
    if (line.startsWith('## ')) {
      section = line.slice(3);
      parts.headings.push(section);
      if (!parts.sections.has(section)) parts.sections.set(section, []);
    } else if (section === null && line.startsWith('Last proposals:')) parts.last.push(LAST_RE.exec(line)?.[1] ?? line);
    else if (section === null) {
      if (line.startsWith('- ')) parts.loose.push(line);
    } else if (line.startsWith('- ')) parts.sections.get(section)!.push(line);
  }
  return parts;
}

/** Whether the index follows the format all the way: only then may the app change it. */
export function indexWellFormed(text: string): boolean {
  const p = splitIndex(text);
  const headings = p.headings.join(',');
  if (headings !== 'Open,Closed' && headings !== 'Open,Closed,Refused') return false;
  if (p.last.length !== 1 || (p.last[0] !== 'none' && !realDay(p.last[0])) || p.loose.length > 0) return false;
  const listed = new Set<string>();
  for (const [name, shape] of [['Open', OPEN_LINE_RE], ['Closed', CLOSED_LINE_RE]] as const) {
    const lines = p.sections.get(name)!;
    if (lines.length === 0 || (lines.includes('- none') && lines.length > 1)) return false;
    for (const line of lines) {
      if (line === '- none') continue;
      const m = shape.exec(line);
      if (!m || listed.has(m[2])) return false;
      listed.add(m[2]);
    }
  }
  return (p.sections.get('Refused') ?? []).every((l) => realDay(INDEX_REFUSED_RE.exec(l)?.[1]) !== null);
}

/** Slug -> the section and the title the index lists it with (the first line of a slug wins). */
export function indexEntries(text: string): Map<string, { section: string; title: string }> {
  const out = new Map<string, { section: string; title: string }>();
  for (const [section, lines] of splitIndex(text).sections) {
    for (const line of lines) {
      const m = /^- \[(.+?)\]\(([^/()]+)\/stream\.md\)/.exec(line);
      if (m && isStreamSlug(m[2]) && !out.has(m[2])) out.set(m[2], { section, title: m[1] });
    }
  }
  return out;
}

// ---------- values ----------

export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Text without pending codes, for facts taken from cards and records. */
export function stripCodes(v: unknown): string {
  const text = oneLine(String(v ?? ''))
    .replace(CODES_RE, '')
    .replace(/[([]\s*[,;/]*\s*[)\]]/g, '')
    .replaceAll('(see ', '(cf. ');
  return oneLine(text)
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/^[ ,;:-]+|[ ,;:-]+$/g, '');
}

export function shorten(text: string, limit: number): string {
  if (len(text) <= limit) return text;
  const head = [...text].slice(0, Math.max(limit - 3, 0)).join('');
  const space = head.lastIndexOf(' ');
  return `${(space < 0 ? head : head.slice(0, space)).replace(/[ ,;:]+$/, '')}...`;
}

/** The slug of a title; '' when it holds no Latin letter or digit. */
export function slugOf(title: string): string {
  const trim = (s: string): string => s.replace(/^-+|-+$/g, '');
  let slug = trim(title.normalize('NFKD').replace(/\P{ASCII}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  if (slug.length > SLUG_AIM) {
    const cut = slug.slice(0, SLUG_AIM + 1);
    slug = trim(cut.includes('-') ? cut.slice(0, cut.lastIndexOf('-')) : cut.slice(0, SLUG_AIM));
  }
  return slug;
}

/** `supplier-renewal` -> `Supplier renewal`, for a stream whose title cannot be read. */
export function slugWords(slug: string): string {
  const words = slug.replace(/-+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const RESERVED = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'null', 'none']);

/** A frontmatter value, as a JSON string when YAML needs it. */
export function quote(value: string): string {
  const plain = /^\p{L}[^\n\r\t]*$/u.test(value) && value === value.trim() && !value.includes(': ') && !value.includes(' #') && !value.endsWith(':') && !RESERVED.has(value.toLowerCase());
  return plain ? value : JSON.stringify(value);
}

export const quoteList = (values: readonly string[]): string => `[${values.map((v) => (/[:#[\]{}'"]/.test(v) || quote(v) !== v ? JSON.stringify(v) : v)).join(', ')}]`;
