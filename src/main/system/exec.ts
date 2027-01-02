// The only place that runs child processes for one-shot commands. Long-lived claude sessions use spawn in claude/session.ts;
// a command the user runs from the chat with "!" uses system/user-command.ts.
import { execFile, execFileSync, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { applyBundledPython } from './bundled-python';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Set when the process could not start or timed out. */
  error: string | null;
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  input?: string;
}

/** Folders where the official installers and npm put Claude Code on Windows. */
export function windowsClaudeDirs(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const w = path.win32;
  const dirs = [w.join(env.USERPROFILE || home, '.local', 'bin'), w.join(env.USERPROFILE || home, '.claude', 'local')];
  if (env.APPDATA) dirs.push(w.join(env.APPDATA, 'npm'));
  if (env.LOCALAPPDATA) dirs.push(w.join(env.LOCALAPPDATA, 'Programs', 'claude'));
  return dirs;
}

/** Usual install folders. A Mac app started from Finder gets a minimal PATH, so we add these (on Windows: Claude Code, Git, GitHub CLI). */
export function usualBinDirs(home = os.homedir(), platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') {
    const dirs = windowsClaudeDirs(env, home);
    if (env.ProgramFiles) dirs.push(path.win32.join(env.ProgramFiles, 'Git', 'cmd'), path.win32.join(env.ProgramFiles, 'GitHub CLI'));
    // Git installed for this user only.
    if (env.LOCALAPPDATA) dirs.push(path.win32.join(env.LOCALAPPDATA, 'Programs', 'Git', 'cmd'));
    return dirs;
  }
  return [
    path.posix.join(home, '.local', 'bin'),
    path.posix.join(home, '.claude', 'local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
}

type LaunchctlGetenv = () => string;
const launchctlGetenv: LaunchctlGetenv = () =>
  execFileSync('/bin/launchctl', ['getenv', 'SSH_AUTH_SOCK'], { timeout: 1000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

/**
 * Looks up the SSH agent socket launchd knows (macOS). A Finder-launched app can miss it when the user set it up after
 * login. Only a found socket is remembered: a null answer is looked up again next time (the agent may start later).
 * `getenv` and `platform` are injectable for tests.
 */
export function makeLaunchdSshSock(getenv: LaunchctlGetenv = launchctlGetenv, platform: string = process.platform): () => string | null {
  let found: string | null = null;
  return () => {
    if (found) return found;
    if (platform !== 'darwin') return null;
    try {
      found = getenv().trim() || null;
    } catch {
      found = null;
    }
    return found;
  };
}

const launchdSshSock = makeLaunchdSshSock();

let developerDir: string | null = null;

/**
 * macOS: the developer folder every later child process gets as DEVELOPER_DIR, null for none. Set by checkGit when Git only
 * works with the Command Line Tools' own (an Xcode licence nobody accepted). A DEVELOPER_DIR the person set always wins.
 */
export function setDeveloperDir(dir: string | null): void {
  developerDir = dir;
}

let gitForWindows: string | null = null;

/**
 * Windows: the folder of a Git for Windows installed outside the usual places, null for none. Set by checkGit; every later
 * child process gets its `cmd` folder on PATH.
 */
export function setGitForWindowsDir(dir: string | null): void {
  gitForWindows = dir;
}

export const gitForWindowsDir = (): string | null => gitForWindows;

/**
 * Environment for child processes: the app's own environment (so HOME and SSH_AUTH_SOCK pass through, git over SSH
 * needs both) plus the usual bin folders on PATH. HOME and SSH_AUTH_SOCK are filled in when the app has none.
 * On Windows the variable names are case-insensitive: PATH is written back to the key that exists (`Path`), never
 * left as two variants. `base`, `sshSock` and `platform` are injectable for tests.
 */
export function childEnv(
  extra: NodeJS.ProcessEnv = {},
  base: NodeJS.ProcessEnv = process.env,
  sshSock: () => string | null = launchdSshSock,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const win = platform === 'win32';
  const key = (win && Object.keys(base).find((k) => k.toLowerCase() === 'path')) || 'PATH';
  const delimiter = win ? path.win32.delimiter : path.posix.delimiter;
  const parts = (base[key] || '').split(delimiter).filter(Boolean);
  const dirs = usualBinDirs(os.homedir(), platform, base);
  if (win && gitForWindows) dirs.push(path.win32.join(gitForWindows, 'cmd'));
  for (const d of dirs) if (!parts.includes(d)) parts.push(d);
  const env: NodeJS.ProcessEnv = { ...base, [key]: parts.join(delimiter), GIT_TERMINAL_PROMPT: '0' };
  if (!env.HOME) env.HOME = os.homedir();
  applyBundledPython(env, key, platform);
  if (!env.SSH_AUTH_SOCK) {
    const sock = sshSock();
    if (sock) env.SSH_AUTH_SOCK = sock;
  }
  if (platform === 'darwin' && developerDir && !env.DEVELOPER_DIR) env.DEVELOPER_DIR = developerDir;
  return { ...env, ...extra };
}

export type Runner = (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>;

export const run: Runner = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { cwd: opts.cwd, timeout: opts.timeoutMs ?? 30000, env: opts.env ?? childEnv(), maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
        const code = e ? (typeof e.code === 'number' ? e.code : null) : 0;
        // A child the time limit killed has no exit code (`code` null); other failures of the runner have a string one.
        const error = e?.killed && typeof e.code !== 'string' ? 'timeout' : e && typeof e.code !== 'number' ? String(e.message || e.code) : null;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error });
      },
    );
    if (opts.input !== undefined) {
      // A child that ends without reading a large input breaks the pipe (EPIPE): the callback above already has the outcome.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(opts.input);
    }
  });

export type Spawner = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
export const spawnProcess: Spawner = (cmd, args, opts) => spawn(cmd, args, { env: childEnv(), windowsHide: true, ...opts });
