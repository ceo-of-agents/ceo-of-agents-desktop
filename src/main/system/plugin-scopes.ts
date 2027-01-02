// Pure logic for a plugin installed in several scopes (user, project, local) and for explaining a failed update step.
// No process, no file access: `plugin.ts` feeds it the output of `claude plugin list --json`.
import path from 'node:path';
import { t } from '../../shared/strings';
import { terminalName } from './terminal-name';
import { compareVersions, parseVersion } from './version';

/** Scopes the app can update by command. `managed` (set by an administrator) is read, never updated. */
export type UpdatableScope = 'user' | 'project' | 'local';

export interface ScopeEntry {
  scope: string;
  version: string | null;
  /** Folder a project or local install belongs to, null for user and managed. */
  projectPath: string | null;
}

type Realpath = (p: string) => string;
const resolveOnly: Realpath = (p) => path.resolve(p);

/** The enabled installs of `pluginId` in the `claude plugin list --json` output (field names: id, version, scope, enabled, projectPath). */
export function parsePluginList(json: unknown, pluginId: string): ScopeEntry[] {
  if (!Array.isArray(json)) return [];
  const out: ScopeEntry[] = [];
  for (const e of json as Array<Record<string, unknown> | null>) {
    if (!e || e.id !== pluginId || e.enabled !== true || typeof e.scope !== 'string') continue;
    out.push({
      scope: e.scope,
      version: parseVersion(typeof e.version === 'string' ? e.version : null),
      projectPath: typeof e.projectPath === 'string' ? e.projectPath : null,
    });
  }
  return out;
}

/** Installs that apply to this folder: user and managed ones, plus project and local ones recorded for exactly this folder. */
export function entriesForFolder(entries: ScopeEntry[], hqPath: string, realpath: Realpath = resolveOnly): ScopeEntry[] {
  const hq = realpath(hqPath);
  return entries.filter((e) => e.scope === 'user' || e.scope === 'managed' || (e.projectPath !== null && realpath(e.projectPath) === hq));
}

// Assumption (Claude Code documents this order for settings, and the plugin scopes follow it): when the same plugin is
// installed in several scopes, the most specific one is the one that loads: managed > local > project > user.
const PRECEDENCE = ['managed', 'local', 'project', 'user'];

/** The install that loads for this folder, or null when the plugin is not installed for it. */
export function loadedEntry(entries: ScopeEntry[], hqPath: string, realpath: Realpath = resolveOnly): ScopeEntry | null {
  const mine = entriesForFolder(entries, hqPath, realpath);
  for (const scope of PRECEDENCE) {
    const e = mine.find((x) => x.scope === scope);
    if (e) return e;
  }
  return null;
}

/** Updatable scopes for this folder whose version is behind `target` (the latest version, or the highest installed one when it is unknown). */
export function staleScopes(entries: ScopeEntry[], hqPath: string, latest: string | null, realpath: Realpath = resolveOnly): UpdatableScope[] {
  const mine = entriesForFolder(entries, hqPath, realpath);
  let target = latest;
  for (const e of mine) if (e.version && (!target || compareVersions(e.version, target) > 0)) target = e.version;
  if (!target) return [];
  const out: UpdatableScope[] = [];
  for (const e of mine) {
    if ((e.scope === 'user' || e.scope === 'project' || e.scope === 'local') && e.version && compareVersions(e.version, target) < 0) out.push(e.scope);
  }
  return out;
}

// ---------- failure of one step ----------

export interface StepFailure {
  step: 'marketplace' | 'list' | 'update';
  /** For step `update`: the scope that was being updated. */
  scope?: UpdatableScope;
  /** The command the user can run in Terminal to do the step by hand. */
  command: string;
  stderr: string;
  /** Claude Code asked for a confirmation the app cannot give. */
  confirm?: boolean;
}

export interface FailureView {
  /** One sentence for the top bar: which step failed and what to do. */
  error: string;
  /** The command's own output, short, for the expandable Details. */
  detail: string;
}

const SSH_RE = /permission denied \(publickey|host key verification failed|could not read from remote repository|ssh: |ssh_|git@github\.com|no matching host key|agent refused|connection (?:refused|timed out) .*:22/i;

/** True when the output looks like a git fetch over SSH that failed. */
export function isSshFailure(stderr: string): boolean {
  return SSH_RE.test(stderr);
}

/** The last lines of the output, trimmed and capped, so a long log stays readable. */
export function stderrTail(s: string, maxLines = 6, maxChars = 800): string {
  const tail = s.trim().split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-maxLines).join('\n');
  return tail.length > maxChars ? `…${tail.slice(-maxChars)}` : tail;
}

/**
 * The environment of one more try of a failed download: this process's Git fetches the add-on over HTTPS, whatever SSH
 * settings the computer has. Nothing is written to the person's Git settings. `repo` is "owner/name" on GitHub.
 */
export function githubHttpsEnv(base: NodeJS.ProcessEnv, repo: string): NodeJS.ProcessEnv {
  const owner = `https://github.com/${repo.split('/')[0]}/`;
  const rules: Array<[string, string]> = [
    ['https://github.com/', 'git@github.com:'],
    ['https://github.com/', 'ssh://git@github.com/'],
    // A rule of the person that turns https://github.com/ into SSH loses to this one: Git takes the longest match.
    [owner, owner],
  ];
  const env: NodeJS.ProcessEnv = { ...base };
  const first = Number.parseInt(base.GIT_CONFIG_COUNT ?? '', 10) || 0;
  rules.forEach(([to, from], i) => {
    env[`GIT_CONFIG_KEY_${first + i}`] = `url.${to}.insteadOf`;
    env[`GIT_CONFIG_VALUE_${first + i}`] = from;
  });
  env.GIT_CONFIG_COUNT = String(first + rules.length);
  return env;
}

export function describeFailure(f: StepFailure, platform: NodeJS.Platform = process.platform): FailureView {
  const detail = stderrTail(f.stderr);
  const terminal = terminalName(platform);
  const vars = { command: f.command, scope: f.scope ?? '', terminal };
  const stepKey = f.step === 'update' ? 'plugin.err.step.update' : f.step === 'list' ? 'plugin.err.step.list' : 'plugin.err.step.marketplace';
  const step = t(stepKey, vars);
  const hint = f.step === 'update' ? t(f.scope === 'user' ? 'plugin.err.hint.terminal' : 'plugin.err.hint.terminalFolder', vars) : t('plugin.err.hint.terminal', vars);
  // For these two the command shows only with the details.
  const withCommand = `${hint}\n${detail}`;
  if (isSshFailure(f.stderr)) return { error: t('plugin.err.ssh', { step }), detail: withCommand };
  if (f.confirm) return { error: t('plugin.err.updateConfirm'), detail: withCommand };
  return { error: `${step} ${hint}`, detail };
}
