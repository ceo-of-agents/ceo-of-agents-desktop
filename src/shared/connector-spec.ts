// What the connector editor adds: the spec, its validation and the `claude mcp` argument lists. Pure, shared by the
// renderer (to check a form before the confirmation) and by main (which never trusts the renderer and validates again).
// Only the local scope exists here: the scope is a constant, never a field of the spec.
import { t } from './strings';
import type { ConnectorSpec } from './types';

export const CONNECTOR_SCOPE = 'local';
export const CONNECTOR_NAME_MAX = 64;
const NAME_RE = /^[A-Za-z0-9_-]+$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** HTTP header field names: RFC 9110 token characters. */
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const MAX_TEXT = 4000;
const MAX_LIST = 64;
const BAD_CHARS = /[\0\r\n]/;

export type Validated = { ok: true; spec: ConnectorSpec } | { ok: false; error: string };

const fail = (key: string, vars: Record<string, string | number> = {}): Validated => ({ ok: false, error: t(key, vars) });

/**
 * A server name: letters, digits, `_` and `-`.
 * Why no dot: Claude Code builds a tool name as `mcp__<server>__<tool>` and rewrites the dot to `_`,
 * so `my.server` would become `my_server` in tool names and in the permission rules that match them. A rule written for the
 * dotted name would then never match, so the server could not be allowed or denied by name. New names with a dot are refused here;
 * names that already exist with a dot (in `.mcp.json` or in Claude Code's config) are still listed, and can be removed or signed
 * in to, but are reported as not grantable (see `notGrantable`). No leading `-`: a name is never read as an option.
 */
export function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= CONNECTOR_NAME_MAX && NAME_RE.test(name) && !name.startsWith('-');
}

const plain = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max && !BAD_CHARS.test(v);

function isLocalHost(h: string): boolean {
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
}

/** The URL of a remote server: https (http only for this computer), a host, no user or password in it. Returns it normalised, or null. */
export function cleanUrl(raw: unknown): string | null {
  if (!plain(raw, 2000)) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalHost(u.hostname))) return null;
  if (!u.hostname || u.username || u.password) return null;
  return u.toString();
}

/** A URL without its query and fragment, for showing: tokens are often put there. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.search = '';
    u.hash = '';
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return '';
  }
}

/** Checks a spec from outside (a form, an IPC call) and returns a clean copy with only the known fields; never throws. */
export function validateSpec(input: unknown): Validated {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('connector.err.shape');
  const i = input as Record<string, unknown>;
  if (!validName(i.name)) return fail('connector.err.name', { max: CONNECTOR_NAME_MAX });
  const name = i.name;
  const transport = i.transport;
  if (transport !== 'stdio' && transport !== 'http' && transport !== 'sse') return fail('connector.err.transport');

  if (transport === 'stdio') {
    if (!plain(i.command) || !i.command.trim()) return fail('connector.err.command');
    const args = i.args === undefined ? [] : i.args;
    if (!Array.isArray(args) || args.length > MAX_LIST || !args.every((a) => plain(a))) return fail('connector.err.args');
    const env = i.env === undefined ? [] : i.env;
    if (!Array.isArray(env) || env.length > MAX_LIST) return fail('connector.err.env');
    const envOut: Array<{ key: string; value: string }> = [];
    for (const e of env) {
      const r = e as { key?: unknown; value?: unknown } | null;
      if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !ENV_KEY_RE.test(r.key) || !plain(r.value)) return fail('connector.err.env');
      if (envOut.some((x) => x.key === r.key)) return fail('connector.err.envDup', { key: r.key });
      envOut.push({ key: r.key, value: r.value });
    }
    return { ok: true, spec: { name, transport, command: i.command.trim(), args: args as string[], env: envOut } };
  }

  const url = cleanUrl(i.url);
  if (!url) return fail('connector.err.url');
  const headers = i.headers === undefined ? [] : i.headers;
  if (!Array.isArray(headers) || headers.length > MAX_LIST) return fail('connector.err.headers');
  const out: Array<{ name: string; value: string }> = [];
  for (const h of headers) {
    const r = h as { name?: unknown; value?: unknown } | null;
    if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !HEADER_NAME_RE.test(r.name) || !plain(r.value)) return fail('connector.err.headers');
    const hn = r.name;
    if (out.some((x) => x.name.toLowerCase() === hn.toLowerCase())) return fail('connector.err.headerDup', { name: hn });
    out.push({ name: hn, value: r.value });
  }
  return { ok: true, spec: { name, transport, url, headers: out } };
}

/**
 * The argument list for `claude mcp add` (a spec that passed `validateSpec`). Options come after the name only where the CLI
 * wants it: `-e` and `-H` take several values, so they never sit before the name or the url, and a stdio command goes after `--`
 * (so a command or an argument that starts with `-` is never read as an option). Used with an argv array, never a shell.
 */
export function buildAddArgv(spec: ConnectorSpec): string[] {
  const head = ['mcp', 'add', '--scope', CONNECTOR_SCOPE];
  if (spec.transport === 'stdio') {
    const env = (spec.env ?? []).flatMap((e) => ['--env', `${e.key}=${e.value}`]);
    return [...head, spec.name, ...env, '--', spec.command ?? '', ...(spec.args ?? [])];
  }
  const headers = (spec.headers ?? []).flatMap((h) => ['--header', `${h.name}: ${h.value}`]);
  return [...head, '--transport', spec.transport, spec.name, spec.url ?? '', ...headers];
}

const SECRET_WORD = '(?:token|api[-_]?key|apikey|secret|passw(?:or)?d|passwd|auth(?:orization)?|bearer|credential|private[-_]?key|access[-_]?key)';
const SECRET_OPTION = new RegExp(`^--?[a-z0-9_-]*${SECRET_WORD}[a-z0-9_-]*(?:=.+)?$`, 'i');
const SECRET_ASSIGN = new RegExp(`^[A-Za-z_][A-Za-z0-9_.-]*${SECRET_WORD}[A-Za-z0-9_.-]*=.+$|^[A-Za-z_]*key=.+$`, 'i');
const SECRET_SHAPE = /\b(?:bearer|basic)\s+\S{6,}|\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}/i;

/**
 * True when a stdio command line looks like it carries a secret (`--token=...`, `--api-key ...`, `KEY=value`, `Bearer ...`).
 * A hint for the form, not a guarantee: the user is told to use environment variables instead. `command` may hold a whole line.
 */
export function looksLikeSecret(command: string, args: readonly string[]): boolean {
  const all = [command, ...args].map((x) => x.trim()).filter(Boolean);
  if (all.some((a) => SECRET_SHAPE.test(a))) return true;
  const parts = all.flatMap((a) => a.split(/\s+/));
  return parts.some((a, i) => {
    if (SECRET_ASSIGN.test(a)) return true;
    if (!SECRET_OPTION.test(a)) return false;
    // `--token=value`, or `--api-key value` (an option named like a secret followed by a value that is not another option)
    return a.includes('=') || (i + 1 < parts.length && !parts[i + 1].startsWith('-'));
  });
}

/** Every piece of a spec a CLI could echo back: values of env, headers, arguments, the URL query, and their parts. */
export function secretValues(spec: ConnectorSpec): string[] {
  const out = new Set<string>();
  const add = (v: string | undefined) => {
    const x = (v ?? '').trim();
    if (!x) return;
    out.add(x);
    for (const part of x.split(/[\s=:,;]+/)) if (part.length >= 3) out.add(part);
  };
  for (const e of spec.env ?? []) add(e.value);
  for (const h of spec.headers ?? []) add(h.value);
  for (const a of spec.args ?? []) add(a);
  if (spec.url) {
    try {
      const u = new URL(spec.url);
      u.searchParams.forEach((v) => add(v));
      add(u.hash.replace(/^#/, ''));
    } catch {
      // the URL was validated before; nothing more to collect
    }
  }
  return [...out];
}

export function buildRemoveArgv(name: string): string[] {
  return ['mcp', 'remove', '--scope', CONNECTOR_SCOPE, name];
}

/** `claude mcp login <name>`: opens the browser and waits for the redirect. */
export function buildLoginArgv(name: string): string[] {
  return ['mcp', 'login', name];
}

/** Where claude.ai connectors are connected, signed in to and removed. */
export const CLAUDE_AI_CONNECTORS_URL = 'https://claude.ai/customize/connectors';

/** A claude.ai connector as Claude Code names it: `claude.ai <display name>`. It cannot start with `-`. */
export const CLAUDE_AI_NAME = /^claude\.ai [\p{L}\p{N} _.&()'+-]{1,100}$/u;

/** The name of a connector added to claude.ai: letters, digits, `_`, `-` and inner spaces; no leading `-` or space. */
const WEB_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;

/** Checks the input of "Add to claude.ai": a name (trimmed) and an https address. Returns a clean copy, or an error text. Never throws. */
export function validateWebSpec(input: unknown): { ok: true; name: string; url: string } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: t('connector.err.shape') };
  const i = input as Record<string, unknown>;
  const name = typeof i.name === 'string' ? i.name.trim() : '';
  if (!WEB_NAME.test(name)) return { ok: false, error: t('connector.err.webName', { max: CONNECTOR_NAME_MAX }) };
  const url = cleanUrl(i.url);
  if (!url || !url.startsWith('https://')) return { ok: false, error: t('connector.err.webUrl') };
  return { ok: true, name, url };
}

/** `claude mcp add --web <name> <url>`: adds a connector to the claude.ai account (needs Claude Code 2.1.330 or later). */
export function buildAddWebArgv(name: string, url: string): string[] {
  return ['mcp', 'add', '--web', name, url];
}
