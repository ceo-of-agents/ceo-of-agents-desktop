import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { PluginStatus } from '../../shared/types';
import { MIN_PLUGIN_VERSION, PLUGIN_ID, PLUGIN_LATEST_RELEASE_URL, PLUGIN_MARKETPLACE_NAME, PLUGIN_MARKETPLACE_SOURCE } from '../config';
import { childEnv, run, type RunResult, type Runner } from './exec';
import { githubHttpsEnv, describeFailure, isSshFailure, loadedEntry, parsePluginList, staleScopes, type StepFailure, type UpdatableScope } from './plugin-scopes';
import { compareVersions, newest, parseVersion } from './version';
import { pluginErrorVars } from '../../shared/button-labels';
import { t } from '../../shared/strings';

export interface PluginActionResult {
  ok: boolean;
  error: string | null;
  /** The failed command's own output (short), for the expandable Details. */
  detail?: string | null;
  /** The failure looks like a missing internet connection (see `isOfflineFailure`). */
  offline?: boolean;
}

export interface PluginStatusOptions {
  runner?: Runner;
  fetchLatest?: () => Promise<string | null>;
  /** Cache of the `plugin list` run. Default: the app-wide cache, used only when no runner is injected (tests pass their own). */
  listCache?: PluginListCache;
  /** Read the list again now, whatever the cache holds (the user asked, or the plugin just changed). */
  force?: boolean;
  /** Version of the copy bundled with this build (null: none). An installed copy older than it is offered the Update. */
  bundledVersion?: string | null;
}

/** How long a good `claude plugin list --json` run is reused, per folder. */
export const PLUGIN_LIST_TTL_MS = 5 * 60 * 1000;
/** A failed run is reused this long (a burst of refreshes must not respawn it), then retried. */
export const PLUGIN_LIST_FAIL_TTL_MS = 10 * 1000;
/** On window focus, a list older than this is read again (a plugin changed from a terminal). */
export const PLUGIN_LIST_FOCUS_MS = 30 * 1000;

interface ListEntry {
  at: number;
  ttl: number;
  promise: Promise<RunResult>;
  settled: boolean;
}

/** Per folder (Claude path + hq path): the last `plugin list --json` run, with one run in flight at most. */
export class PluginListCache {
  private entries = new Map<string, ListEntry>();
  constructor(private now: () => number = Date.now) {}

  get(claudePath: string, hqPath: string, runner: Runner, force = false): Promise<RunResult> {
    const key = `${claudePath}\0${hqPath}`;
    const cur = this.entries.get(key);
    if (!force && cur && (!cur.settled || this.now() - cur.at < cur.ttl)) return cur.promise;
    const entry: ListEntry = { at: this.now(), ttl: PLUGIN_LIST_TTL_MS, settled: false, promise: Promise.resolve(null as unknown as RunResult) };
    entry.promise = runner(claudePath, ['plugin', 'list', '--json'], { cwd: hqPath, timeoutMs: 30000 }).then(
      (r) => {
        entry.at = this.now();
        entry.settled = true;
        let list: unknown = null;
        try {
          list = JSON.parse(r.stdout);
        } catch {
          // not JSON: counted as a failure below
        }
        if (r.error || r.code !== 0 || !Array.isArray(list)) entry.ttl = PLUGIN_LIST_FAIL_TTL_MS;
        return r;
      },
      (e: unknown): RunResult => {
        // A rejected runner must not leave the entry unsettled: retry after the short failure TTL.
        entry.at = this.now();
        entry.settled = true;
        entry.ttl = PLUGIN_LIST_FAIL_TTL_MS;
        return { code: null, stdout: '', stderr: '', error: e instanceof Error ? e.message : String(e) };
      },
    );
    this.entries.set(key, entry);
    return entry.promise;
  }

  /** Forget the runs of this folder (all folders without an argument). */
  invalidate(hqPath?: string): void {
    for (const key of [...this.entries.keys()]) if (!hqPath || key.endsWith(`\0${hqPath}`)) this.entries.delete(key);
  }

  /** Age in ms of the finished run for this folder, null when there is none. */
  age(hqPath: string): number | null {
    for (const [key, e] of this.entries) if (e.settled && key.endsWith(`\0${hqPath}`)) return this.now() - e.at;
    return null;
  }
}

const defaultListCache = new PluginListCache();
export const invalidatePluginList = (hqPath?: string): void => defaultListCache.invalidate(hqPath);
export const pluginListAge = (hqPath: string): number | null => defaultListCache.age(hqPath);

export interface PluginEntry {
  id?: unknown;
  version?: unknown;
  installPath?: unknown;
  scope?: unknown;
  enabled?: unknown;
  projectPath?: unknown;
}

function real(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function hqFrameworkVersion(hqPath: string): string | null {
  try {
    const doc = parseYaml(fs.readFileSync(path.join(hqPath, 'org.yaml'), 'utf8')) as { framework_version?: unknown } | null;
    const v = doc?.framework_version;
    return v === undefined || v === null ? null : parseVersion(String(v));
  } catch {
    return null;
  }
}

function enabledInSettings(hqPath: string): boolean {
  const s = readJson(path.join(hqPath, '.claude', 'settings.json')) as { enabledPlugins?: Record<string, unknown> } | null;
  return s?.enabledPlugins?.[PLUGIN_ID] === true;
}

export async function pluginStatus(claudePath: string, hqPath: string, opts: PluginStatusOptions = {}): Promise<PluginStatus> {
  const runner = opts.runner ?? run;
  const latest = opts.fetchLatest ? await opts.fetchLatest().catch(() => null) : null;
  const hqVersion = hqFrameworkVersion(hqPath);
  const base: PluginStatus = {
    state: 'unknown',
    installed: null,
    latest,
    updateAvailable: false,
    hqFrameworkVersion: hqVersion,
    orgUpdateAvailable: false,
    belowMinimum: false,
    minimum: MIN_PLUGIN_VERSION,
    latestCheckFailed: !!opts.fetchLatest && latest === null,
    dev: false,
    source: null,
    bundledVersion: opts.bundledVersion ?? null,
    updateTarget: newest(latest, opts.bundledVersion ?? null),
  };
  const listCache = opts.listCache ?? (opts.runner ? undefined : defaultListCache);
  const r = listCache
    ? await listCache.get(claudePath, hqPath, runner, opts.force)
    : await runner(claudePath, ['plugin', 'list', '--json'], { cwd: hqPath, timeoutMs: 30000 });
  let list: unknown;
  try {
    list = JSON.parse(r.stdout);
  } catch {
    list = null;
  }
  if (r.error || r.code !== 0 || !Array.isArray(list)) return base;

  // Several scopes can hold the plugin: the one that loads for this folder wins (see `loadedEntry`), and an update is
  // offered when that one or any other scope of this folder is behind.
  const entries = parsePluginList(list, PLUGIN_ID);
  const entry = loadedEntry(entries, hqPath, real);
  if (!entry) {
    return { ...base, state: enabledInSettings(hqPath) ? 'enabled-not-installed' : 'missing' };
  }
  const installed = entry.version;
  // The target of an update is the newer of the latest release and the bundled copy: without a latest, the bundled version still counts.
  const target = base.updateTarget;
  const stale = staleScopes(entries, hqPath, target, real);
  // A managed install is set by an administrator and `plugin update` cannot change it: never offer Update for it.
  const managed = entry.scope === 'managed';
  return {
    ...base,
    state: 'ok',
    installed,
    managed,
    source: 'installed',
    updateAvailable: !managed && (!!(installed && target && compareVersions(installed, target) < 0) || stale.length > 0),
    orgUpdateAvailable: !!(installed && hqVersion && compareVersions(hqVersion, installed) < 0),
    belowMinimum: installed ? compareVersions(installed, MIN_PLUGIN_VERSION) < 0 : false,
  };
}

/**
 * With a copy bundled in the app and none installed for this folder, the bundled copy is the plugin in use (loaded with
 * `--plugin-dir`): report it as ok. Only for 'missing' and 'enabled-not-installed': with 'unknown' we cannot tell whether a
 * copy is installed, and loading the bundled one next to it would give two copies. Any other status is returned as it is.
 */
export function bundledPluginStatus(p: PluginStatus, bundled: { dir: string; version: string } | null): PluginStatus {
  if (!bundled || (p.state !== 'missing' && p.state !== 'enabled-not-installed')) return p;
  const hq = p.hqFrameworkVersion;
  return {
    ...p,
    state: 'ok',
    installed: bundled.version,
    updateAvailable: false,
    managed: false,
    updateTarget: null,
    orgUpdateAvailable: !!(hq && compareVersions(hq, bundled.version) < 0),
    belowMinimum: compareVersions(bundled.version, MIN_PLUGIN_VERSION) < 0,
    source: 'bundled',
    bundledVersion: bundled.version,
  };
}

/** With COA_PLUGIN_DIR set (development), the plugin comes from that folder: report it as installed. */
export function devPluginStatus(p: PluginStatus, pluginDir: string): PluginStatus {
  let installed = p.installed;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8'));
    installed = typeof manifest.version === 'string' ? manifest.version : installed;
  } catch {
    // keep what the CLI said
  }
  // The plugin comes from a folder, so the app cannot update it: no Update button. The org check still applies.
  const hq = p.hqFrameworkVersion;
  return {
    ...p,
    state: 'ok',
    installed,
    updateAvailable: false,
    updateTarget: null,
    orgUpdateAvailable: !!(hq && installed && compareVersions(hq, installed) < 0),
    belowMinimum: !!(installed && compareVersions(installed, MIN_PLUGIN_VERSION) < 0),
    dev: true,
    source: 'dev',
  };
}

// ---------- latest release ----------

let cache: { at: number; value: string } | null = null;
const CACHE_MS = 60 * 60 * 1000;

export function clearLatestCache(): void {
  cache = null;
}

export async function fetchLatestRelease(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  try {
    const res = await fetchImpl(PLUGIN_LATEST_RELEASE_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ceo-of-agents-app' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { tag_name?: unknown };
    if (typeof body.tag_name !== 'string' || !body.tag_name) return null;
    const value = body.tag_name.replace(/^v/, '');
    cache = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}

// ---------- install / update ----------

const LONG = 120000;

function lastLines(s: string, n = 4): string {
  return s.trim().split('\n').filter(Boolean).slice(-n).join('\n');
}

// Narrow on purpose: only wording that means "no connection", so another failure is never called one.
const OFFLINE_RE = /ENOTFOUND|EAI_AGAIN|getaddrinfo|Could not resolve host|Network is unreachable|ENETUNREACH|ECONNREFUSED|ETIMEDOUT|Connection timed out|Failed to connect to|fetch failed/i;

/** True when a command's output says the computer has no connection (DNS, unreachable network, refused or timed-out connection). */
export function isOfflineFailure(text: string): boolean {
  return OFFLINE_RE.test(text);
}

function failure(message: string, stderr: string, stdout = '', error = ''): PluginActionResult {
  const tail = lastLines(stderr) || lastLines(stdout);
  const res: PluginActionResult = { ok: false, error: tail ? `${message}\n${tail}` : message };
  if (isOfflineFailure(`${stderr}\n${stdout}\n${error}`)) res.offline = true;
  return res;
}

// Claude Code's own wording when it needs a yes the app cannot give (a non-interactive run). Narrow on purpose: bare words
// such as "accept" or "-y" also appear in unrelated errors (SSH host key text, git usage).
const CONFIRM_RE = /confirmation required|requires? confirmation|\bconfirm\b.*(?:\(y\/n\)|\[y\/n\])|pass -y|--yes\b|not a TTY|no TTY|marketplace-declared/i;

/** Runs a command that downloads the add-on; when Git could not get through over SSH, once more over HTTPS. */
function overHttps(runner: Runner): Runner {
  return async (cmd, args, opts = {}) => {
    const first = await runner(cmd, args, opts);
    if ((first.code === 0 && !first.error) || !isSshFailure(`${first.stderr}\n${first.stdout}`)) return first;
    return runner(cmd, args, { ...opts, env: githubHttpsEnv(opts.env ?? childEnv(), PLUGIN_MARKETPLACE_SOURCE) });
  };
}

// `shownIn`: a failure names buttons, and the setup screen and the top bar do not have the same ones.
export async function installPlugin(claudePath: string, hqPath: string, runner: Runner = run, scope: 'project' | 'user' = 'project', shownIn: 'setup' | 'topBar' = 'setup'): Promise<PluginActionResult> {
  const list = await runner(claudePath, ['plugin', 'marketplace', 'list', '--json'], { cwd: hqPath, timeoutMs: 30000 });
  let has = false;
  try {
    const arr: unknown = JSON.parse(list.stdout);
    has = Array.isArray(arr) && arr.some((m) => (m as { name?: unknown })?.name === PLUGIN_MARKETPLACE_NAME);
  } catch {
    has = false;
  }
  if (!has) {
    const add = await overHttps(runner)(claudePath, ['plugin', 'marketplace', 'add', PLUGIN_MARKETPLACE_SOURCE], { cwd: hqPath, timeoutMs: LONG });
    if (add.code !== 0 || add.error) return failure(t(shownIn === 'topBar' ? 'plugin.err.addSource.topBar' : 'plugin.err.addSource', pluginErrorVars(shownIn)), add.stderr, add.stdout, add.error ?? '');
  }
  const inst = await overHttps(runner)(claudePath, ['plugin', 'install', PLUGIN_ID, '--scope', scope], { cwd: hqPath, timeoutMs: LONG });
  if (inst.code !== 0 || inst.error) {
    if (!isSshFailure(inst.stderr + inst.stdout) && CONFIRM_RE.test(inst.stderr + inst.stdout)) {
      return failure(t('plugin.err.installConfirm', pluginErrorVars(shownIn)), inst.stderr, inst.stdout, inst.error ?? '');
    }
    return failure(t(shownIn === 'topBar' ? 'plugin.err.install.topBar' : 'plugin.err.install', pluginErrorVars(shownIn)), inst.stderr, inst.stdout, inst.error ?? '');
  }
  return { ok: true, error: null };
}

function stepResult(f: StepFailure): PluginActionResult {
  const v = describeFailure(f);
  return { ok: false, error: v.error, detail: v.detail || null };
}

/**
 * Refreshes the marketplace, lists the installs and updates every scope of this folder that is behind (user, project,
 * local), each with its own command. `latest` is the newest known version; without it the highest installed one counts.
 * A failure says which step failed and the command to run by hand; the command's stderr is in `detail`.
 */
export async function updatePlugin(claudePath: string, hqPath: string, runner: Runner = run, latest: string | null = null): Promise<PluginActionResult> {
  const mkArgs = ['plugin', 'marketplace', 'update', PLUGIN_MARKETPLACE_NAME];
  const mk = await overHttps(runner)(claudePath, mkArgs, { cwd: hqPath, timeoutMs: LONG });
  if (mk.code !== 0 || mk.error) return stepResult({ step: 'marketplace', command: `claude ${mkArgs.join(' ')}`, stderr: mk.stderr || mk.stdout || mk.error || '' });

  const listArgs = ['plugin', 'list', '--json'];
  const ls = await runner(claudePath, listArgs, { cwd: hqPath, timeoutMs: 30000 });
  let list: unknown = null;
  try {
    list = JSON.parse(ls.stdout);
  } catch {
    list = null;
  }
  if (ls.code !== 0 || ls.error || !Array.isArray(list)) return stepResult({ step: 'list', command: `claude ${listArgs.join(' ')}`, stderr: ls.stderr || ls.error || ls.stdout });

  const scopes = staleScopes(parsePluginList(list, PLUGIN_ID), hqPath, latest, real) as UpdatableScope[];
  // Without a known latest and with nothing behind the highest installed version, no command runs: say so, never report a success that did nothing.
  if (scopes.length === 0 && latest === null) return { ok: false, error: t('plugin.err.latestUnknown') };
  let first: PluginActionResult | null = null;
  for (const scope of scopes) {
    const args = ['plugin', 'update', PLUGIN_ID, '--scope', scope];
    const up = await overHttps(runner)(claudePath, args, { cwd: hqPath, timeoutMs: LONG });
    if (up.code === 0 && !up.error) continue;
    const stderr = up.stderr || up.stdout || up.error || '';
    first ??= stepResult({ step: 'update', scope, command: `claude ${args.join(' ')}`, stderr, confirm: !isSshFailure(up.stderr + up.stdout) && CONFIRM_RE.test(up.stderr + up.stdout) });
  }
  return first ?? { ok: true, error: null };
}
