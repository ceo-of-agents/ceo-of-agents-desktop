// What a trial may run: the MCP tools listed by their exact name, and reading inside one folder. Everything else is refused.
// Pure. Used by the trial's hook (`trial-hook.ts`).
import path from 'node:path';

export interface TrialTool {
  /** The full name, `mcp__<server>__<tool>`. */
  name: string;
  /** The server's real name. */
  server: string;
}

export interface TrialAllow {
  /** MCP tools that declare themselves read-only. */
  tools: TrialTool[];
  /** The one folder `Read`, `Glob` and `Grep` may look into; null: none of the three. */
  folder: string | null;
}

/** The app's own MCP tools are never part of a trial. */
const OWN = 'mcp__coa__';
/** More brace alternatives than this in one pattern are refused rather than looked at. */
const MAX_EXPANSIONS = 256;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const isToolName = (v: unknown): v is string => typeof v === 'string' && v.startsWith('mcp__') && v.length > 'mcp__'.length && !v.startsWith(OWN) && !v.includes('*') && !v.includes('\0');

const isTool = (v: unknown): v is TrialTool =>
  isObj(v) && Object.keys(v).every((k) => k === 'name' || k === 'server') && isToolName(v.name) && typeof v.server === 'string' && v.server !== '' && !v.server.includes('\0');

/** The allow list as read from its file; null when any part of it is not as expected. */
export function allowOf(v: unknown): TrialAllow | null {
  if (!isObj(v) || Object.keys(v).some((k) => k !== 'tools' && k !== 'folder')) return null;
  const { tools, folder } = v;
  if (!Array.isArray(tools) || !tools.every(isTool)) return null;
  if (folder !== null && !(typeof folder === 'string' && !folder.includes('\0') && path.isAbsolute(folder))) return null;
  return { tools: [...tools], folder };
}

// Claude Code trims a path and expands a leading `~`: a value that either would change is not the place it looks like.
const isPlainPath = (v: unknown): v is string => typeof v === 'string' && v !== '' && !v.includes('\0') && v === v.trim() && !v.startsWith('~');

function within(folder: string, place: string): boolean {
  const rel = path.relative(folder, path.resolve(folder, place));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Every text a brace pattern stands for; null for a range or `..` inside braces, or for too many. */
function expand(pattern: string): string[] | null {
  const group = /\{([^{}]*)\}/.exec(pattern);
  if (!group) return [pattern];
  if (group[1].includes('..')) return null;
  const all: string[] = [];
  for (const alternative of group[1].split(',')) {
    const more = expand(pattern.slice(0, group.index) + alternative + pattern.slice(group.index + group[0].length));
    if (!more || all.length + more.length > MAX_EXPANSIONS) return null;
    all.push(...more);
  }
  return all;
}

/** Whether a glob could name a place outside the folder it is applied in. */
function leaves(glob: string): boolean {
  const g = glob.replace(/^!+/, '');
  // As written, and with escapes and one-character classes read as the character they stand for.
  return [g, g.replace(/\[([^\]\\])\]/g, '$1').replace(/\\(?=[^\\/])/g, '')].some(
    (s) => path.posix.isAbsolute(s) || path.win32.isAbsolute(s) || s.startsWith('~') || /(^|[\\/(|])[A-Za-z]:/.test(s) || s.split(/[\\/(|)]/).includes('..'),
  );
}

function isSafeGlob(v: unknown): v is string {
  if (typeof v !== 'string' || v.includes('\0')) return false;
  const all = expand(v);
  // A search may split its filter at spaces and commas: each piece has to be safe by itself too.
  return all !== null && [v, ...all].every((s) => !leaves(s) && !s.split(/[\s,]+/).some(leaves));
}

/** `server`: the real name of the tool's server, when the caller knows it; it must then be the listed one. */
export function trialAllows(tool: string, input: unknown, allow: TrialAllow, server?: string): boolean {
  if (tool.startsWith('mcp__')) return !tool.startsWith(OWN) && allow.tools.some((t) => t.name === tool && (server === undefined || t.server === server));
  const { folder } = allow;
  if (folder === null || !isObj(input)) return false;
  if (tool === 'Read') {
    const file = input.file_path;
    return isPlainPath(file) && path.isAbsolute(file) && within(folder, file);
  }
  if (tool !== 'Glob' && tool !== 'Grep') return false;
  const { path: place, pattern, glob } = input;
  if (place !== undefined && !(isPlainPath(place) && within(folder, place))) return false;
  if (tool === 'Glob') return isSafeGlob(pattern);
  return typeof pattern === 'string' && !pattern.includes('\0') && (glob === undefined || isSafeGlob(glob));
}
