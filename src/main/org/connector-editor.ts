// Adds and removes MCP servers at local scope for an org, and runs Claude Code's sign-in for one. Everything goes through
// the user's own `claude` CLI with an argument list (no shell), with the org folder as the working directory; local scope keeps
// the server, and any secret in it, in Claude Code's config on this computer. Nothing is written into the org folder.
// Main validates every input: the renderer is not trusted. After a change the org's chats restart (the caller's `restart`).
import { buildAddArgv, buildAddWebArgv, buildLoginArgv, buildRemoveArgv, CLAUDE_AI_NAME, secretValues, validateSpec, validateWebSpec } from '../../shared/connector-spec';
import { catalogEntry, sameUrlKey } from '../../shared/connector-catalog';
import { t } from '../../shared/strings';
import type { ClaudeNeed, ClaudeAiAddResult, ConnectorEditResult, LoadedConnector, LocalConnector } from '../../shared/types';
import { mutateClaudeAiOff, updateHqLocalSettings, type JsonObject } from '../claude/local-settings';
import type { Runner } from '../system/exec';
import { ptyCommand } from '../system/pty-command';
import { compareVersions } from '../system/version';
import { canRetry, plainOutput, signInFailure, type SignInFailure } from './sign-in-failure';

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
  /** The installed Claude Code version (x.y.z), or null when unknown. */
  claudeVersion: () => string | null;
  /** Opens a page in the user's browser (main only opens https://claude.ai/ links through this). */
  openExternal: (url: string) => void;
  /** Edits the org folder's git-ignored `.claude/settings.local.json` (see `updateHqLocalSettings`); injected so tests can use a temp folder. */
  updateLocalSettings?: (hqPath: string, mutate: (data: JsonObject) => boolean | void) => void;
  signInTimeoutMs?: number;
  /** For tests: what decides how the sign-in command gets a terminal (`ptyCommand`). */
  platform?: NodeJS.Platform;
  exists?: (file: string) => boolean;
}

/**
 * `claude mcp add --web` (a connector added to the claude.ai account) needs Claude Code 2.1.330 or later (2.1.332 on Team and
 * Enterprise plans). One floor for both: the later one would wrongly refuse a personal plan, but a version below 2.1.330 never works.
 */
export const CLAUDE_AI_ADD_MIN = '2.1.330';

const REMOVABLE_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const CLI_TIMEOUT_MS = 30_000;
const WEB_ADD_TIMEOUT_MS = 60_000;
const HOSTED_ON_CLAUDE_AI = /Anthropic-hosted|doesn't support local OAuth/i;
const CLAUDE_AI_LINK = /https:\/\/claude\.ai\/[^\s"'<>]+/;
const WEB_SECRET = /secret/i;
const WEB_ACCOUNT = /plan|subscription|not logged in|log in|login|unauthor/i;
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

/** The plain sentence for a failed sign-in. Claude Code's own text is never part of it. */
const signInText = (kind: SignInFailure, name: string): string => t(`connector.signIn.${kind}`, { name });

export class ConnectorEditor {
  private readonly busy = new Set<string>();

  constructor(private readonly d: ConnectorEditorDeps) {}

  /** Runs `fn` for one org at a time: Claude Code's config is one file. */
  private async exclusive<R extends ConnectorEditResult | ClaudeAiAddResult = ConnectorEditResult>(orgId: unknown, fn: (orgId: string, hq: string, claude: string) => Promise<R | { ok: false; error: string; claude?: ClaudeNeed }>): Promise<R | { ok: false; error: string; claude?: ClaudeNeed }> {
    if (typeof orgId !== 'string') return { ok: false, error: t('connector.err.org') };
    const hq = this.d.hqPath(orgId);
    if (!hq) return { ok: false, error: t('connector.err.org') };
    const claude = this.d.claudePath();
    if (!claude) return { ok: false, error: t('connector.err.noClaude'), claude: 'missing' };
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

  /**
   * `claude mcp login <name>`, in a terminal where one can be had. `hosted`: the connector signs in on claude.ai.
   * The output holds the sign-in address: it goes no further than this method.
   */
  private async login(claude: string, hq: string, name: string): Promise<{ hosted: boolean; failure: SignInFailure | null }> {
    const c = ptyCommand(claude, buildLoginArgv(name), this.d.platform, this.d.exists);
    const r = await this.d.run(c.cmd, c.args, { cwd: hq, timeoutMs: this.d.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS, input: c.input });
    const output = `${r.stderr}\n${r.stdout}`;
    return { hosted: HOSTED_ON_CLAUDE_AI.test(plainOutput(output)), failure: r.code === 0 ? null : signInFailure(output, r.error) };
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

  /** Sign-in for a server of this folder (local scope, or one the org's chats loaded), claude.ai connectors included. */
  signIn(orgId: unknown, name: unknown): Promise<ConnectorEditResult> {
    const claudeAi = typeof name === 'string' && CLAUDE_AI_NAME.test(name);
    if (typeof name !== 'string' || !(claudeAi || (REMOVABLE_NAME.test(name) && !name.startsWith('-')))) return Promise.resolve({ ok: false, error: t('connector.err.removeName') });
    return this.exclusive(orgId, async (id, hq, claude) => {
      // Sign-in exists for remote servers only (`claude mcp login`: HTTP, SSE or claude.ai): never for a stdio server.
      let known: boolean;
      if (claudeAi) known = this.d.loaded(id).some((c) => c.name === name && c.source === 'claudeai');
      else {
        const local = this.d.local(hq).find((c) => c.name === name);
        known = local ? local.transport === 'http' || local.transport === 'sse' : this.d.loaded(id).some((c) => c.name === name && c.source !== 'claudeai');
      }
      if (!known) return { ok: false, error: t('connector.err.notKnown', { name }) };
      const r = await this.login(claude, hq, name);
      if (claudeAi && r.hosted) return { ok: false, error: t('connector.err.hostedOnClaudeAi'), connectOnClaudeAi: true };
      if (r.failure) return { ok: false, error: signInText(r.failure, name), retry: canRetry(r.failure), ...(r.failure === 'notInteractive' && { connectOnClaudeAi: true as const }) };
      return this.finish(id);
    });
  }

  /**
   * Connects a well-known service of the catalog: adds its remote server at local scope (skipped when a local server with the same name
   * or the same address exists), then runs the sign-in. When only the sign-in fails the server stays, and the user can sign in later.
   */
  connectCatalog(orgId: unknown, id: unknown): Promise<ConnectorEditResult> {
    const entry = catalogEntry(id);
    if (!entry) return Promise.resolve({ ok: false, error: t('connector.err.catalogUnknown') });
    return this.exclusive(orgId, async (org, hq, claude) => {
      const key = sameUrlKey(entry.url);
      const existing = this.d.local(hq).find((c) => c.name === entry.cliName || (c.target !== '' && sameUrlKey(c.target) === key));
      const loginName = existing ? existing.name : entry.cliName;
      if (!/^[A-Za-z0-9_.-]{1,100}$/.test(loginName) || loginName.startsWith('-')) return { ok: false, error: t('connector.err.notKnown', { name: loginName }) };
      let added = false;
      if (!existing) {
        const spec = { name: entry.cliName, transport: 'http' as const, url: entry.url };
        const a = await this.d.run(claude, buildAddArgv(spec), { cwd: hq, timeoutMs: CLI_TIMEOUT_MS, input: '' });
        if (a.code !== 0) return { ok: false, error: t('connector.err.cli', { reason: reasonOf(a.stderr, a.stdout, a.error, secretValues(spec)) }) };
        added = true;
      }
      const { failure } = await this.login(claude, hq, loginName);
      if (failure) {
        if (added) {
          // The server stays: tell the window and restart the chats so it shows in the list, where the user can sign in later.
          this.d.changed(org);
          await this.d.restart(org);
        }
        const retry = canRetry(failure);
        const error = t(retry ? 'connector.err.catalogSignIn' : 'connector.err.catalogNoSignIn', { name: entry.name, reason: signInText(failure, entry.name) });
        return { ok: false, error, retry, ...(failure === 'notInteractive' && { connectOnClaudeAi: true as const }) };
      }
      return this.finish(org);
    });
  }

  /** Adds a connector to the user's claude.ai account (`claude mcp add --web`) and opens the claude.ai page where it is confirmed. */
  addToClaudeAi(orgId: unknown, input: unknown): Promise<ClaudeAiAddResult> {
    const v = validateWebSpec(input);
    if (!v.ok) return Promise.resolve({ ok: false, error: v.error });
    return this.exclusive<ClaudeAiAddResult>(orgId, async (_id, hq, claude) => {
      const version = this.d.claudeVersion();
      if (!version || compareVersions(version, CLAUDE_AI_ADD_MIN) < 0) return { ok: false, error: t('connector.err.webOld', { min: CLAUDE_AI_ADD_MIN }), claude: 'old' };
      const r = await this.d.run(claude, buildAddWebArgv(v.name, v.url), { cwd: hq, timeoutMs: WEB_ADD_TIMEOUT_MS, input: '' });
      const output = `${r.stderr}\n${r.stdout}`;
      if (r.error === 'timeout') return { ok: false, error: t('connector.err.web', { reason: t('connector.err.webTimeout') }) };
      if (r.code !== 0) {
        if (WEB_SECRET.test(output)) return { ok: false, error: t('connector.err.webSecret'), connectOnClaudeAi: true };
        if (WEB_ACCOUNT.test(output)) return { ok: false, error: t('connector.err.webAccount'), connectOnClaudeAi: true };
        return { ok: false, error: t('connector.err.web', { reason: reasonOf(r.stderr, r.stdout, r.error) }) };
      }
      const link = CLAUDE_AI_LINK.exec(output)?.[0] ?? null;
      if (link) this.d.openExternal(link);
      return { ok: true, confirmUrl: link };
    });
  }

  /** Restarts the org's chats so the claude.ai list is fetched again. */
  refresh(orgId: unknown): Promise<ConnectorEditResult> {
    return this.exclusive(orgId, (id) => this.finish(id));
  }

  /** Turns a claude.ai connector off or on for this org: `deniedMcpServers` in the org folder's git-ignored settings.local.json (names only). */
  setClaudeAiOff(orgId: unknown, name: unknown, off: unknown): Promise<ConnectorEditResult> {
    if (typeof name !== 'string' || !CLAUDE_AI_NAME.test(name)) return Promise.resolve({ ok: false, error: t('connector.err.removeName') });
    if (typeof off !== 'boolean') return Promise.resolve({ ok: false, error: t('connector.err.shape') });
    return this.exclusive(orgId, async (id, hq) => {
      // Turning off: only a claude.ai connector the chats loaded (or one already in the list). A turned-off one is not loaded, so turning on needs only the name.
      const write = this.d.updateLocalSettings ?? updateHqLocalSettings;
      try {
        if (off && !this.d.loaded(id).some((c) => c.name === name && c.source === 'claudeai')) {
          let present = false;
          write(hq, (data) => {
            present = Array.isArray(data.deniedMcpServers) && data.deniedMcpServers.some((e) => (e as { serverName?: unknown } | null)?.serverName === name);
            return false;
          });
          if (!present) return { ok: false, error: t('connector.err.notKnown', { name }) };
        }
        write(hq, (data) => mutateClaudeAiOff(data, name, off));
      } catch (e) {
        return { ok: false, error: t('connector.err.settings', { reason: (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200) }) };
      }
      return this.finish(id);
    });
  }
}
