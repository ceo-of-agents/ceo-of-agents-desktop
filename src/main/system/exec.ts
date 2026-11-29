// The only place that runs child processes for one-shot commands. Long-lived claude sessions use spawn in claude/session.ts;
// a command the user runs from the chat with "!" uses system/user-command.ts.
import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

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

export interface ChildEnvOptions {
  platform?: NodeJS.Platform;
  /** The environment to start from (default: this process's). */
  env?: NodeJS.ProcessEnv;
}

/** Environment for child processes: the app's own environment plus the usual bin folders on PATH. */
export function childEnv(extra: NodeJS.ProcessEnv = {}, o: ChildEnvOptions = {}): NodeJS.ProcessEnv {
  const platform = o.platform ?? process.platform;
  const base = { ...(o.env ?? process.env) };
  const win = platform === 'win32';
  // Windows names are case-insensitive: write back to the key that exists (`Path`), never leave two variants.
  const key = (win && Object.keys(base).find((k) => k.toLowerCase() === 'path')) || 'PATH';
  const delimiter = win ? path.win32.delimiter : path.posix.delimiter;
  const parts = (base[key] || '').split(delimiter).filter(Boolean);
  for (const d of usualBinDirs(os.homedir(), platform, base)) if (!parts.includes(d)) parts.push(d);
  return { ...base, [key]: parts.join(delimiter), GIT_TERMINAL_PROMPT: '0', ...extra };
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
        const error = e && typeof e.code !== 'number' ? String(e.message || e.code) : e?.killed ? 'timeout' : null;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error });
      },
    );
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });

export type Spawner = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
export const spawnProcess: Spawner = (cmd, args, opts) => spawn(cmd, args, { env: childEnv(), windowsHide: true, ...opts });
