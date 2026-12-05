// Adds and removes MCP servers at local scope for an org, and runs Claude Code's sign-in for one. Everything goes through
// the user's own `claude` CLI with an argument list (no shell), with the org folder as the working directory; local scope keeps
// the server, and any secret in it, in Claude Code's config on this computer. Nothing is written into the org folder.
// Main validates every input: the renderer is not trusted. After a change the org's chats restart (the caller's `restart`).
import { buildAddArgv, buildLoginArgv, buildRemoveArgv, secretValues, validateSpec } from '../../shared/connector-spec';
import { t } from '../../shared/strings';
import type { ConnectorEditResult, LoadedConnector, LocalConnector } from '../../shared/types';
import type { Runner } from '../system/exec';

export interface ConnectorEditorDeps {
  /** The `claude` executable, or undefined when it was not found. */
  claudePath: () => string | undefined;
  /** The org's folder, or null for an unknown org. */
  hqPath: (orgId: string) => string | null;
  run: Runner;
  /** Local-scope servers of the folder. */
  local: (hqPath: string) => LocalConnector[];
  /** What the org's chats loaded (for the sign-in check). */
  loaded: (orgId: string) => LoadedConnector[];
  /** Restarts the org's chats (asks first when work is running). */
  restart: (orgId: string) => Promise<'done' | 'queued' | 'skipped'>;
  /** Tells the window the connector lists changed. */
  changed: (orgId: string) => void;
  signInTimeoutMs?: number;
}

const REMOVABLE_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const CLI_TIMEOUT_MS = 30_000;
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

/**
 * The first line of a CLI error, short, for the user. The CLI may echo what it was given, so when any value of the spec
 * (`secrets`: env, headers, arguments, URL query) appears in the output, none of it is shown: a generic message takes its place.
 */
function reasonOf(stderr: string, stdout: string, error: string | null, secrets: readonly string[] = []): string {
  const output = stderr || stdout;
  if (secrets.some((s) => output.includes(s) || (error ?? '').includes(s))) return t('connector.err.generic');
  const line = output.split('\n').map((l) => l.trim()).find((l) => l) ?? error ?? '';
  return line.slice(0, 200);
}

export class ConnectorEditor {
  private readonly busy = new Set<string>();

  constructor(private readonly d: ConnectorEditorDeps) {}

  /** Runs `fn` for one org at a time: Claude Code's config is one file. */
  private async exclusive(orgId: unknown, fn: (orgId: string, hq: string, claude: string) => Promise<ConnectorEditResult>): Promise<ConnectorEditResult> {
    if (typeof orgId !== 'string') return { ok: false, error: t('connector.err.org') };
    const hq = this.d.hqPath(orgId);
    if (!hq) return { ok: false, error: t('connector.err.org') };
    const claude = this.d.claudePath();
    if (!claude) return { ok: false, error: t('connector.err.noClaude') };
    if (this.busy.has(orgId)) return { ok: false, error: t('connector.err.busy') };
    this.busy.add(orgId);
    try {
      return await fn(orgId, hq, claude);
    } finally {
      this.busy.delete(orgId);
    }
  }

  private async finish(orgId: string): Promise<ConnectorEditResult> {
    this.d.changed(orgId);
    return { ok: true, restart: await this.d.restart(orgId) };
  }

  add(orgId: unknown, input: unknown): Promise<ConnectorEditResult> {
    const v = validateSpec(input);
    if (!v.ok) return Promise.resolve({ ok: false, error: v.error });
    return this.exclusive(orgId, async (id, hq, claude) => {
      if (this.d.local(hq).some((c) => c.name === v.spec.name)) return { ok: false, error: t('connector.err.exists', { name: v.spec.name }) };
      const r = await this.d.run(claude, buildAddArgv(v.spec), { cwd: hq, timeoutMs: CLI_TIMEOUT_MS, input: '' });
      if (r.code !== 0) return { ok: false, error: t('connector.err.cli', { reason: reasonOf(r.stderr, r.stdout, r.error, secretValues(v.spec)) }) };
      return this.finish(id);
    });
  }

  remove(orgId: unknown, name: unknown): Promise<ConnectorEditResult> {
    if (typeof name !== 'string' || !REMOVABLE_NAME.test(name) || name.startsWith('-')) return Promise.resolve({ ok: false, error: t('connector.err.removeName') });
    return this.exclusive(orgId, async (id, hq, claude) => {
      // Only a server that is really at local scope here: user and project scope are never touched.
      if (!this.d.local(hq).some((c) => c.name === name)) return { ok: false, error: t('connector.err.notLocal', { name }) };
      const r = await this.d.run(claude, buildRemoveArgv(name), { cwd: hq, timeoutMs: CLI_TIMEOUT_MS, input: '' });
      if (r.code !== 0) return { ok: false, error: t('connector.err.cli', { reason: reasonOf(r.stderr, r.stdout, r.error) }) };
      return this.finish(id);
    });
  }

  /** Sign-in for a server of this folder (local scope, or one the org's chats loaded that is not a claude.ai connector). */
  signIn(orgId: unknown, name: unknown): Promise<ConnectorEditResult> {
    if (typeof name !== 'string' || !REMOVABLE_NAME.test(name) || name.startsWith('-')) return Promise.resolve({ ok: false, error: t('connector.err.removeName') });
    return this.exclusive(orgId, async (id, hq, claude) => {
      // Sign-in exists for remote servers only (`claude mcp login`: HTTP, SSE or claude.ai): never for a stdio server.
      const local = this.d.local(hq).find((c) => c.name === name);
      const known = local ? local.transport === 'http' || local.transport === 'sse' : this.d.loaded(id).some((c) => c.name === name && c.source !== 'claudeai');
      if (!known) return { ok: false, error: t('connector.err.notKnown', { name }) };
      const r = await this.d.run(claude, buildLoginArgv(name), { cwd: hq, timeoutMs: this.d.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS, input: '' });
      if (r.code !== 0) return { ok: false, error: t('connector.err.signIn', { reason: r.error === 'timeout' ? t('connector.err.timeout') : reasonOf(r.stderr, r.stdout, r.error) }) };
      return this.finish(id);
    });
  }
}
