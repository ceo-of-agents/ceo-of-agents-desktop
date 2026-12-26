// The permission card as data: what is asked (step 1), what "Always allow" would save (step 2) and the checks of an edited
// command. Pure: no I/O. Texts are string keys, so the renderer draws them with `t()`; what is shown as code went through `codeShown`.
// The words of step 2 come from the rule the app would save, never from the request.
import { ASK_USER_QUESTION } from './questions';
import { codeShown, commandParts, MAX_RULE_COMMAND } from './permission-text';
import { REMOTE_TRIGGER } from './remote-trigger-name';
import type { StringKey } from './strings';

/** What only main can compute about a request. */
export interface PermissionDetails {
  /** The path of a path tool, relative to the org's folder when inside it. */
  path?: string;
  /** The commands of a Bash line. */
  parts?: string[];
}

/** A string and its values; `codeVars` names the values the card shows in code type. */
export interface Sentence {
  key: StringKey;
  vars?: Record<string, string>;
  codeVars: string[];
}

export interface Ask {
  /** Null for `Artifact`, `RemoteTrigger` and `AskUserQuestion`: the card keeps the texts it has for them. */
  sentence: Sentence | null;
  /** The code block: a list for a command (one item per drawn line, to be joined with nothing), else one text. */
  code?: { text: string | string[]; label?: StringKey };
  /** Lines under the code block. */
  notes: StringKey[];
  /** The "In {path}" line of a search. */
  inText?: Sentence;
  /** Something is not shown whole: no "Always allow". */
  cut: boolean;
}

/** `start`: any command that starts with `text`; `exact`: only `text`. */
export interface RuleChoice {
  kind: 'start' | 'exact';
  text: string;
}

export interface SaveView {
  sentence: Sentence;
  code?: string;
  wider?: { key: StringKey; tone: 'plain' | 'warning' };
  /** Bash only: what the edit form starts from. */
  command?: RuleChoice;
}

/** A string key, with the values that are themselves labels (`labels[name]` is the key of the label). */
export interface LabelledText {
  key: StringKey;
  labels?: Record<string, StringKey>;
}

/** The last line of step 2. */
export const SCOPE_TEXT: LabelledText = { key: 'permission.scope', labels: { settings: 'sidebar.settings', permissions: 'settings.section.permissions' } };

const MAX_NAME = 200;
const PATH_SENTENCE: Record<string, StringKey> = {
  Edit: 'permission.ask.edit',
  MultiEdit: 'permission.ask.edit',
  Write: 'permission.ask.write',
  NotebookEdit: 'permission.ask.notebook',
  Read: 'permission.ask.read',
  NotebookRead: 'permission.ask.read',
  LS: 'permission.ask.list',
};
const SEARCH_SENTENCE: Record<string, StringKey> = { Grep: 'permission.ask.grep', Glob: 'permission.ask.glob' };
const LINE_BREAK = /[\r\n\u2028\u2029]/;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const filled = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const own = (table: Record<string, StringKey>, name: string): StringKey | undefined => (Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined);

/** The path a path tool works on, from the field that tool reads; undefined for any other tool or without one. */
export function requestPath(toolName: string, input: unknown): string | undefined {
  const i = obj(input);
  let keys: string[];
  if (toolName === 'Grep' || toolName === 'Glob' || toolName === 'LS') keys = ['path'];
  else if (toolName === 'NotebookEdit' || toolName === 'NotebookRead') keys = ['notebook_path', 'file_path', 'path'];
  else if (own(PATH_SENTENCE, toolName)) keys = ['file_path', 'notebook_path', 'path'];
  else return undefined;
  return keys.map((k) => filled(i[k])).find((v) => v !== null) ?? undefined;
}

/** A name inside a sentence, or null when it is too long or has a line break. */
function nameShown(name: string): string | null {
  if (LINE_BREAK.test(name)) return null;
  const shown = codeShown(name);
  return shown.cut || shown.text.length > MAX_NAME ? null : shown.text;
}

/** `mcp__<server>__<tool>`, split at the first `__` after `mcp__`. */
function connector(toolName: string): { server: string; tool: string } | null {
  if (!toolName.startsWith('mcp__')) return null;
  const rest = toolName.slice(5);
  const at = rest.indexOf('__');
  if (at <= 0 || at + 2 >= rest.length) return null;
  return { server: rest.slice(0, at), tool: rest.slice(at + 2) };
}

/** The value as indented JSON; undefined when there is nothing to show. */
function jsonBlock(value: unknown, label: StringKey): Pick<Ask, 'code' | 'cut'> {
  if (value === undefined || value === null) return { cut: false };
  let json: string | undefined;
  try {
    json = JSON.stringify(value, null, 2);
  } catch {
    return { cut: true };
  }
  if (json === undefined || json === '{}') return { cut: false };
  const shown = codeShown(json);
  return { code: { text: shown.text, label }, cut: shown.cut };
}

const sentence = (key: StringKey, vars?: Record<string, string>): Sentence => (vars ? { key, vars, codeVars: Object.keys(vars) } : { key, codeVars: [] });

/** A sentence over one text shown as code. */
function withText(key: StringKey, value: string, notes: StringKey[] = []): Ask {
  const shown = codeShown(value);
  return { sentence: sentence(key), code: { text: shown.text }, notes, cut: shown.cut };
}

function known(toolName: string, i: Obj, details: PermissionDetails | undefined, notes: StringKey[]): Ask | null {
  if (toolName === 'Bash' || toolName === 'PowerShell') {
    const command = filled(i.command);
    if (command === null) return null;
    const whole = codeShown(command);
    const shell = toolName === 'Bash' ? 'bash' : 'powershell';
    const text = whole.cut ? [whole.text] : commandParts(command, shell).map((p) => codeShown(p).text);
    return { sentence: sentence(shell === 'bash' ? 'permission.ask.bash' : 'permission.ask.powershell'), code: { text }, notes, cut: whole.cut };
  }
  const pathKey = own(PATH_SENTENCE, toolName);
  if (pathKey) {
    const path = requestPath(toolName, i);
    return path === undefined ? null : withText(pathKey, details?.path ?? path);
  }
  const searchKey = own(SEARCH_SENTENCE, toolName);
  if (searchKey) {
    const pattern = filled(i.pattern);
    if (pattern === null) return null;
    const ask = withText(searchKey, pattern);
    const path = details?.path ?? requestPath(toolName, i);
    if (path === undefined) return { ...ask, inText: sentence('permission.ask.inOrg') };
    const shown = codeShown(path);
    return { ...ask, inText: sentence('permission.ask.in', { path: shown.text }), cut: ask.cut || shown.cut };
  }
  if (toolName === 'WebFetch') {
    const url = filled(i.url);
    return url === null ? null : withText('permission.ask.web', url);
  }
  if (toolName === 'WebSearch') {
    const query = filled(i.query);
    return query === null ? null : withText('permission.ask.webSearch', query);
  }
  if (toolName === 'Skill') {
    const raw = filled(i.skill) ?? filled(i.name);
    const name = raw === null ? null : nameShown(raw);
    if (name === null) return null;
    const ask: Ask = { sentence: sentence('permission.ask.skill', { name }), notes: [], cut: false };
    if (typeof i.args !== 'string') return { ...ask, ...jsonBlock(i.args, 'permission.label.given') };
    if (!i.args) return ask;
    const args = codeShown(i.args);
    return { ...ask, code: { text: args.text, label: 'permission.label.given' }, cut: args.cut };
  }
  if (toolName === 'ExitPlanMode') {
    const plan = filled(i.plan);
    return plan === null ? null : withText('permission.ask.plan', plan);
  }
  return null;
}

/** Step 1: what is asked. */
export function askOf(request: { toolName: string; input: unknown; details?: PermissionDetails }): Ask {
  const { toolName, input, details } = request;
  if (toolName === 'Artifact' || toolName === REMOTE_TRIGGER || toolName === ASK_USER_QUESTION) return { sentence: null, notes: [], cut: false };
  const i = obj(input);
  const notes: StringKey[] = [];
  if (toolName === 'Bash' || toolName === 'PowerShell') {
    if (i.run_in_background === true) notes.push('permission.background');
    if (i.dangerouslyDisableSandbox === true) notes.push('permission.noSandbox');
  }
  const found = known(toolName, i, details, notes);
  if (found) return found;
  const mcp = connector(toolName);
  if (mcp) {
    const server = nameShown(mcp.server);
    const tool = nameShown(mcp.tool);
    if (server !== null && tool !== null) return { sentence: sentence('permission.ask.connector', { tool, server }), notes, ...jsonBlock(input, 'permission.label.sends') };
  }
  // Anything else. A tool name too long for a sentence is cut, and then the card says less than the request.
  let tool = nameShown(toolName);
  const nameCut = tool === null;
  if (tool === null) tool = codeShown(toolName).text.replace(/\n/g, '\\u{a}').slice(0, MAX_NAME).replace(/[\uD800-\uDBFF]$/, '');
  const block = jsonBlock(input, 'permission.label.asks');
  return { sentence: sentence('permission.ask.other', { tool }), notes, code: block.code, cut: nameCut || block.cut };
}

type Wider = NonNullable<SaveView['wider']>;
const plain = (key: StringKey): Wider => ({ key, tone: 'plain' });
const warning = (key: StringKey): Wider => ({ key, tone: 'warning' });

/** `text` as code; null when it cannot be shown whole. */
function saved(key: StringKey, text: string, wider?: Wider, command?: RuleChoice): SaveView | null {
  const shown = codeShown(text);
  if (shown.cut) return null;
  return { sentence: sentence(key), code: shown.text, ...(wider ? { wider } : {}), ...(command ? { command } : {}) };
}

function bashSave(arg: string): SaveView | null {
  const body = arg.trim();
  const start = body.endsWith(' *') || body.endsWith(':*');
  const text = start ? body.slice(0, -2).trimEnd() : body;
  if (!text || text.includes('*') || LINE_BREAK.test(arg)) return null;
  return start
    ? saved('permission.save.start', text, plain('permission.wider.start'), { kind: 'start', text })
    : saved('permission.save.exact', text, undefined, { kind: 'exact', text });
}

function editSave(arg: string, windows: boolean): SaveView | null {
  // `/x` is inside the org's folder, `//x` an absolute path: the only two forms the app writes.
  if (!arg.startsWith('/')) return null;
  let file = arg.slice(1);
  const bare = file.replace(/^\/+/, '');
  if (!bare || file.endsWith('/') || file.split('/').includes('..') || /[*?[\]{}]/.test(file) || LINE_BREAK.test(file)) return null;
  const drive = windows ? /^\/([a-z])(\/.+)$/.exec(file) : null;
  if (drive) file = `${drive[1].toUpperCase()}:${drive[2]}`;
  return saved('permission.save.file', file, plain('permission.wider.file'));
}

const ARTIFACT_SAVE: Record<string, StringKey> = {
  'action:read': 'permission.save.artifactRead',
  'action:open': 'permission.save.artifactOpen',
  'action:list': 'permission.save.artifactList',
};
/** Tools whose bare name the app never proposes or whose words would not be true. */
const NO_BARE = new Set(['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'Artifact', ASK_USER_QUESTION, REMOTE_TRIGGER]);

/** Step 2: what "Always allow" would save, or null for a rule the card has no true words for. `windows`: the app runs on Windows. */
export function saveOf(rule: string, windows = false): SaveView | null {
  const call = /^([A-Za-z]+)\(([\s\S]*)\)$/.exec(rule);
  if (call) {
    const [, tool, arg] = call;
    if (tool === 'Bash') return bashSave(arg);
    if (tool === 'Edit') return editSave(arg, windows);
    if (tool === 'WebFetch') {
      const host = /^domain:([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])$/.exec(arg)?.[1];
      return host ? saved('permission.save.site', host, plain('permission.wider.site')) : null;
    }
    if (tool === 'Skill') {
      if (arg.trim() !== arg || !arg || /[*()[\]{}<>]/.test(arg) || LINE_BREAK.test(arg)) return null;
      return saved('permission.save.skill', arg, plain('permission.wider.skill'));
    }
    const key = tool === 'Artifact' ? own(ARTIFACT_SAVE, arg) : undefined;
    if (!key) return null;
    return { sentence: sentence(key), ...(key === 'permission.save.artifactList' ? {} : { wider: plain('permission.wider.artifact') }) };
  }
  if (!/^[A-Za-z][A-Za-z0-9_:.-]*$/.test(rule) || NO_BARE.has(rule)) return null;
  if (rule === 'WebFetch') return { sentence: sentence('permission.save.anySite'), wider: warning('permission.wider.anySite') };
  if (rule === 'Skill') return { sentence: sentence('permission.save.anySkill'), wider: warning('permission.wider.anySkill') };
  if (rule.startsWith('mcp__')) {
    // `mcp__server` alone covers every action of the connector: no row says that.
    const mcp = connector(rule);
    const server = mcp && nameShown(mcp.server);
    const tool = mcp && nameShown(mcp.tool);
    if (!server || !tool) return null;
    return { sentence: sentence('permission.save.connector', { server }), code: tool, wider: warning('permission.wider.connector') };
  }
  const name = nameShown(rule);
  return name === null ? null : { sentence: sentence('permission.save.tool'), code: name, wider: warning('permission.wider.tool') };
}

/** The Bash rule for what the edit form holds. */
export function commandRule(choice: RuleChoice): string {
  const text = choice.text.trim();
  return choice.kind === 'start' ? `Bash(${text} *)` : `Bash(${text})`;
}

const collapsed = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * The notes of step 2 for a command, in order, the wider note included. `command` is the request's, `parts` its parts
 * (`PermissionDetails.parts`), `edited` whether the user changed the proposal.
 */
export function commandNotes(choice: RuleChoice, command: string, parts: readonly string[], edited: boolean): StringKey[] {
  const text = choice.text.trim();
  if (choice.kind === 'start') {
    const words = collapsed(text);
    const begins = parts.filter((p) => collapsed(p) === words || collapsed(p).startsWith(`${words} `)).length;
    if (!begins) return ['permission.note.other'];
    return begins < parts.length ? ['permission.wider.start', 'permission.note.rest'] : ['permission.wider.start'];
  }
  const same = text === command.trim();
  const several = (same ? parts.length : commandParts(text, 'bash').length) > 1;
  const notes: StringKey[] = several ? ['permission.note.parts'] : [];
  if (edited && !same) notes.push('permission.note.other');
  return notes;
}

/**
 * Why an edited command cannot be saved, or null. `accepts` is what `validateRule` says of the text as chosen and as an
 * exact command; null while that is not known, when only the errors seen here are told.
 */
export function commandError(choice: RuleChoice, accepts: { chosen: boolean; exact: boolean } | null): LabelledText | null {
  const text = choice.text.trim();
  if (!text) return { key: 'permission.error.empty' };
  if (text.includes('*')) return { key: 'permission.error.star' };
  if (/[$`\\><()]/.test(text)) return { key: 'permission.error.chars' };
  if (text.length + (choice.kind === 'start' ? 2 : 0) > MAX_RULE_COMMAND) return { key: 'permission.error.long' };
  // A rule with a character that is not seen would not say what it allows.
  if (codeShown(text).text !== text) return { key: 'permission.error.other' };
  if (!accepts || accepts.chosen) return null;
  if (choice.kind === 'start' && accepts.exact) return { key: 'permission.error.start', labels: { exact: 'permission.edit.exact' } };
  return { key: 'permission.error.other' };
}

/** Whether the card offers "Always allow". */
export function canAlwaysAllow(request: { rule: string }, ask: Ask, save: SaveView | null): boolean {
  return !ask.cut && save !== null && request.rule !== '';
}
