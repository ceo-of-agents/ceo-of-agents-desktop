// The two writes the app may make on streams (plugin schema `stream/1`, "What a front end may write"): closing one and creating one. Nothing else:
// no reopening, merging or deleting, no item, card or record. It never commits.
// Each write is computed from what the files hold now and made through temporary files and renames; an index that does not follow the format is
// left exactly as it is. Lines are edited one by one, so every other byte (line endings, unknown fields, the body) stays.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isStreamSlug, type StreamEventKind } from '../../shared/streams';
import { readHqText, readRegularFile, resolveHqPath } from '../skills/safe-fs';
import {
  CODE_RE, DONE_WHEN_MAX, EVENT_RE, EVENT_TEXT_MAX, field, indexEntries, indexWellFormed, keywordsOf, len, newProblems, oneLine, PAGE_SCHEMA,
  pageProblems, parseEvents, parseToTag, quote, quoteList, realDay, shorten, slugWords, splitCard, stripCodes, TAG_LINE_RE,
} from './stream-format';
import { DIARY_CAP, INDEX_CAP, PAGE_CAP, streamsState } from './streams';

export interface WriteHooks {
  /** Called when the temporary files are written, before the originals are compared again. */
  beforeCommit?: () => void;
  rename?: (from: string, to: string) => void;
}

export type CloseWrite = 'ok' | 'gone' | 'changed' | 'failed' | 'tooLarge';
export type CreateWrite = 'ok' | 'exists' | 'changed' | 'failed';

export interface NewStream {
  slug: string;
  title: string;
  question: string;
  about: string;
  doneWhen?: string;
  line: string;
  keywords: string[];
  events: Array<{ date: string; kind: StreamEventKind; text: string; ref?: string }>;
  /** An existing stream that is close but not the same: named under `## Links`. */
  similarTo?: string;
  /** `topic:<slug>` and `item:<code>` for the chief of staff to tag: written under `## To tag`. */
  toTag?: string[];
}

interface Loaded {
  abs: string;
  bytes: Buffer;
  text: string;
  mode: number;
}

/** A file of the hq with its bytes: `missing`, or `bad` (a link on the way, not a regular file, too large, not UTF-8). */
function load(hqPath: string, rel: readonly string[], cap: number): Loaded | 'missing' | 'bad' {
  const r = resolveHqPath(hqPath, rel, false);
  if (!r) return 'bad';
  if (!r.exists) return 'missing';
  const read = readRegularFile(r.abs, cap);
  if (!read || read.truncated) return 'bad';
  const text = read.bytes.toString('utf8');
  if (text.includes('\uFFFD')) return 'bad';
  try {
    return { abs: r.abs, bytes: read.bytes, text, mode: fs.lstatSync(r.abs).mode & 0o777 };
  } catch {
    return 'bad';
  }
}

// ---------- line edits ----------

const linesOf = (text: string): string[] => text.split(/(?<=\n)/);
const bare = (line: string): string => line.replace(/\r?\n$/, '');
const eolOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n');

/** Inserts a line at `at`, with the file's line ending; a last line without one stays without one. */
function insertAt(lines: string[], at: number, line: string, eol: string): void {
  const before = lines[at - 1];
  if (at === lines.length && before !== undefined && !before.endsWith('\n')) {
    lines[at - 1] = before + eol;
    lines.push(line);
  } else lines.splice(at, 0, line + eol);
}

/** The page with frontmatter fields replaced or added; every other line as it was. */
function setFields(text: string, changes: Record<string, string>): string | null {
  const lines = linesOf(text);
  if (bare(lines[0] ?? '').replace(/^\uFEFF/, '') !== '---') return null;
  let end = lines.findIndex((l, i) => i > 0 && bare(l).startsWith('---'));
  if (end < 0) return null;
  const eol = eolOf(text);
  for (const [key, value] of Object.entries(changes)) {
    const at = lines.findIndex((l, i) => i > 0 && i < end && new RegExp(`^${key}[ \\t]*:`).test(l));
    if (at < 0) {
      lines.splice(end, 0, `${key}: ${value}${eol}`);
      end++;
      continue;
    }
    let stop = at + 1;
    while (stop < end && /^([ \t]|- )/.test(lines[stop])) stop++;
    lines.splice(at, stop - at, `${key}: ${value}${lines[at].slice(bare(lines[at]).length)}`);
    end -= stop - at - 1;
  }
  return lines.join('');
}

/** The diary with a line added in date order, on top among the same date. */
export function addEvent(text: string, line: string): string {
  const lines = linesOf(text).filter((l) => l.trimEnd() !== '- none');
  const day = EVENT_RE.exec(line)![1];
  const events = lines.flatMap((l, i) => {
    const m = EVENT_RE.exec(l.trimEnd());
    return m ? [{ i, date: m[1] }] : [];
  });
  const eol = eolOf(text);
  let at = events.find((e) => e.date <= day)?.i;
  if (at === undefined) {
    at = events.length > 0 ? events[events.length - 1].i + 1 : lines.length;
    if (events.length === 0 && lines.length > 0 && lines[at - 1].trim()) {
      insertAt(lines, at, '', eol);
      at = lines.length;
    }
  }
  insertAt(lines, at, line, eol);
  return lines.join('');
}

/** The lines `[from, to)` of a `## <name>` section. */
function sectionOf(lines: string[], name: string): { from: number; to: number } | null {
  const head = lines.findIndex((l) => l.trimEnd() === `## ${name}`);
  if (head < 0) return null;
  const next = lines.findIndex((l, i) => i > head && l.startsWith('## '));
  return { from: head + 1, to: next < 0 ? lines.length : next };
}

/** A new line at the end of the list of a section, in place of `- none`. */
function addToSection(lines: string[], name: string, line: string, eol: string): boolean {
  const s = sectionOf(lines, name);
  if (!s) return false;
  let last = -1;
  for (let i = s.from; i < s.to; i++) {
    if (lines[i].trimEnd() === '- none') {
      lines[i] = line + lines[i].slice(bare(lines[i]).length);
      return true;
    }
    if (lines[i].startsWith('- ')) last = i;
  }
  if (last < 0) return false;
  insertAt(lines, last + 1, line, eol);
  return true;
}

/** The index with the line of `slug` moved from Open to the end of Closed; null when it cannot be done. */
function closeInIndex(text: string, slug: string, title: string): string | null {
  const lines = linesOf(text);
  const eol = eolOf(text);
  const open = sectionOf(lines, 'Open');
  if (!open) return null;
  for (let i = open.from; i < open.to; i++) {
    if (!lines[i].startsWith('- [') || !lines[i].includes(`](${slug}/stream.md)`)) continue;
    const rest = lines.slice(open.from, open.to).filter((l) => l.startsWith('- ')).length - 1;
    if (rest === 0) lines[i] = `- none${lines[i].slice(bare(lines[i]).length)}`;
    else lines.splice(i, 1);
    break;
  }
  return addToSection(lines, 'Closed', `- [${title}](${slug}/stream.md)`, eol) ? lines.join('') : null;
}

// ---------- the commit ----------

interface Change {
  file: Loaded;
  next: string;
}

const tmpName = (abs: string): string => path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
const rmFile = (p: string): void => {
  try {
    fs.rmSync(p, { force: true });
  } catch {
    // nothing to clean
  }
};

function writeTemp(abs: string, content: string | Buffer, mode: number): string {
  const tmp = tmpName(abs);
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx' });
    fs.chmodSync(tmp, mode);
  } catch (e) {
    rmFile(tmp);
    throw e;
  }
  return tmp;
}

/** Whether the file still is the plain file that holds these bytes. */
function holds(abs: string, bytes: Buffer): boolean {
  try {
    if (!fs.lstatSync(abs).isFile()) return false;
    return fs.readFileSync(abs).equals(bytes);
  } catch {
    return false;
  }
}

/** All temporary files first, then every original compared again, then the renames; a failed rename puts back what was replaced. */
function commit(changes: readonly Change[], hooks: WriteHooks): 'ok' | 'changed' | 'failed' {
  const rename = hooks.rename ?? fs.renameSync;
  const temps: string[] = [];
  const done: Change[] = [];
  try {
    for (const c of changes) temps.push(writeTemp(c.file.abs, c.next, c.file.mode));
    hooks.beforeCommit?.();
    if (changes.some((c) => !holds(c.file.abs, c.file.bytes))) return 'changed';
    for (const [i, c] of changes.entries()) {
      rename(temps[i], c.file.abs);
      done.push(c);
    }
    return 'ok';
  } catch {
    for (const c of done) {
      try {
        if (holds(c.file.abs, Buffer.from(c.next, 'utf8'))) fs.renameSync(writeTemp(c.file.abs, c.file.bytes, c.file.mode), c.file.abs);
      } catch {
        // cannot put it back: left as written
      }
    }
    return 'failed';
  } finally {
    temps.forEach(rmFile);
  }
}

// ---------- close ----------

function planClose(hqPath: string, slug: string, today: string): Change[] | 'gone' | 'failed' | 'tooLarge' {
  const page = load(hqPath, ['streams', slug, 'stream.md'], PAGE_CAP);
  if (page === 'missing') return 'gone';
  if (page === 'bad') return 'failed';
  const { front } = splitCard(page.text);
  if (!front) return 'failed';
  const status = field(front, 'status');
  if (status === 'closed' || field(front, 'merged_into') !== undefined) return 'gone';
  if (status !== 'open' || field(front, 'schema') !== PAGE_SCHEMA) return 'failed';
  const diaryRel = ['streams', slug, 'events.md'];
  if (readHqText(hqPath, diaryRel, DIARY_CAP).kind === 'tooLarge') return 'tooLarge';
  const diary = load(hqPath, diaryRel, DIARY_CAP);
  if (diary === 'missing' || diary === 'bad') return 'failed';

  const raw = field(front, 'title');
  const pageTitle = typeof raw === 'string' ? oneLine(raw) : '';
  const said = shorten(stripCodes(pageTitle) || slugWords(slug), 140);
  const before = parseEvents(diary.text);
  const taken = new Set(before.events.map((e) => e.raw));
  // The app writes this text in English: the chief of staff rewrites it in the org's language when committing.
  const lineOf = (words: string): string => `- ${today} position: ${words}`;
  let line = lineOf(`You closed "${said}".`);
  for (let n = 1; taken.has(line); n++) line = lineOf(`You closed "${said}" again${n === 1 ? '' : ` (${n})`}.`);

  const day = [today, realDay(field(front, 'line_as_of')), ...before.events.map((e) => e.date)].reduce<string>((max, d) => (d && d > max ? d : max), today);
  const nextPage = setFields(page.text, { status: 'closed', closed: today, line_as_of: day, updated: day });
  const nextDiary = addEvent(diary.text, line);
  if (nextPage === null) return 'failed';
  // A diary the app could no longer read back is not written.
  if (Buffer.byteLength(nextDiary, 'utf8') > DIARY_CAP) return 'tooLarge';
  if (newProblems(pageProblems(page.text), pageProblems(nextPage)).length > 0) return 'failed';
  if (newProblems(before.problems, parseEvents(nextDiary).problems).length > 0) return 'failed';
  const changes: Change[] = [{ file: page, next: nextPage }, { file: diary, next: nextDiary }];

  const index = load(hqPath, ['streams', 'README.md'], INDEX_CAP);
  if (typeof index !== 'string' && indexWellFormed(index.text)) {
    const title = pageTitle || indexEntries(index.text).get(slug)?.title || slugWords(slug);
    const next = closeInIndex(index.text, slug, title);
    if (next !== null && next !== index.text && indexWellFormed(next)) changes.push({ file: index, next });
  }
  return changes;
}

export function closeStream(hqPath: string, slug: string, today: string, hooks: WriteHooks = {}): CloseWrite {
  try {
    if (!isStreamSlug(slug) || !realDay(today)) return 'gone';
    const state = streamsState(hqPath);
    if (state !== 'ready') return state === 'hidden' ? 'gone' : 'failed';
    let result: CloseWrite = 'changed';
    for (let attempt = 0; attempt < 2 && result === 'changed'; attempt++) {
      const plan = planClose(hqPath, slug, today);
      if (typeof plan === 'string') return plan;
      result = commit(plan, hooks);
    }
    return result;
  } catch {
    return 'failed';
  }
}

// ---------- create ----------

/** The page and the diary of a new stream, or null when a value cannot be written validly. */
export function newStreamFiles(s: NewStream, today: string, similarTitle?: string): { page: string; diary: string } | null {
  const oneLiners = [s.title, s.question, s.about, s.line, s.doneWhen ?? '', ...s.keywords, ...s.events.map((e) => e.text)];
  if (oneLiners.some((v) => typeof v !== 'string' || v !== v.trim() || /[\p{Cc}\u2028\u2029]/u.test(v) || CODE_RE.test(v))) return null;
  if (s.title.includes('](') || len(s.doneWhen ?? '') > DONE_WHEN_MAX || s.keywords.some((k) => /[,|"]/.test(k))) return null;
  if (s.events.some((e) => !realDay(e.date) || e.date > today || len(e.text) > EVENT_TEXT_MAX || (e.ref !== undefined && !/^[^\s()]+$/.test(e.ref)))) return null;
  const fields: Array<[string, string]> = [
    ['schema', PAGE_SCHEMA],
    ['title', quote(s.title)],
    ['status', 'open'],
    ['question', quote(s.question)],
    ['about', quote(s.about)],
    ...(s.doneWhen ? [['done_when', quote(s.doneWhen)] as [string, string]] : []),
    ['line', quote(s.line)],
    ['line_as_of', today],
    ['keywords', quoteList(s.keywords)],
    ['opened', today],
    ['updated', today],
  ];
  const links = s.similarTo && similarTitle ? `\n## Links\n- [${similarTitle}](../${s.similarTo}/stream.md)\n` : '';
  const listed = [...new Set(s.toTag ?? [])];
  if (listed.some((l) => !TAG_LINE_RE.test(`- ${l}`))) return null;
  const tags = [...listed.filter((l) => l.startsWith('topic:')), ...listed.filter((l) => l.startsWith('item:'))];
  const toTag = tags.length > 0 ? `\n## To tag\n\n${tags.map((l) => `- ${l}\n`).join('')}` : '';
  const page = `---\n${fields.map(([k, v]) => `${k}: ${v}\n`).join('')}---\n\n# ${s.title}\n${links}${toTag}`;
  let diary = `# Events: ${s.title}\n\nNewest first, one line per event.\n\n- none\n`;
  for (const e of s.events) {
    const line = `- ${e.date} ${e.kind}: ${e.text}${e.ref ? ` (see ${e.ref})` : ''}`;
    if (!EVENT_RE.test(line)) return null;
    if (!diary.split('\n').includes(line)) diary = addEvent(diary, line);
  }
  if (pageProblems(page).length > 0 || parseEvents(diary).problems.length > 0) return null;
  const read = parseToTag(page);
  if (read.topics.length + read.items.length !== tags.length) return null;
  // What a reader gets back must be what was meant (a value YAML reads another way would not be).
  const front = splitCard(page).front;
  const same = field(front, 'title') === s.title && field(front, 'question') === s.question && field(front, 'about') === s.about && field(front, 'line') === s.line;
  return same && keywordsOf(front)?.join('\n') === s.keywords.join('\n') ? { page, diary } : null;
}

export function createStream(hqPath: string, s: NewStream, today: string, hooks: WriteHooks = {}): CreateWrite {
  const made: string[] = [];
  let folder: string | null = null;
  const undo = (): void => {
    made.forEach(rmFile);
    if (!folder) return;
    try {
      fs.rmdirSync(folder); // only when empty: nothing that is not ours goes
    } catch {
      // not empty, or already gone
    }
  };
  try {
    if (!isStreamSlug(s.slug) || !realDay(today) || streamsState(hqPath) !== 'ready') return 'failed';
    const root = resolveHqPath(hqPath, ['streams'], false);
    if (!root?.exists) return 'failed';
    // Any entry of that name, in any case (some file systems do not tell them apart).
    if (fs.readdirSync(root.abs).some((n) => n.toLowerCase() === s.slug)) return 'exists';

    let similar: string | undefined;
    if (s.similarTo && isStreamSlug(s.similarTo)) {
      const other = load(hqPath, ['streams', s.similarTo, 'stream.md'], PAGE_CAP);
      const title = typeof other === 'string' ? undefined : field(splitCard(other.text).front, 'title');
      if (typeof title === 'string' && !/\]\(|[\r\n]/.test(title)) similar = title;
    }
    const files = newStreamFiles(s, today, similar);
    if (!files) return 'failed';
    const listed = load(hqPath, ['streams', 'README.md'], INDEX_CAP);
    // A slug is never reused: one the index still lists is taken.
    if (typeof listed !== 'string' && indexEntries(listed.text).has(s.slug)) return 'exists';

    const target = path.join(root.abs, s.slug);
    try {
      fs.mkdirSync(target);
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed';
    }
    folder = target;
    for (const [name, content] of [['stream.md', files.page], ['events.md', files.diary]] as const) {
      const file = path.join(target, name);
      fs.writeFileSync(file, content, { flag: 'wx' });
      made.push(file);
    }

    let result: 'ok' | 'changed' | 'failed' = 'changed';
    for (let attempt = 0; attempt < 2 && result === 'changed'; attempt++) {
      const index = load(hqPath, ['streams', 'README.md'], INDEX_CAP);
      // An index that does not follow the format stays as it is.
      if (typeof index === 'string' || !indexWellFormed(index.text)) {
        result = 'ok';
        break;
      }
      const lines = linesOf(index.text);
      const row = `- [${s.title}](${s.slug}/stream.md): ${s.question} | ${s.about} | ${s.keywords.join(', ')}`;
      const next = addToSection(lines, 'Open', row, eolOf(index.text)) ? lines.join('') : null;
      if (next === null || !indexWellFormed(next)) {
        result = 'failed';
        break;
      }
      result = commit([{ file: index, next }], hooks);
    }
    if (result !== 'ok') undo();
    return result;
  } catch {
    undo();
    return 'failed';
  }
}
