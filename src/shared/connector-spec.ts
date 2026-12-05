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

/** A server name: letters, digits, `_` and `-` (no dot: Claude Code rewrites it in tool names; no leading `-`: never an option). */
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

export function buildRemoveArgv(name: string): string[] {
  return ['mcp', 'remove', '--scope', CONNECTOR_SCOPE, name];
}

/** `claude mcp login <name>`: opens the browser and waits for the redirect. */
export function buildLoginArgv(name: string): string[] {
  return ['mcp', 'login', name];
}

/** Where the sign-in of a claude.ai connector happens. */
export const CLAUDE_AI_CONNECTORS_URL = 'https://claude.ai/settings/connectors';
