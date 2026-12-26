// The raw result text of a `RemoteTrigger` `list` or `get` as typed data (runs and their logs: `run-log.ts`). Pure: no I/O.
// The exact JSON shape is not documented: the plausible forms are accepted, unknown fields are ignored, a missing fact stays
// undefined, and an answer that cannot be read is a failure, never an empty list.
import { isDeepStrictEqual } from 'node:util';
import { line, MAX_INSTRUCTIONS, moment, multilineShown, repositoryName } from '../../shared/remote-trigger';
import type { ScheduledRun, ScheduledTask } from '../../shared/scheduled';
import { taskIdOfLink } from '../../shared/scheduled-rules';
import { isRef, type ConnectorRef, type TaskConnections } from './connectors';
import { blockedToolsOf, fingerprint } from './store';

const MAX_NAME = 200;
const MAX_ID = 100;
const MAX_WORD = 100;
const MAX_ITEM = 200;
const MAX_ITEMS = 50;
const MAX_URL = 500;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const oneLine = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? line(v, max).text || undefined : undefined);
/** An id as it can be sent back: anything else is not an id. */
export const isTaskId = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_ID && /^[A-Za-z0-9_.:-]+$/.test(v);
/** A date and time with its zone, kept as written. */
export const time = (v: unknown): string | undefined => (typeof v === 'string' && moment(v) ? v.trim() : undefined);
const first = <T>(...values: Array<T | undefined>): T | undefined => values.find((v) => v !== undefined);

/** Only an https address on claude.ai. */
export function claudeUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > MAX_URL) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname === 'claude.ai' && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function lastRun(task: Obj): ScheduledRun | undefined {
  const run = obj(task.last_run);
  const out: ScheduledRun = {
    startedAt: first(time(run.started_at), time(run.start), time(run.fired_at), time(task.last_run_at), time(task.last_fired_at)),
    finishedAt: first(time(run.finished_at), time(run.finish), time(run.ended_at)),
    status: first(oneLine(run.status, MAX_WORD), oneLine(task.last_run_status, MAX_WORD)),
    url: first(claudeUrl(run.url), claudeUrl(run.session_url)),
  };
  return Object.values(out).some((v) => v !== undefined) ? out : undefined;
}

function connectorNames(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.slice(0, MAX_ITEMS).map((entry) => {
    const c = obj(entry);
    let host: string | undefined;
    try {
      host = typeof c.url === 'string' ? new URL(c.url).host || undefined : undefined;
    } catch {
      host = undefined;
    }
    // Never dropped: a connector with nothing readable keeps its place, with an empty name.
    return first(oneLine(entry, MAX_ITEM), oneLine(c.name, MAX_ITEM), oneLine(host, MAX_ITEM), oneLine(c.connector_uuid, MAX_ITEM)) ?? '';
  });
}

/** A fingerprint of names with addresses and uuids, so that one connector swapped for another under its name shows. None is kept. */
function connectorsHash(v: unknown): string | undefined {
  // Past the cap, only a part would be compared.
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_ITEMS) return undefined;
  const given = (a: unknown): string | null => (typeof a === 'string' && a ? a : null);
  const entries = v.map((entry) => {
    const c = obj(entry);
    const [url, uuid] = [given(c.url), given(c.connector_uuid)];
    return url === null && uuid === null ? undefined : JSON.stringify([typeof c.name === 'string' ? c.name : '', url, uuid]);
  });
  // One entry with no address: nothing to compare.
  return entries.includes(undefined) ? undefined : fingerprint(entries.sort().join('\n'));
}

function repositoriesOf(context: Obj): string[] | undefined {
  const { sources } = context;
  if (sources === undefined || sources === null) return undefined;
  // Never dropped: what cannot be read, the whole of it or one entry, keeps its place, with an empty name.
  if (!Array.isArray(sources)) return [''];
  return sources.slice(0, MAX_ITEMS).map((s) => {
    const { url } = obj(obj(s).git_repository);
    return typeof url === 'string' ? line(repositoryName(url.trim()), MAX_ITEM).text : '';
  });
}

/** The text as shown, and the fingerprint of the whole text as it came: a change that does not show still counts. */
function instructionsOf(task: Obj, ccr: Obj): { text: string; cut: boolean; hash: string } | undefined {
  const parts: string[] = [];
  for (const event of arr(ccr.events)) {
    const content = obj(obj(obj(event).data).message).content;
    if (typeof content === 'string') parts.push(content);
    else for (const block of arr(content)) if (obj(block).type === 'text' && typeof obj(block).text === 'string') parts.push(obj(block).text as string);
  }
  const plain = [task.instructions, task.prompt].find((v): v is string => typeof v === 'string');
  if (parts.length === 0 && plain !== undefined) parts.push(plain);
  if (parts.length === 0) return undefined;
  const whole = parts.join('\n\n');
  return { ...multilineShown(whole, MAX_INSTRUCTIONS), hash: fingerprint(whole) };
}

/** What a new task takes from an existing one. Kept in memory only. */
export interface RunSettings {
  environment: string;
  model?: string;
}

const ENVIRONMENT = /^[A-Za-z0-9_.:-]{1,200}$/;
const MODEL = /^[A-Za-z0-9_.:\-[\]]{1,200}$/;
export const isEnvironment = (v: unknown): v is string => typeof v === 'string' && ENVIRONMENT.test(v);
export const isModel = (v: unknown): v is string => typeof v === 'string' && MODEL.test(v);

function runSettings(v: Obj): RunSettings | null {
  const ccr = obj(obj(v.job_config).ccr);
  const { model } = obj(ccr.session_context);
  if (!isEnvironment(ccr.environment_id)) return null;
  return { environment: ccr.environment_id, ...(isModel(model) ? { model } : {}) };
}

/** One task, or null when it has no usable id. */
function taskOf(v: unknown): ScheduledTask | null {
  if (!isObj(v)) return null;
  const id = first(v.id, v.trigger_id);
  if (!isTaskId(id)) return null;
  const schedule = obj(v.schedule);
  const ccr = obj(obj(v.job_config).ccr);
  const context = obj(ccr.session_context);
  const instructions = instructionsOf(v, ccr);
  const enabled = typeof v.enabled === 'boolean' ? v.enabled : undefined;
  // One list for both facts: neither place hides the connectors of the other.
  const connections = [v.mcp_connections, ccr.mcp_connections];
  const filled = connections.filter((c): c is unknown[] => Array.isArray(c) && c.length > 0);
  const connected = filled.length > 1 && !isDeepStrictEqual(filled[0], filled[1]) ? filled.flat(1) : (filled[0] ?? connections.find(Array.isArray));
  const out: ScheduledTask = {
    id,
    name: oneLine(v.name, MAX_NAME),
    instructions: instructions?.text,
    instructionsCut: instructions?.cut || undefined,
    instructionsHash: instructions?.hash,
    cron: first(oneLine(v.cron_expression, MAX_ITEM), oneLine(schedule.cron_expression, MAX_ITEM)),
    once: first(time(v.run_once_at), time(schedule.run_once_at)),
    enabled,
    // A task that is off can still carry a next time: it will not run then.
    nextRun: enabled === true ? time(v.next_run_at) : undefined,
    lastRun: lastRun(v),
    connectors: connectorNames(connected),
    connectorsHash: connectorsHash(connected),
    repositories: repositoriesOf(context),
    blockedTools: blockedToolsOf(context.disallowed_tools),
    endedReason: oneLine(v.ended_reason, MAX_WORD),
    kind: oneLine(v.created_kind, MAX_WORD),
  };
  for (const k of Object.keys(out) as Array<keyof ScheduledTask>) if (out[k] === undefined) delete out[k];
  return out;
}

/** The connectors of a task, from both places; undefined when it says nothing about them. */
function connectionsOf(task: Obj): TaskConnections | undefined {
  const given = [task.mcp_connections, obj(obj(task.job_config).ccr).mcp_connections].filter((v) => v !== undefined && v !== null);
  if (given.length === 0) return undefined;
  const out: TaskConnections = { refs: [], other: [] };
  for (const list of given) {
    if (!Array.isArray(list)) {
      out.unread = true;
      continue;
    }
    for (const entry of list) {
      const c = obj(entry);
      const ref = { uuid: c.connector_uuid, name: c.name, url: c.url };
      if (isRef(ref)) out.refs.push(ref as ConnectorRef);
      else {
        const name = first(oneLine(entry, MAX_ITEM), oneLine(c.name, MAX_ITEM), oneLine(c.connector_uuid, MAX_ITEM));
        if (name === undefined) out.unread = true;
        else out.other.push(name);
      }
    }
  }
  return out;
}

/** The end (exclusive) of the object or array that starts at `from`, or -1 when it never closes. */
function closing(text: string, from: number): number {
  let depth = 0;
  let inString = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i + 1;
  }
  return -1;
}

/** The HTTP status of a leading status line (`HTTP 200`), or null. */
export function statusOf(raw: string): number | null {
  const m = /^\s*HTTP(?:\/[\d.]+)?\s+(\d{3})\b/.exec(raw);
  return m ? Number(m[1]) : null;
}

/** The JSON at the start of the answer (after an optional status line) and the text after it; null when there is none. */
export function body(raw: string): { value: unknown; after: string } | null {
  const status = statusOf(raw);
  if (status !== null && (status < 200 || status > 299)) return null;
  const text = (status === null ? raw : raw.replace(/^\s*HTTP[^\n]*\n?/, '')).trim();
  // Never searched for further in: an inner object of a cut answer must not pass for the answer.
  if (!text.startsWith('{') && !text.startsWith('[')) return null;
  const end = closing(text, 0);
  if (end < 0) return null;
  try {
    return { value: JSON.parse(text.slice(0, end)), after: text.slice(end) };
  } catch {
    return null;
  }
}

export interface Page {
  tasks: ScheduledTask[];
  /** By task id; none for a task that does not say its environment. */
  settings: Map<string, RunSettings>;
  /** By task id; none for a task that says nothing about connectors. */
  connections: Map<string, TaskConnections>;
  unreadable: number;
  /** The cursor of the next page, as given. */
  nextCursor?: string;
  /** There is a later page, whether or not a cursor for it was given. */
  more: boolean;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: 'badOutput' };
const BAD = { ok: false, reason: 'badOutput' } as const;

export function parseList(raw: string): Parsed<Page> {
  const read = body(raw);
  if (!read) return BAD;
  const o = obj(read.value);
  // An error object is not a list, whatever else it holds.
  if ((o.error !== undefined && o.error !== null) || o.type === 'error') return BAD;
  const entries = [read.value, o.data, o.triggers].find((v): v is unknown[] => Array.isArray(v));
  if (!entries) return BAD;
  const tasks: ScheduledTask[] = [];
  const settings = new Map<string, RunSettings>();
  const connections = new Map<string, TaskConnections>();
  let unreadable = 0;
  for (const e of entries) {
    const task = taskOf(e);
    if (!task) {
      unreadable++;
      continue;
    }
    tasks.push(task);
    const run = runSettings(obj(e));
    if (run) settings.set(task.id, run);
    const connected = connectionsOf(obj(e));
    if (connected) connections.set(task.id, connected);
  }
  if (entries.length > 0 && tasks.length === 0) return BAD;
  const nextCursor = typeof o.next_cursor === 'string' && o.next_cursor ? o.next_cursor : undefined;
  // Claude Code adds a line after the body when the list continues.
  // A cursor of a shape that cannot be sent back still says the list goes on.
  const more = (o.next_cursor !== undefined && o.next_cursor !== null && o.next_cursor !== '') || o.has_more === true || /next_cursor as cursor/.test(read.after);
  return { ok: true, value: { tasks, settings, connections, unreadable, ...(nextCursor ? { nextCursor } : {}), more } };
}

/** The task object of an answer about one task. */
function taskObject(raw: string): Obj | null {
  const read = body(raw);
  if (!read || !isObj(read.value)) return null;
  const o = read.value;
  return [o.trigger, o.data].find(isObj) ?? o;
}

/** The task of a `get`; an answer about another task is not an answer. */
export function parseTask(raw: string, id: string): Parsed<ScheduledTask> {
  const o = taskObject(raw);
  const task = o && taskOf(o);
  return task && task.id === id ? { ok: true, value: task } : BAD;
}

/** The run settings in the answer of a `get` of `id`. */
export function settingsOf(raw: string, id: string): RunSettings | null {
  const o = taskObject(raw);
  return o && first(o.id, o.trigger_id) === id ? runSettings(o) : null;
}

/** The connectors in the answer of a `get` of `id`. */
export function connectionsIn(raw: string, id: string): TaskConnections | null {
  const o = taskObject(raw);
  return (o && first(o.id, o.trigger_id) === id && connectionsOf(o)) || null;
}

/** Whether the connectors of the answer are only inside its `job_config`: a new `job_config` would lose them. */
export function onlyNestedConnections(raw: string, id: string): boolean {
  const o = taskObject(raw);
  if (!o || first(o.id, o.trigger_id) !== id) return false;
  return arr(obj(obj(o.job_config).ccr).mcp_connections).length > 0 && arr(o.mcp_connections).length === 0;
}

/** The id of the task a `create` made: of the task in the answer, else the one id its claude.ai links name. */
export function createdId(raw: string): string | null {
  const o = taskObject(raw);
  const id = o && first(o.id, o.trigger_id);
  if (isTaskId(id)) return id;
  const linked = new Set((raw.match(/https:\/\/claude\.ai\/[^\s"'<>()[\]\\`]+/g) ?? []).map((link) => taskIdOfLink(link.replace(/[.,;:!?]+$/, ''))).filter((v): v is string => v !== null));
  return linked.size === 1 ? [...linked][0] : null;
}
