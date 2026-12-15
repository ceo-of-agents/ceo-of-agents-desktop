// Thread cards: `company/threads/<slug>.md` in the hq (schema `thread/1` or `thread/2`), one per chat chapter. The chief of staff writes them; the app reads them
// (`readThreadCards`, never throws) and, after a backfill, writes the missing ones for the chapters it found (`writeBackfillCard`, never overwrites).
// `company/threads/README.md` is an index kept by the chief of staff: ignored here. The app never commits or pushes.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isChapterLine, isChapterSlug, isChapterState, isRealDate, THREAD_MAX_WORDS, THREAD_SCHEMA, THREAD_SCHEMA_2, type ThreadSchema, type ChapterState, type ThreadCard, type ThreadCardProblem } from '../../shared/chapters';
import { own } from '../../shared/own';
import { hqFolderExists, readHqText, resolveHqPath } from '../skills/safe-fs';
import { openHqFile, readOpenFile } from './hq-image';

export const THREADS_DIR = ['company', 'threads'] as const;
/** A card file over this is not read (a problem entry stands for it). */
export const MAX_CARD_BYTES = 32 * 1024;
/** At most this many cards are read; the rest of the folder is ignored. */
export const MAX_CARDS = 500;

/** Whether `company/threads/` exists as a real folder in the hq (no link on the path). Without it the backfill is not offered. */
export function threadsFolderReady(hqPath: string): boolean {
  return hqFolderExists(hqPath, THREADS_DIR);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PENDING_RE = /^[A-Za-z0-9]{1,16}-[ADT]\d{1,6}$/;

/** A YAML date (the `yaml` library keeps `2026-12-14` as text, but another schema could give a Date) as YYYY-MM-DD, or ''. */
function dateText(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return typeof v === 'string' && DATE_RE.test(v.trim()) ? v.trim() : '';
}

const wordsIn = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** The text between `---` lines at the top, and what follows it. Null frontmatter when there is none or it is not closed. */
function splitFrontmatter(md: string): { front: string | null; body: string } {
  const lines = md.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { front: null, body: md };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return { front: null, body: md };
  return { front: lines.slice(1, end).join('\n'), body: lines.slice(end + 1).join('\n') };
}

interface Sections {
  summary: string;
  whereItStands: string;
  stillOpen: string[];
  branches: string;
  links: string[];
}

const bullets = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => /^\s*[-*]\s+(.*\S)\s*$/.exec(l)?.[1] ?? '')
    .filter((l) => l !== '');

/** The `##` sections of a card body (names compared case-insensitively; unknown sections are ignored). */
function parseSections(body: string): Sections {
  const out: Record<string, string[]> = { summary: [], 'where it stands': [], 'still open': [], branches: [], links: [] };
  let key: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const h = /^##\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      const name = h[1].toLowerCase();
      key = own(out, name) !== undefined ? name : null;
      continue;
    }
    if (key) out[key].push(line);
  }
  const text = (k: string): string => out[k].join('\n').trim();
  const linkLines = bullets(text('links'));
  const linkTargets = text('links').match(/https?:\/\/[^\s)>\]]+/g) ?? [];
  return {
    summary: text('summary'),
    whereItStands: text('where it stands'),
    stillOpen: bullets(text('still open')),
    branches: text('branches'),
    links: linkTargets.length > 0 ? [...new Set(linkTargets)] : linkLines,
  };
}

/** A card read as far as it could be: title falls back to the slug, and every problem is listed. Never throws. */
export function parseThreadCard(slug: string, md: string): ThreadCard {
  const problems: ThreadCardProblem[] = [];
  const { front, body } = splitFrontmatter(md);
  let data: Record<string, unknown> = {};
  if (front === null) {
    problems.push('invalidFrontmatter');
  } else {
    try {
      const v: unknown = parseYaml(front);
      if (v && typeof v === 'object' && !Array.isArray(v)) data = v as Record<string, unknown>;
      else problems.push('invalidFrontmatter');
    } catch {
      problems.push('invalidFrontmatter');
    }
  }
  const schemaRaw = own(data, 'schema');
  const schema: ThreadSchema = schemaRaw === THREAD_SCHEMA_2 ? THREAD_SCHEMA_2 : THREAD_SCHEMA;
  if (front !== null && problems.length === 0 && schemaRaw !== THREAD_SCHEMA && schemaRaw !== THREAD_SCHEMA_2) problems.push('unknownSchema');
  const v2 = schema === THREAD_SCHEMA_2;
  const titleRaw = own(data, 'title');
  const title = typeof titleRaw === 'string' ? titleRaw.trim().slice(0, 200) : '';
  if (!title) problems.push('missingTitle');
  const themeRaw = own(data, 'theme');
  const theme = typeof themeRaw === 'string' ? themeRaw.trim() : '';
  if (theme.length > 60 || (themeRaw !== undefined && typeof themeRaw !== 'string')) problems.push('badTheme');
  const stateRaw = own(data, 'state');
  const state: ChapterState | undefined = isChapterState(stateRaw) ? stateRaw : v2 && stateRaw === undefined ? undefined : 'open';
  if (!isChapterState(stateRaw) && !(v2 && stateRaw === undefined)) problems.push('badState');
  const opened = dateText(own(data, 'opened'));
  const updated = dateText(own(data, 'updated'));
  const closed = dateText(own(data, 'closed'));
  const lineRaw = own(data, 'line');
  const line = v2 && isChapterLine(lineRaw) ? lineRaw : undefined;
  if (v2 && lineRaw !== undefined && line === undefined) problems.push('badLine');
  const lineAsOfRaw = own(data, 'line_as_of');
  const lineAsOfText = lineAsOfRaw instanceof Date ? dateText(lineAsOfRaw) : lineAsOfRaw;
  const lineAsOf = v2 && isRealDate(lineAsOfText) ? lineAsOfText : undefined;
  const badLineAsOf = v2 && lineAsOfRaw !== undefined && lineAsOf === undefined;
  const resumedRaw = own(data, 'resumed_from');
  const resumedFrom = v2 && isChapterSlug(resumedRaw) ? resumedRaw : undefined;
  if (v2 && resumedRaw !== undefined && resumedFrom === undefined) problems.push('badResumedFrom');
  if (!opened || !updated || (state === 'closed' && !closed) || badLineAsOf) problems.push('badDate');
  const pendingRaw = own(data, 'pending');
  const pending = Array.isArray(pendingRaw) ? pendingRaw.filter((x): x is string => typeof x === 'string' && PENDING_RE.test(x.trim())).map((x) => x.trim()) : undefined;
  const sourceRaw = own(data, 'source');
  const source = sourceRaw === 'backfill' ? 'backfill' : 'chat';
  if (sourceRaw !== undefined && sourceRaw !== 'chat' && sourceRaw !== 'backfill') problems.push('badSource');
  const sections = parseSections(body);
  const words = wordsIn(body);
  if (words > THREAD_MAX_WORDS) problems.push('tooManyWords');
  return {
    slug,
    title: title || slug,
    schema,
    theme: theme.slice(0, 60),
    ...(state !== undefined ? { state } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(lineAsOf !== undefined ? { lineAsOf } : {}),
    ...(resumedFrom !== undefined ? { resumedFrom } : {}),
    opened,
    updated,
    ...(state === 'closed' && closed ? { closed } : {}),
    ...(pending !== undefined ? { pending } : {}),
    source,
    ...sections,
    words,
    problems,
  };
}

const stub = (slug: string, problem: ThreadCardProblem): ThreadCard => ({ slug, title: slug, schema: THREAD_SCHEMA, theme: '', state: 'open', opened: '', updated: '', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 0, problems: [problem] });

/**
 * The cards of `company/threads/*.md`: regular files only (a link, a folder or a special file is skipped), the real path inside the hq, at most 500 files in name
 * order, 32 KB each (a larger or unreadable file gives a card with that problem). A name that is not a slug, and README.md, are ignored. Missing folder: no cards. Never throws.
 */
export function readThreadCards(hqPath: string): ThreadCard[] {
  try {
    const dir = resolveHqPath(hqPath, [...THREADS_DIR, 'x'], false);
    if (!dir) return [];
    const folder = path.dirname(dir.abs);
    if (!fs.lstatSync(folder).isDirectory()) return [];
    const realHq = fs.realpathSync(hqPath);
    if (!fs.realpathSync(folder).startsWith(realHq + path.sep)) return [];
    const names = fs
      .readdirSync(folder)
      .filter((n) => n.endsWith('.md') && n !== 'README.md' && isChapterSlug(n.slice(0, -3)))
      .sort()
      .slice(0, MAX_CARDS);
    const out: ThreadCard[] = [];
    for (const name of names) {
      const slug = name.slice(0, -3);
      try {
        const st = fs.lstatSync(path.join(folder, name));
        if (!st.isFile()) continue; // a link, a folder, a special file
        if (st.size > MAX_CARD_BYTES) {
          out.push(stub(slug, 'tooLarge'));
          continue;
        }
        const f = openHqFile(hqPath, [...THREADS_DIR, name], MAX_CARD_BYTES);
        const bytes = f ? readOpenFile(f) : null;
        out.push(bytes ? parseThreadCard(slug, bytes.toString('utf8')) : stub(slug, 'unreadable'));
      } catch {
        out.push(stub(slug, 'unreadable'));
      }
    }
    return out;
  } catch {
    return [];
  }
}

// ---------- the card the backfill writes ----------

export interface BackfillCardInput {
  slug: string;
  title: string;
  /** The chapter's one-line status (1 to 200 characters), when known. */
  line?: string;
  /** YYYY-MM-DD of the line, when known. */
  lineAsOf?: string;
  resumedFrom?: string;
  summary?: string;
  whereItStands?: string;
  /** YYYY-MM-DD of the chapter's start entry: `opened`, and `updated` when `updated` is not given. */
  date: string;
  /** YYYY-MM-DD of the chapter's last entry, when known. */
  updated?: string;
}

const clip = (s: string, max: number): string => {
  const words = s.trim().split(/\s+/).filter(Boolean);
  return words.length <= max ? words.join(' ') : `${words.slice(0, max).join(' ')}…`;
};

/** The text of a backfilled card: frontmatter of schema `thread/2` with `source: backfill`, and a body of at most 400 words. Pure. */
export function backfillCardText(c: BackfillCardInput): string {
  const line = c.line?.replace(/\s+/g, ' ').trim();
  const front: Record<string, unknown> = {
    schema: THREAD_SCHEMA_2,
    title: c.title.replace(/\s+/g, ' ').trim().slice(0, 80),
    ...(line && isChapterLine(line) ? { line } : {}),
    ...(line && isChapterLine(line) && c.lineAsOf && isRealDate(c.lineAsOf) ? { line_as_of: c.lineAsOf } : {}),
    opened: c.date,
    updated: c.updated && DATE_RE.test(c.updated) ? c.updated : c.date,
    ...(c.resumedFrom && isChapterSlug(c.resumedFrom) ? { resumed_from: c.resumedFrom } : {}),
    source: 'backfill',
  };
  const summary = clip(c.summary ?? '', 120);
  const where = clip(c.whereItStands ?? '', 80);
  const body = [
    ...(summary ? ['## Summary', '', summary, ''] : []),
    ...(where ? ['## Where it stands', '', where, ''] : []),
    '## Links',
    '',
    '- None.',
    '',
  ].join('\n');
  return `---\n${stringifyYaml(front, { lineWidth: 0 }).trimEnd()}\n---\n\n${body}`;
}

export type BackfillCardResult = 'written' | 'replaced' | 'exists' | 'noFolder' | 'failed';

/**
 * Writes `company/threads/<slug>.md` for a backfilled chapter, only when `company/threads/` already exists as a real folder. By default it never overwrites
 * (also against a file that appears meanwhile: the temporary file is linked into place, which fails when the name is taken). With `replaceBackfill` an
 * existing regular file whose frontmatter says `source: backfill` is replaced atomically (temporary file, then rename); a file with any other, a missing or an
 * unreadable source is left alone (`exists`). No link on the path.
 */
export function writeBackfillCard(hqPath: string, c: BackfillCardInput, opts: { replaceBackfill?: boolean } = {}): BackfillCardResult {
  try {
    if (!isChapterSlug(c.slug) || !DATE_RE.test(c.date)) return 'failed';
    if (!threadsFolderReady(hqPath)) return 'noFolder';
    const target = resolveHqPath(hqPath, [...THREADS_DIR, `${c.slug}.md`], false);
    if (!target) return 'failed';
    const text = backfillCardText(c);
    if (target.exists) {
      if (!opts.replaceBackfill) return 'exists';
      const old = readHqText(hqPath, [...THREADS_DIR, `${c.slug}.md`], MAX_CARD_BYTES);
      if (old.kind !== 'ok' || parseThreadCard(c.slug, old.text).source !== 'backfill') return 'exists';
      const tmp = `${target.abs}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
      try {
        fs.writeFileSync(tmp, text, { flag: 'wx' });
        // Look again just before the rename: still a plain file, not a link.
        const st = fs.lstatSync(target.abs);
        if (st.isSymbolicLink() || !st.isFile()) return 'exists';
        fs.renameSync(tmp, target.abs);
        return 'replaced';
      } catch {
        return 'failed';
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    const tmp = `${target.abs}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, text, { flag: 'wx' });
      try {
        fs.linkSync(tmp, target.abs);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
        // A file system without hard links: exclusive create instead (still never overwrites).
        try {
          fs.writeFileSync(target.abs, text, { flag: 'wx' });
        } catch (e2) {
          return (e2 as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed';
        }
      }
      return 'written';
    } finally {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // nothing to clean
      }
    }
  } catch {
    return 'failed';
  }
}
