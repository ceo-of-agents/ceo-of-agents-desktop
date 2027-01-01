import type { ClaudeStatus, GitStatus, PrereqStatus } from '../../shared/types';
import { ALLOW_UNSUPPORTED_ENV, SUPPORTED_CLAUDE } from '../config';
import { childEnv, run, setDeveloperDir, type Runner } from './exec';
import fs from 'node:fs';
import path from 'node:path';
import { locateClaudeDetailed } from './locate';
import { pluginStatus } from './plugin';
import { inRange, parseVersion, rangeLabel } from './version';

const range = rangeLabel(SUPPORTED_CLAUDE.min, SUPPORTED_CLAUDE.maxExclusive);

/** `claudePath` with links resolved, only when that differs (a Homebrew or native install is a link). */
function resolvedPath(claudePath: string): string | undefined {
  try {
    const real = fs.realpathSync(claudePath);
    return real !== claudePath ? real : undefined;
  } catch {
    return undefined;
  }
}

export async function checkClaude(claudePath: string | null, runner: Runner = run, shimOnly = false): Promise<ClaudeStatus> {
  if (!claudePath) return { found: false, path: null, version: null, supported: false, range, ...(shimOnly ? { shimOnly } : {}) };
  const realPath = resolvedPath(claudePath);
  const where = { path: claudePath, ...(realPath ? { realPath } : {}) };
  const r = await runner(claudePath, ['--version'], { timeoutMs: 15000 });
  const version = r.code === 0 && !r.error ? parseVersion(r.stdout) : null;
  if (!version) return { found: true, ...where, version: null, supported: false, range };
  const forced = process.env[ALLOW_UNSUPPORTED_ENV] === '1';
  const supported = forced || inRange(version, SUPPORTED_CLAUDE.min, SUPPORTED_CLAUDE.maxExclusive);
  return { found: true, ...where, version, supported, range };
}

/** Reads only the loggedIn boolean of `claude auth status --json`. Everything else is dropped. */
export async function checkSignedIn(claudePath: string, runner: Runner = run): Promise<boolean> {
  const r = await runner(claudePath, ['auth', 'status', '--json'], { timeoutMs: 20000 });
  if (r.error) return false;
  try {
    const parsed: unknown = JSON.parse(r.stdout);
    return typeof parsed === 'object' && parsed !== null && (parsed as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    return false;
  }
}

const DETAIL_MAX = 200;

/** First non-empty line of what git said (stderr then stdout), trimmed and capped; null when it said nothing. */
export function gitDetail(r: { stdout: string; stderr: string; error: string | null }): string | null {
  const line = `${r.stderr}\n${r.stdout}\n${r.error ?? ''}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
}

/** Why `git --version` failed (macOS wording and spawn errors); the result never says "not installed" for a git that ran. */
function gitFailure(r: { code: number | null; stdout: string; stderr: string; error: string | null }): GitStatus {
  const text = `${r.stderr}\n${r.stdout}`;
  if (/xcodebuild\s+-license|agreed to the Xcode (and Apple SDKs )?license/i.test(text)) return { found: false, version: null, devToolsMissing: false, cause: 'license', detail: gitDetail(r) };
  if (/xcode-select|no developer tools were found|invalid active developer path/i.test(text)) return { found: false, version: null, devToolsMissing: true, cause: 'devTools', detail: gitDetail(r) };
  if (r.error && /ENOENT|not found/i.test(r.error)) return { found: false, version: null, devToolsMissing: false, cause: 'missing', detail: null };
  return { found: false, version: null, devToolsMissing: false, cause: 'failed', detail: gitDetail(r) };
}

export const COMMAND_LINE_TOOLS = '/Library/Developer/CommandLineTools';

export async function checkGit(
  runner: Runner = run,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = fs.existsSync,
): Promise<GitStatus> {
  if (platform === 'win32') {
    // Git for Windows may be installed but not on this app's PATH: try its usual folders too (the last one: installed for one user).
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Programs') : undefined];
    const candidates = ['git', ...roots.filter((d): d is string => !!d).map((d) => path.win32.join(d, 'Git', 'cmd', 'git.exe'))];
    for (const git of candidates) {
      const r = await runner(git, ['--version'], { timeoutMs: 10000 });
      if (r.code === 0 && !r.error) return { found: true, version: parseVersion(r.stdout), devToolsMissing: false };
    }
    return { found: false, version: null, devToolsMissing: false, gitForWindowsMissing: true };
  }
  if (platform !== 'darwin') return checkUnixGit(runner);
  // First without the app's own DEVELOPER_DIR, so that it is dropped as soon as the computer no longer needs it.
  const plain = childEnv();
  if (!env.DEVELOPER_DIR) delete plain.DEVELOPER_DIR;
  const xc = await runner('xcode-select', ['-p'], { timeoutMs: 10000, env: plain });
  const first: GitStatus = xc.code !== 0 || xc.error ? { found: false, version: null, devToolsMissing: true, cause: 'devTools' } : await checkUnixGit(runner, plain);
  if (first.found) {
    setDeveloperDir(null);
    return first;
  }
  // An unaccepted Xcode licence (or a broken developer folder) does not stop the Git of the Command Line Tools.
  if (first.cause !== 'missing' && !env.DEVELOPER_DIR && exists(`${COMMAND_LINE_TOOLS}/usr/bin/git`)) {
    const other = await checkUnixGit(runner, { ...plain, DEVELOPER_DIR: COMMAND_LINE_TOOLS });
    if (other.found) {
      setDeveloperDir(COMMAND_LINE_TOOLS);
      return other;
    }
  }
  setDeveloperDir(null);
  return first;
}

async function checkUnixGit(runner: Runner, env?: NodeJS.ProcessEnv): Promise<GitStatus> {
  const r = await runner('git', ['--version'], { timeoutMs: 10000, ...(env ? { env } : {}) });
  if (r.code !== 0 || r.error) return gitFailure(r);
  return { found: true, version: parseVersion(r.stdout), devToolsMissing: false };
}

export interface PrereqOptions {
  hqPath: string | null;
  fetchLatest?: () => Promise<string | null>;
  runner?: Runner;
  claudePath?: string | null;
  /** Read the plugin list again, ignoring the cache. */
  forcePlugin?: boolean;
  /** Version of the plugin copy bundled with this build (null or absent: none). */
  bundledVersion?: string | null;
}

export async function checkPrereqs(opts: PrereqOptions): Promise<PrereqStatus> {
  const runner = opts.runner ?? run;
  const located = opts.claudePath !== undefined ? { path: opts.claudePath, shimOnly: false } : await locateClaudeDetailed({ runner });
  const claudePath = located.path;
  const claude = await checkClaude(claudePath, runner, located.shimOnly);
  const git = await checkGit(runner);
  const signedIn = claude.found && claudePath ? await checkSignedIn(claudePath, runner) : null;
  const plugin =
    opts.hqPath && claude.found && claudePath
      ? await pluginStatus(claudePath, opts.hqPath, { runner: opts.runner, fetchLatest: opts.fetchLatest, force: opts.forcePlugin, bundledVersion: opts.bundledVersion })
      : null;
  return { claude, signedIn, git, plugin, checkedAt: new Date().toISOString() };
}
