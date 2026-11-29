import fs from 'node:fs';
import path from 'node:path';
import { DEV } from '../config';
import { run, usualBinDirs, windowsClaudeDirs, type Runner } from './exec';

export interface LocateOptions {
  devBin?: string | null;
  dirs?: string[];
  isExecutable?: (p: string) => boolean;
  runner?: Runner;
  platform?: NodeJS.Platform;
  /** Windows: the environment whose `Path` is scanned (tests). */
  env?: NodeJS.ProcessEnv;
}

export interface LocateResult {
  path: string | null;
  /** Windows only: nothing spawnable was found, but `claude.cmd` (an npm script shim) was. It cannot be started without a shell. */
  shimOnly: boolean;
}

function defaultIsExecutable(p: string): boolean {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function locateWindows(opts: LocateOptions, isExec: (p: string) => boolean): Promise<LocateResult> {
  const w = path.win32;
  let shim = false;
  for (const dir of opts.dirs ?? windowsClaudeDirs()) {
    const exe = w.join(dir, 'claude.exe');
    if (isExec(exe)) return { path: exe, shimOnly: false };
    if (isExec(w.join(dir, 'claude.cmd'))) shim = true;
  }
  // Scan PATH ourselves: where.exe searches the current directory first, which could run a planted claude.exe.
  const env = opts.env ?? process.env;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const seen = new Set<string>();
  for (const raw of (key ? env[key] ?? '' : '').split(';')) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1').trim();
    if (!dir || dir.startsWith('.') || !w.isAbsolute(dir)) continue;
    const id = dir.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    const exe = w.join(dir, 'claude.exe');
    if (isExec(exe)) return { path: exe, shimOnly: false };
    if (isExec(w.join(dir, 'claude.cmd')) || isExec(w.join(dir, 'claude.bat'))) shim = true;
  }
  return { path: null, shimOnly: shim };
}

/** Finds the claude binary: dev override, usual folders, then the login shell's PATH (on Windows: the absolute entries of `Path`, scanned here, never the current directory). */
export async function locateClaudeDetailed(opts: LocateOptions = {}): Promise<LocateResult> {
  const isExec = opts.isExecutable ?? defaultIsExecutable;
  const dev = opts.devBin === undefined ? DEV.claudeBin : opts.devBin;
  if (dev) return { path: dev, shimOnly: false };
  if ((opts.platform ?? process.platform) === 'win32') return locateWindows(opts, isExec);
  for (const dir of opts.dirs ?? usualBinDirs()) {
    const p = path.posix.join(dir, 'claude');
    if (isExec(p)) return { path: p, shimOnly: false };
  }
  const r = await (opts.runner ?? run)('/bin/zsh', ['-lc', 'command -v claude'], { timeoutMs: 5000 });
  if (r.code !== 0 || r.error) return { path: null, shimOnly: false };
  const line = r.stdout.trim().split('\n').pop()?.trim() ?? '';
  return { path: line.startsWith('/') && isExec(line) ? line : null, shimOnly: false };
}

export async function locateClaude(opts: LocateOptions = {}): Promise<string | null> {
  return (await locateClaudeDetailed(opts)).path;
}
