// The org's record of its scheduled tasks: `company/scheduled/<slug>.md` in the hq (schema `scheduled/1`, owned by the plugin), one
// file per task. The app reads it (`readRecords`, never throws), writes one for a task the user adds and updates it when the user
// keeps a change. README.md is not a record. The app never runs git. Nothing of a record goes to a log or an error.
import fs from 'node:fs';
import path from 'node:path';
import { Document, parse as parseYaml, parseDocument, type Scalar } from 'yaml';
import { line, multiline, MAX_INSTRUCTIONS } from '../../shared/remote-trigger';
import type { OrgTaskRef } from '../../shared/scheduled';
import { readHqText, writeHqText, resolveHqPath } from '../skills/safe-fs';
import { isTaskId } from './parse';
import { recorded } from './results';
import { isObj } from './store';

export const RECORD_DIR = ['company', 'scheduled'] as const;
export const RECORD_SCHEMA = 'scheduled/1';
export const MAX_RECORD_BYTES = 256 * 1024;
export const MAX_RECORDS = 500;
/** Lines kept under `## Results`. */
export const MAX_RESULT_LINES = 30;
/** What a record says for a value the app does not know. */
export const NOT_STATED = 'see the instructions';
/** The title of a record for a task with no name. Read back, it is no name. */
const UNNAMED = 'Unnamed task';
const MAX_SLUG = 50;
/** File names Windows keeps for devices, whatever follows the dot. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export type RecordStatus = 'on' | 'paused' | 'ended' | 'removed';

export interface OrgRecord {
  slug: string;
  id: string;
  name?: string;
  /** As written: an agent name or `cos`. */
  owner: string;
  status: RecordStatus;
  when?: string;
  timezone?: string;
  reads?: string;
  updates?: string;
  never?: string;
  ifUnsure?: string;
  connectors?: string[];
  approved?: string;
  /** `approval: withdrawn YYYY-MM-DD`: the day; '' when it says withdrawn with no date. Absent: not withdrawn. */
  withdrawn?: string;
  /** Set only when the record says the task knows the org. */
  knows?: 'org';
  version: number;
  instructions: string;
  /** `last_recorded_run`: the run's id or start; absent when `none`. */
  lastRecorded?: string;
  /** What stands under `## Results`. */
  results?: string;
}

export interface Records {
  /** The answer is certain: every record was read. When false, a task that is not here may still be the org's. */
  whole: boolean;
  tasks: OrgRecord[];
}

/** The frontmatter block and the body after it; null when there is no closed one. */
function split(text: string): { front: string; body: string } | null {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? { front: m[1], body: text.slice(m[0].length) } : null;
}

/** Where the instructions lie in a body: after the first `## Instructions` line, up to the last `## Results` line (the approved text may hold that heading). */
function section(body: string): { from: number; to: number; results: boolean } | null {
  const head = /^## Instructions[ \t]*\r?$/m.exec(body);
  if (!head) return null;
  const from = head.index + head[0].length;
  const last = [...body.matchAll(/^## Results[ \t]*\r?$/gm)].filter((m) => m.index > from).pop();
  return { from, to: last?.index ?? body.length, results: last !== undefined };
}

const cleanInstructions = (s: string): string => multiline(s, MAX_INSTRUCTIONS).text.trim();

const one = (v: unknown, max = 500): string | undefined => (typeof v === 'string' || typeof v === 'number' ? line(String(v), max).text || undefined : undefined);

const statusOf = (v: unknown): RecordStatus | null => (v === true || v === 'on' ? 'on' : v === 'paused' || v === 'ended' || v === 'removed' ? v : null);

/** An `approval` that starts with `withdrawn` counts as withdrawn also when its day cannot be read: the safe side. */
function withdrawnIn(approval: unknown): string | undefined {
  if (typeof approval !== 'string' || !approval.startsWith('withdrawn')) return undefined;
  const day = /^withdrawn (\d{4}-\d\d-\d\d)$/.exec(approval)?.[1];
  const at = day === undefined ? NaN : Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day!) ? day : '';
}

export function parseRecord(slug: string, text: string): OrgRecord | null {
  const parts = split(text);
  const at = parts && section(parts.body);
  if (!parts || !at) return null;
  let data: unknown;
  try {
    data = parseYaml(parts.front, { logLevel: 'error' });
  } catch {
    return null;
  }
  if (!isObj(data) || data.schema !== RECORD_SCHEMA || !isTaskId(data.task_id)) return null;
  const status = statusOf(data.status);
  if (!status) return null;
  const connectors = Array.isArray(data.connectors) ? data.connectors.slice(0, 50).map((c) => one(c, 200) ?? '') : data.connectors === 'none' ? [] : undefined;
  const out: OrgRecord = {
    slug,
    id: data.task_id,
    name: one(data.title, 200) === UNNAMED ? undefined : one(data.title, 200),
    owner: one(data.owner, 100) ?? 'cos',
    status,
    when: one(data.when, 200),
    timezone: one(data.timezone, 100),
    reads: one(data.reads),
    updates: one(data.updates),
    never: one(data.never),
    ifUnsure: one(data.if_unsure),
    connectors,
    approved: one(data.approved, 20),
    withdrawn: withdrawnIn(data.approval),
    knows: data.knows === 'org' ? 'org' : undefined,
    version: Number.isSafeInteger(data.instructions_version) ? (data.instructions_version as number) : 1,
    instructions: cleanInstructions(parts.body.slice(at.from, at.to)),
    lastRecorded: one(data.last_recorded_run, 500) === 'none' ? undefined : one(data.last_recorded_run, 500),
    results: (at.results && parts.body.slice(at.to).replace(/^## Results/, '').trim()) || undefined,
  };
  for (const k of Object.keys(out) as Array<keyof OrgRecord>) if (out[k] === undefined) delete out[k];
  return out;
}

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

/** The folder of the records: its path, `none` when it is certainly not there, null when that cannot be told. */
function recordFolder(hq: string): string | 'none' | null {
  let dir: string;
  try {
    dir = fs.realpathSync(hq);
    if (!fs.statSync(dir).isDirectory()) return null;
    fs.readdirSync(dir);
  } catch {
    return null;
  }
  for (const part of RECORD_DIR) {
    dir = path.join(dir, part);
    try {
      const st = fs.lstatSync(dir);
      if (st.isSymbolicLink() || !st.isDirectory()) return null;
    } catch (e) {
      return missing(e) ? 'none' : null;
    }
  }
  return dir;
}

const isRecordName = (name: string): boolean => /\.md$/i.test(name) && name.toLowerCase() !== 'readme.md';

/** The records of the hq, without the removed ones. Never throws. */
export function readRecords(hq: string): Records {
  const out: Records = { whole: true, tasks: [] };
  try {
    const dir = recordFolder(hq);
    if (dir === 'none') return out;
    if (dir === null) return { whole: false, tasks: [] };
    const names = fs.readdirSync(dir).filter(isRecordName).sort();
    if (names.length > MAX_RECORDS) out.whole = false;
    const ids = new Set<string>();
    for (const name of names.slice(0, MAX_RECORDS)) {
      const read = readHqText(hq, [...RECORD_DIR, name], MAX_RECORD_BYTES);
      const record = read.kind === 'ok' ? parseRecord(name.slice(0, -3), read.text) : null;
      if (!record) out.whole = false;
      else if (record.status === 'removed') continue;
      else if (ids.has(record.id)) out.whole = false;
      else {
        ids.add(record.id);
        out.tasks.push(record);
      }
    }
    return out;
  } catch {
    return { whole: false, tasks: out.tasks };
  }
}

/** The role of a record's owner: the department id of an agent name; `cos` and an unknown name stay. */
export const roleOfOwner = (owner: string, departments: readonly { id: string; agent: string }[]): string => departments.find((d) => d.agent === owner)?.id ?? owner;

/** The records as the reader takes them. */
export function orgTasksOf(hq: string, departments: readonly { id: string; agent: string }[]): { whole: boolean; refs: OrgTaskRef[] } {
  const { whole, tasks } = readRecords(hq);
  return {
    whole,
    refs: tasks.map((r) => ({ id: r.id, owner: roleOfOwner(r.owner, departments), ...(r.name === undefined ? {} : { name: r.name }), ...(r.when === undefined || r.when === NOT_STATED ? {} : { when: r.when }), ...(r.status === 'paused' || r.status === 'ended' ? { status: r.status } : {}) })),
  };
}

export interface NewRecord {
  id: string;
  name?: string;
  /** An agent name or `cos`. */
  owner: string;
  status: Exclude<RecordStatus, 'removed'>;
  when?: string;
  timezone: string;
  /** Undefined: not known. */
  connectors?: string[];
  approved: string;
  instructions: string;
  /** Undefined: added from a task that was there already, which states nothing. */
  approval?: string;
  never?: string;
  ifUnsure?: string;
  reads?: string;
  updates?: string;
  knows?: 'instructions' | 'org';
}

const APPROVAL_ADDED = 'added in the app';
/** `approval` of a task approved on a summary of the app. */
export const APPROVAL_IN_APP = 'approved in the app';
const connectorsValue = (c: string[] | undefined): string | string[] => (c === undefined ? 'not known' : c.length === 0 ? 'none' : c);

/** The file name of a new record, without `.md`: from the task's name, never one that is taken (whatever its case). */
export function freeSlug(hq: string, name: string | undefined): string | null {
  const dir = recordFolder(hq);
  if (dir === null) return null;
  let taken: Set<string>;
  try {
    taken = new Set(['readme.md', ...(dir === 'none' ? [] : fs.readdirSync(dir).map((n) => n.toLowerCase()))]);
  } catch {
    return null;
  }
  const plain =
    (name ?? '')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      .slice(0, MAX_SLUG)
      .replace(/-+$/, '') || 'task';
  const base = RESERVED.test(plain) ? `${plain}-task` : plain;
  let slug = base;
  for (let n = 2; taken.has(`${slug}.md`); n++) slug = `${base}-${n}`;
  return slug;
}

/** The text of a new record. */
export function recordText(input: NewRecord): string {
  const title = input.name ?? UNNAMED;
  const doc = new Document({
    schema: RECORD_SCHEMA,
    title,
    task_id: input.id,
    owner: input.owner,
    status: input.status,
    when: input.when ?? NOT_STATED,
    timezone: input.timezone,
    reads: input.reads ?? NOT_STATED,
    updates: input.updates ?? NOT_STATED,
    never: input.never ?? NOT_STATED,
    if_unsure: input.ifUnsure ?? NOT_STATED,
    knows: input.knows ?? 'instructions',
    connectors: connectorsValue(input.connectors),
    approved: input.approved,
    approval: input.approval ?? APPROVAL_ADDED,
    instructions_version: 1,
    last_recorded_run: 'none',
  });
  (doc.get('status', true) as Scalar).type = 'QUOTE_DOUBLE';
  return `---\n${doc.toString({ lineWidth: 0 })}---\n\n# ${title}\n\n## Instructions\n\n${input.instructions.trim()}\n\n## Results\n`;
}

/** Whether the app can read back a record of this text. */
export const fitsRecord = (text: string): boolean => Buffer.byteLength(text) <= MAX_RECORD_BYTES;

/** Writes the record of a task; its slug, or null. Never overwrites. */
export function writeNewRecord(hq: string, input: NewRecord): string | null {
  const slug = freeSlug(hq, input.name);
  const text = recordText(input);
  if (slug === null || !fitsRecord(text)) return null;
  const rel = [...RECORD_DIR, `${slug}.md`];
  const target = resolveHqPath(hq, rel, false);
  return target && !target.exists && writeHqText(hq, rel, text) ? slug : null;
}

export interface RecordChange {
  /** The id the file must have. */
  id: string;
  /** Left as they are when undefined. */
  when?: string;
  timezone?: string;
  connectors?: string[];
  knows?: 'instructions' | 'org';
  name?: string;
  owner?: string;
  reads?: string;
  updates?: string;
  never?: string;
  ifUnsure?: string;
  approved: string;
  approval: string;
  instructions: string;
}

const VALUE_KEYS = [['name', 'title'], ['owner', 'owner'], ['reads', 'reads'], ['updates', 'updates'], ['never', 'never'], ['ifUnsure', 'if_unsure']] as const;

/** The line ending of a record, by its first line. */
const eolOf = (text: string): '\n' | '\r\n' => (/^[^\n]*\r\n/.test(text) ? '\r\n' : '\n');
const withEol = (text: string, eol: string): string => text.replace(/\r?\n/g, eol);

/**
 * Puts an approved change in a record, leaving everything else as written. A withdrawn approval stays withdrawn: only a new
 * approval of the whole task (`setRecordState`) takes its place. False when the file is not the one expected or cannot be written. */
export function updateRecord(hq: string, slug: string, change: RecordChange): boolean {
  try {
    const rel = [...RECORD_DIR, `${slug}.md`];
    const read = readHqText(hq, rel, MAX_RECORD_BYTES);
    if (read.kind !== 'ok') return false;
    const now = parseRecord(slug, read.text);
    const parts = split(read.text);
    const at = parts && section(parts.body);
    if (!now || !parts || !at || now.id !== change.id || now.status === 'removed') return false;
    const doc = parseDocument(withEol(parts.front, '\n'), { logLevel: 'error' });
    if (doc.errors.length > 0) return false;
    if (change.when !== undefined) doc.set('when', change.when);
    if (change.timezone !== undefined) doc.set('timezone', change.timezone);
    if (change.connectors !== undefined) doc.set('connectors', doc.createNode(connectorsValue(change.connectors)));
    if (change.knows !== undefined) doc.set('knows', change.knows);
    const values = VALUE_KEYS.filter(([field]) => change[field] !== undefined);
    for (const [field, key] of values) doc.set(key, change[field]);
    if (now.withdrawn === undefined) {
      doc.set('approved', change.approved);
      doc.set('approval', change.approval);
    }
    const eol = eolOf(read.text);
    let body = parts.body;
    const text = change.instructions.trim();
    if (cleanInstructions(text) !== now.instructions) {
      doc.set('instructions_version', now.version + 1);
      // In a CRLF body the heading's match ends after its \r.
      const head = body.slice(0, at.from);
      body = `${eol === '\r\n' ? head.replace(/\r$/, '') : head}${withEol(`\n\n${text}\n\n`, eol)}${at.results ? body.slice(at.to) : withEol('## Results\n', eol)}`;
    }
    const next = withEol(`---\n${doc.toString({ lineWidth: 0 })}---\n`, eol) + body;
    // A value that would not read back as given refuses the whole write.
    const written = parseRecord(slug, next);
    if (!written || values.some(([field]) => (written[field] ?? (field === 'name' ? undefined : '')) !== change[field])) return false;
    return fitsRecord(next) && writeHqText(hq, rel, next);
  } catch {
    return false;
  }
}

/** What the app's own actions change in a record: its state, its time and its approval. Also of a removed one. */
export function setRecordState(hq: string, slug: string, change: { id: string; status?: RecordStatus; when?: string; timezone?: string; approved?: string; approval?: string }): boolean {
  try {
    const rel = [...RECORD_DIR, `${slug}.md`];
    const read = readHqText(hq, rel, MAX_RECORD_BYTES);
    if (read.kind !== 'ok') return false;
    const now = parseRecord(slug, read.text);
    const parts = split(read.text);
    if (!now || !parts || now.id !== change.id) return false;
    const doc = parseDocument(withEol(parts.front, '\n'), { logLevel: 'error' });
    if (doc.errors.length > 0) return false;
    if (change.status !== undefined) {
      const status = doc.createNode(change.status) as Scalar;
      // Unquoted, `on` reads as true in older YAML.
      if (change.status === 'on') status.type = 'QUOTE_DOUBLE';
      doc.set('status', status);
    }
    if (change.when !== undefined) doc.set('when', change.when);
    if (change.timezone !== undefined) doc.set('timezone', change.timezone);
    if (change.approved !== undefined) doc.set('approved', change.approved);
    if (change.approval !== undefined) doc.set('approval', change.approval);
    const next = withEol(`---\n${doc.toString({ lineWidth: 0 })}---\n`, eolOf(read.text)) + parts.body;
    return fitsRecord(next) && writeHqText(hq, rel, next);
  } catch {
    return false;
  }
}

export interface NewResults {
  /** The id the record must have. */
  id: string;
  /** The runs to add, oldest first, each with its line. */
  runs: ReadonlyArray<{ run: { session: string; url?: string; startedAt: string }; line: string }>;
  /** The one-time task has ended and these hold its last run. */
  ended?: boolean;
}

/**
 * The record with these runs at the top of its results, newest first, and everything else as written; a run it holds already
 * is not added. Null when it is not the record expected.
 */
export function withResults(slug: string, text: string, change: NewResults): string | null {
  const now = parseRecord(slug, text);
  const parts = split(text);
  const at = parts && section(parts.body);
  if (!now || !parts || !at || now.id !== change.id || now.status === 'removed') return null;
  const fresh = change.runs.filter(({ run }) => !recorded(now, run)).reverse();
  if (fresh.length === 0 && !(change.ended && now.status !== 'ended')) return text;
  const eol = eolOf(text);
  let front = text.slice(0, text.length - parts.body.length);
  const set = (key: string, value: string): void => {
    const line = new RegExp(`^${key}:[^\\r\\n]*`, 'm');
    front = line.test(front) ? front.replace(line, () => `${key}: ${value}`) : front.replace(/(\r?\n)---[ \t]*(\r?\n)?$/, (end) => `${eol}${key}: ${value}${end}`);
  };
  let body = parts.body;
  if (fresh.length > 0) {
    const newest = fresh[0].run.session;
    set('last_recorded_run', /^[A-Za-z][A-Za-z0-9._-]*$/.test(newest) ? newest : JSON.stringify(newest));
    const head = body.slice(0, at.to);
    const rest = at.results ? body.slice(at.to) : `## Results${eol}`;
    const lines = rest.split(/(?<=\n)/);
    const heading = lines.shift()!.replace(/\r?\n$/, '');
    while (lines.length > 0 && !lines[0].trim()) lines.shift();
    let count = fresh.length;
    const kept = lines.filter((l) => !l.startsWith('- ') || ++count <= MAX_RESULT_LINES);
    const added = fresh.slice(0, MAX_RESULT_LINES).map((r) => `${r.line}${eol}`);
    const before = at.results || head.endsWith('\n') ? head : `${head}${eol}${eol}`;
    body = `${before}${heading}${eol}${eol}${added.join('')}${kept.join('')}`;
  }
  if (change.ended) set('status', 'ended');
  const next = front + body;
  const read = parseRecord(slug, next);
  return read && read.id === change.id && fitsRecord(next) && (!change.ended || read.status === 'ended') ? next : null;
}
