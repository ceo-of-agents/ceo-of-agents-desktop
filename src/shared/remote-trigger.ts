// Claude Code's `RemoteTrigger` tool (the user's cloud scheduled tasks), read into display facts for the permission card. Pure: no I/O.
// Input: `{ action, trigger_id?, body? }`; `body` is an object or a JSON string. All of it is written by a model: every value is
// cleaned and capped here, and whatever is not understood is listed in `unread` so the card says so instead of hiding it.
import { formatDateLongTime, formatTime, formatWeekday } from './format';
import { REMOTE_TRIGGER } from './remote-trigger-name';
import { intlLocale, t } from './strings';

export { REMOTE_TRIGGER };

export const TASK_ACTIONS = ['list', 'get', 'create', 'update', 'run', 'list_runs', 'get_run_log'] as const;
export type TaskAction = (typeof TASK_ACTIONS)[number] | 'unknown';

/** A model-written value, cleaned; `cut` when it was longer than the cap. */
export interface Shown {
  text: string;
  cut: boolean;
}

export interface ShownList {
  items: Shown[];
  /** Entries past the cap, not listed. */
  more: number;
}

export type Connectors =
  | { kind: 'names'; names: ShownList }
  | { kind: 'none' }
  | { kind: 'all' }
  | { kind: 'unchanged' }
  | { kind: 'unclear'; names?: ShownList };

export interface TaskFacts {
  action: TaskAction;
  taskId?: Shown;
  name?: Shown;
  /** A single run: `at` is null when the text is not a date with a time zone. */
  once?: { at: Date | null; raw: Shown };
  /** A repeating run: the expression as written. */
  repeat?: Shown;
  enabled?: boolean;
  connectors?: Connectors;
  repositories?: ShownList;
  model?: Shown;
  environment?: Shown;
  allowedTools?: ShownList;
  blockedTools?: ShownList;
  instructions?: Shown;
  /** Names of the parts of the request the app cannot read or cannot make sense of. */
  unread: string[];
  /** The whole request as indented JSON; invisible characters are written out as escapes. */
  raw: Shown;
}

const PRODUCT_SURFACE = 'PRODUCT_SURFACE_CODE_REMOTE';

const MAX_NAME = 200;
const MAX_ID = 100;
const MAX_ITEM = 200;
const MAX_ITEMS = 50;
const MAX_FIELD = 60;
const MAX_FIELDS = 20;
export const MAX_INSTRUCTIONS = 100_000;
const MAX_RAW = 200_000;

// Control and format characters (bidirectional overrides, zero-width marks, tag characters). The two joiners stay: scripts and emoji need them.
const HIDDEN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}]/gu;

/** Whether a text holds a character that would not be seen. */
export const hasHidden = (s: string): boolean => s.search(HIDDEN) !== -1;

function capped(s: string, max: number): Shown {
  if (s.length <= max) return { text: s, cut: false };
  // Never end on half of a surrogate pair.
  return { text: s.slice(0, max).replace(/[\uD800-\uDBFF]$/, ''), cut: true };
}

/** A one-line value: newlines and runs of space collapse to one space. */
export function line(s: string, max: number): Shown {
  return capped(s.replace(/\s+/g, ' ').replace(HIDDEN, '').trim(), max);
}

const newlines = (s: string): string => s.replace(/\r\n?|\u2028|\u2029/g, '\n');

/** Hidden characters written out as `\u{..}` escapes, so that nothing passes unseen; the ones in `keep` stay. */
const escaped = (s: string, keep: string): string => s.replace(HIDDEN, (c) => (keep.includes(c) ? c : `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`));

export function multiline(s: string, max: number): Shown {
  const clean = newlines(s).replace(HIDDEN, (c) => (c === '\n' || c === '\t' ? c : ''));
  return capped(clean, max);
}

/** As `multiline`, with the hidden characters shown instead of dropped. */
export const multilineShown = (s: string, max: number): Shown => capped(escaped(newlines(s), '\n\t'), max);

function rawJson(input: unknown): Shown {
  let json = '';
  try {
    json = JSON.stringify(input, null, 2) ?? '';
  } catch {
    json = '';
  }
  return capped(escaped(json, '\n'), MAX_RAW);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Obj, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

function list(values: string[]): ShownList {
  return { items: values.slice(0, MAX_ITEMS).map((v) => line(v, MAX_ITEM)), more: Math.max(0, values.length - MAX_ITEMS) };
}

class Reader {
  private readonly found = new Set<string>();

  miss(path: string): void {
    this.found.add(line(path, MAX_FIELD).text || '?');
  }

  /** The object at `path`, after noting every key outside `known`. Anything else than an object is noted as `path` itself. */
  object(v: unknown, path: string, known: readonly string[]): Obj | null {
    if (!isObj(v)) {
      this.miss(path);
      return null;
    }
    for (const k of Object.keys(v)) if (!known.includes(k)) this.miss(path ? `${path}.${k}` : k);
    return v;
  }

  string(o: Obj, key: string, path: string): string | undefined {
    if (!has(o, key)) return undefined;
    const v = o[key];
    if (typeof v === 'string') return v;
    this.miss(path);
    return undefined;
  }

  strings(o: Obj, key: string, path: string): string[] | undefined {
    if (!has(o, key)) return undefined;
    const v = o[key];
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
    this.miss(path);
    return undefined;
  }

  list(): string[] {
    const all = [...this.found];
    return all.length > MAX_FIELDS ? [...all.slice(0, MAX_FIELDS), t('task.more', { count: all.length - MAX_FIELDS })] : all;
  }
}

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function connectorName(r: Reader, entry: unknown): string {
  if (typeof entry === 'string') {
    r.miss('mcp_connections');
    return entry;
  }
  const c = r.object(entry, 'mcp_connections', ['name', 'url', 'connector_uuid']);
  if (!c) return t('task.connectors.unnamed');
  const name = r.string(c, 'name', 'mcp_connections.name');
  const url = r.string(c, 'url', 'mcp_connections.url');
  const at = url ? host(url) : '';
  if (url && !at) r.miss('mcp_connections.url');
  // The address is what gets connected, whatever the name says: both show.
  if (name?.trim()) return at ? `${name} (${at})` : name;
  r.miss('mcp_connections.name');
  return at || (typeof c.connector_uuid === 'string' && c.connector_uuid) || t('task.connectors.unnamed');
}

function connectors(r: Reader, body: Obj, create: boolean): Connectors {
  const given = has(body, 'mcp_connections') ? body.mcp_connections : undefined;
  const clear = has(body, 'clear_mcp_connections') ? body.clear_mcp_connections : undefined;
  if (given !== undefined && given !== null && !Array.isArray(given)) r.miss('mcp_connections');
  if (clear !== undefined && typeof clear !== 'boolean') r.miss('clear_mcp_connections');
  const names = Array.isArray(given) && given.length > 0 ? list(given.map((e) => connectorName(r, e))) : undefined;
  if (names && clear === true) {
    r.miss('mcp_connections');
    r.miss('clear_mcp_connections');
    return { kind: 'unclear', names };
  }
  if (names) return { kind: 'names', names };
  if (clear === true) return { kind: 'none' };
  // On a new task, naming none attaches every connector of the account: also when what is there cannot be read.
  if (create) return { kind: 'all' };
  const odd = (given !== undefined && given !== null) || (clear !== undefined && clear !== false);
  if (!odd) return { kind: 'unchanged' };
  r.miss(given !== undefined && given !== null ? 'mcp_connections' : 'clear_mcp_connections');
  return { kind: 'unclear' };
}

/** `owner/name` for github.com; other hosts are named, so a look-alike never reads as GitHub. */
function repository(r: Reader, url: string): string {
  const scp = /^(?:[\w.-]+@)([\w.-]+):(?!\/)(.+)$/.exec(url.trim());
  let parsed: URL;
  try {
    parsed = new URL(scp ? `ssh://${scp[1]}/${scp[2]}` : url.trim());
  } catch {
    r.miss('sources.git_repository.url');
    return url;
  }
  const path = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  if (!parsed.host || !path) {
    r.miss('sources.git_repository.url');
    return url;
  }
  if (parsed.search || parsed.hash || parsed.password) r.miss('sources.git_repository.url');
  return parsed.host === 'github.com' && path.split('/').length === 2 ? path : `${parsed.host}/${path}`;
}

/** The repository of a clone address as the app names it (see `repository`), for readers that report nothing unread. */
export const repositoryName = (url: string): string => repository(new Reader(), url);

function repositories(r: Reader, context: Obj): ShownList | undefined {
  if (!has(context, 'sources')) return undefined;
  const sources = context.sources;
  if (!Array.isArray(sources)) {
    r.miss('sources');
    return undefined;
  }
  const out: string[] = [];
  for (const s of sources) {
    const source = r.object(s, 'sources', ['git_repository']);
    if (!source) continue;
    const repo = r.object(source.git_repository, 'sources.git_repository', ['url']);
    if (!repo) continue;
    const url = r.string(repo, 'url', 'sources.git_repository.url');
    if (url === undefined) r.miss('sources.git_repository.url');
    else out.push(repository(r, url));
  }
  return list(out);
}

/** The text of every event's message. The wrapper fields are accepted only with the values a plain user message has. */
function instructions(r: Reader, ccr: Obj): Shown | undefined {
  if (!has(ccr, 'events')) return undefined;
  const events = ccr.events;
  if (!Array.isArray(events)) {
    r.miss('events');
    return undefined;
  }
  const parts: string[] = [];
  for (const e of events) {
    const event = r.object(e, 'events', ['data']);
    if (!event) continue;
    const data = r.object(event.data, 'events.data', ['message', 'uuid', 'session_id', 'type', 'parent_tool_use_id']);
    if (!data) continue;
    if (has(data, 'uuid') && typeof data.uuid !== 'string') r.miss('events.data.uuid');
    if (has(data, 'session_id') && data.session_id !== '') r.miss('events.data.session_id');
    if (has(data, 'type') && data.type !== 'user') r.miss('events.data.type');
    if (has(data, 'parent_tool_use_id') && data.parent_tool_use_id !== null) r.miss('events.data.parent_tool_use_id');
    const message = r.object(data.message, 'events.data.message', ['content', 'role']);
    if (!message) continue;
    if (has(message, 'role') && message.role !== 'user') r.miss('events.data.message.role');
    const content = message.content;
    if (typeof content === 'string') parts.push(content);
    else if (Array.isArray(content)) {
      for (const block of content) {
        const b = r.object(block, 'events.data.message.content', ['type', 'text']);
        if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text);
        else if (b) r.miss('events.data.message.content');
      }
    } else r.miss('events.data.message.content');
  }
  return parts.length > 0 ? multiline(parts.join('\n\n'), MAX_INSTRUCTIONS) : undefined;
}

/** A date and time with its zone (RFC 3339), or null. A day that does not exist is not rolled over to the next month. */
export function moment(raw: string): Date | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)[Tt ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)$/.exec(raw.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  const at = new Date(raw.trim().replace(' ', 'T').toUpperCase());
  return Number.isNaN(at.getTime()) ? null : at;
}

function readBody(r: Reader, facts: TaskFacts, raw: unknown): void {
  const create = facts.action === 'create';
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
  }
  if (raw !== undefined && !isObj(value)) {
    r.miss('body');
    facts.connectors = { kind: 'unclear' };
    return;
  }
  const body = r.object(value ?? {}, '', ['name', 'cron_expression', 'run_once_at', 'enabled', 'mcp_connections', 'clear_mcp_connections', 'job_config']) as Obj;
  const name = r.string(body, 'name', 'name');
  if (name !== undefined) facts.name = line(name, MAX_NAME);
  const once = r.string(body, 'run_once_at', 'run_once_at');
  if (once !== undefined) {
    facts.once = { at: moment(once), raw: line(once, MAX_ITEM) };
    if (!facts.once.at) r.miss('run_once_at');
  }
  const cron = r.string(body, 'cron_expression', 'cron_expression');
  if (cron !== undefined) facts.repeat = line(cron, MAX_ITEM);
  if (once !== undefined && cron !== undefined) {
    r.miss('run_once_at');
    r.miss('cron_expression');
  }
  if (has(body, 'enabled')) {
    if (typeof body.enabled === 'boolean') facts.enabled = body.enabled;
    else r.miss('enabled');
  }
  facts.connectors = connectors(r, body, create);

  const job = has(body, 'job_config') ? r.object(body.job_config, 'job_config', ['ccr']) : null;
  const ccr = job && has(job, 'ccr') ? r.object(job.ccr, 'job_config.ccr', ['environment_id', 'product_surface', 'session_context', 'events']) : null;
  if (ccr) {
    // The standard request names the product: only that value goes unsaid.
    if (has(ccr, 'product_surface') && ccr.product_surface !== PRODUCT_SURFACE) r.miss('job_config.ccr.product_surface');
    const env = r.string(ccr, 'environment_id', 'environment_id');
    if (env !== undefined) facts.environment = line(env, MAX_ID);
    const context = has(ccr, 'session_context') ? r.object(ccr.session_context, 'session_context', ['model', 'sources', 'allowed_tools', 'disallowed_tools']) : null;
    if (context) {
      const model = r.string(context, 'model', 'model');
      if (model !== undefined) facts.model = line(model, MAX_ID);
      const allowed = r.strings(context, 'allowed_tools', 'allowed_tools');
      if (allowed) facts.allowedTools = list(allowed);
      const blocked = r.strings(context, 'disallowed_tools', 'disallowed_tools');
      if (blocked) facts.blockedTools = list(blocked);
      facts.repositories = repositories(r, context);
    }
    facts.instructions = instructions(r, ccr);
  }
  // A new task with no repository says so; a change that names none has no row.
  if (create && !facts.repositories) facts.repositories = list([]);
}

export function parseRemoteTrigger(input: unknown): TaskFacts {
  const r = new Reader();
  const facts: TaskFacts = { action: 'unknown', unread: [], raw: rawJson(input) };
  if (!isObj(input)) r.miss('request');
  else {
    r.object(input, '', ['action', 'trigger_id', 'body']);
    const action = TASK_ACTIONS.find((a) => a === input.action);
    if (action) facts.action = action;
    else r.miss('action');
    const writes = action === 'create' || action === 'update';
    const onTask = !!action && action !== 'list' && action !== 'create';
    const id = r.string(input, 'trigger_id', 'trigger_id');
    if (id !== undefined && line(id, MAX_ID).text) facts.taskId = line(id, MAX_ID);
    // An id where none belongs, or none where one is needed.
    if ((onTask && !facts.taskId) || ((action === 'list' || action === 'create') && facts.taskId)) r.miss('trigger_id');
    if (writes) readBody(r, facts, input.body);
    else if (has(input, 'body') && !(isObj(input.body) && Object.keys(input.body).length === 0)) r.miss('body');
  }
  facts.unread = r.list();
  return facts;
}

export const withCut = (v: Shown): string => (v.cut ? `${v.text}… ${t('task.cut')}` : v.text);

export function actionSentence(action: TaskAction): string {
  return t(`task.action.${action}`);
}

/** One line for the request: what it does, and the task's name or id. */
export function remoteTriggerSummary(input: unknown): string {
  const f = parseRemoteTrigger(input);
  const what = actionSentence(f.action);
  const which = f.name?.text || f.taskId?.text;
  if (!which) return what;
  return t('task.summary', { what, which: which.length > 80 ? `${which.slice(0, 79)}…` : which });
}

const number = (s: string, max: number, min = 0): number | null => (/^\d{1,2}$/.test(s) && Number(s) >= min && Number(s) <= max ? Number(s) : null);
// 1 January 2023 was a Sunday.
const weekday = (d: number, locale: string): string => formatWeekday(new Date(2023, 0, 1 + d), locale);

/**
 * A repeating schedule in plain words, only for the few five-field shapes that read one way; null for anything else.
 * Clock times are the ones written in the expression: no time zone is claimed.
 */
export function plainSchedule(expression: string, locale: string = intlLocale()): string | null {
  const f = expression.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [min, hour, day, month, week] = f;
  if (month !== '*') return null;
  const restStar = day === '*' && week === '*';
  const everyMin = /^\*\/(\d{1,2})$/.exec(min);
  if (everyMin) {
    const n = Number(everyMin[1]);
    return hour === '*' && restStar && n > 1 && n < 60 && 60 % n === 0 ? t('task.when.everyMinutes', { count: n }) : null;
  }
  const m = number(min, 59);
  if (m === null) return null;
  if (hour === '*') return restStar ? t('task.when.hourly', { minute: m }) : null;
  const everyHour = /^\*\/(\d{1,2})$/.exec(hour);
  if (everyHour) {
    const n = Number(everyHour[1]);
    return restStar && n > 1 && n < 24 && 24 % n === 0 ? t('task.when.everyHours', { count: n, minute: m }) : null;
  }
  const h = number(hour, 23);
  if (h === null) return null;
  const time = formatTime(new Date(2023, 0, 1, h, m), locale);
  if (restStar) return t('task.when.daily', { time });
  if (week === '*') {
    const d = number(day, 31, 1);
    return d === null ? null : t('task.when.monthly', { day: d, time });
  }
  if (day !== '*') return null;
  if (week === '1-5') return t('task.when.weekdays', { first: weekday(1, locale), last: weekday(5, locale), time });
  const d = number(week, 7);
  return d === null ? null : t('task.when.weekly', { weekday: weekday(d % 7, locale), time });
}

/** The single run of a task in the user's own date and time. */
export function onceText(once: NonNullable<TaskFacts['once']>): string {
  return once.at ? t('task.when.once', { date: formatDateLongTime(once.at) }) : withCut(once.raw);
}
