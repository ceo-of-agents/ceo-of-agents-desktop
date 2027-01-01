// The embeddable Python shipped inside the Windows app (`resources\python`, fetched at the version pinned in python-pin.json
// by scripts/fetch-python.mjs), and where it sits on the PATH of everything the app starts (`childEnv` in exec.ts).
// exec.ts imports this file, so this file imports nothing of the app at run time: the runner is handed in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Runner, RunResult } from './exec';

/** Development and test override: a folder laid out like `resources\python`, used as the bundled copy. */
export const BUNDLED_PYTHON_ENV = 'COA_BUNDLED_PYTHON_DIR';
/** The two folders that go on PATH, one name each (the same names as in scripts/fetch-python.mjs). */
export const PYTHON3_DIR = 'as-python3';
export const PYTHON_DIR = 'as-python';
const STUB_TIMEOUT_MS = 5000;
const OWN3_TIMEOUT_MS = 10_000;
const HEALTH_TIMEOUT_MS = 30_000;
/** The oldest Python the plugin's scripts run on, and the first one that writes UTF-8 on pipes by itself. */
const OLDEST_OWN = [3, 9] as const;
const UTF8_BY_DEFAULT = [3, 15] as const;
const OWN_NAMES = ['python.exe', 'python.bat', 'python.cmd'];
const VERSION_PROBE = "import sys;print('%d.%d'%sys.version_info[:2])";
const HEALTH_PROBE = "import json,hashlib;print('ok')";
const win = path.win32;

export interface BundledPython {
  /** The runtime; not on PATH. */
  dir: string;
  /** Offers only `python3`. */
  python3Dir: string;
  /** Offers only `python`. */
  pythonDir: string;
}

export interface BundledPythonInput {
  env?: NodeJS.ProcessEnv;
  resourcesPath: string;
  /** The answer of `isPackagedBuild`. */
  packaged: boolean;
}

/**
 * Pure lookup: the environment override, else the packaged app's resources folder; Windows only. Whether the files are there
 * and work is the health check's job: a packaged app with a missing copy has a broken one, not none.
 */
export function findBundledPython(i: BundledPythonInput, platform: NodeJS.Platform = process.platform): BundledPython | null {
  if (platform !== 'win32') return null;
  const dir = (i.env ?? process.env)[BUNDLED_PYTHON_ENV] || (i.packaged ? win.join(i.resourcesPath, 'python') : '');
  return dir ? { dir, python3Dir: win.join(dir, PYTHON3_DIR), pythonDir: win.join(dir, PYTHON_DIR) } : null;
}

/** A PATH entry as it is compared: Windows ignores case, a trailing backslash and quotes around it. */
const folderKey = (p: string): string => win.normalize(p.replaceAll('"', '')).replace(/\\+$/, '').toLowerCase();
const ourFolders = (b: BundledPython): string[] => [b.dir, b.python3Dir, b.pythonDir].map(folderKey);
const inWindowsApps = (dir: string): boolean => /\\microsoft\\windowsapps$/.test(folderKey(dir));

export interface OwnPythonInput {
  pathValue: string;
  home: string;
  bundled: BundledPython;
  runner: Runner;
  /** The environment the person's own files are run with (the app's, without the shipped folders). */
  env?: NodeJS.ProcessEnv;
  /** The names in a folder, empty when it cannot be read. Listing also shows the Store's links, which `stat` cannot open. */
  list?: (dir: string) => Promise<string[]>;
}

const listFolder = (dir: string): Promise<string[]> => fs.promises.readdir(dir).catch(() => []);

/** The folders of PATH that can hold the person's own Python: absolute and not ours, in order. */
const ownFolders = (o: OwnPythonInput): string[] => {
  const ours = ourFolders(o.bundled);
  return o.pathValue
    .split(win.delimiter)
    .map((entry) => entry.replaceAll('"', ''))
    .filter((dir) => win.isAbsolute(dir) && !ours.includes(folderKey(dir)));
};

/** A run that did what it was asked, or null (also when the file cannot be started at all). */
async function ran(o: OwnPythonInput, cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult | null> {
  try {
    const r = await o.runner(cmd, args, { cwd, timeoutMs, ...(o.env ? { env: o.env } : {}) });
    return r.code === 0 && !r.error ? r : null;
  } catch {
    return null;
  }
}

/**
 * Whether the person has a working `python`: the first folder on PATH that holds one decides. Inside `Microsoft\WindowsApps`
 * it may be the Store shortcut, which only prints a hint, so that file is run once; when it does not work the answer is no,
 * because the name reaches it in their terminal too and ours has to come before it.
 */
export async function hasOwnPython(o: OwnPythonInput): Promise<boolean> {
  const list = o.list ?? listFolder;
  for (const dir of ownFolders(o)) {
    const names = await list(dir);
    const found = OWN_NAMES.map((n) => names.find((f) => f.toLowerCase() === n)).find((f) => f !== undefined);
    if (!found) continue;
    if (!inWindowsApps(dir)) return true;
    const r = await ran(o, win.join(dir, found), ['-c', "print('ok')"], o.home, STUB_TIMEOUT_MS);
    return r?.stdout.trim() === 'ok';
  }
  return false;
}

export type PythonVersion = [major: number, minor: number];

/** "3.12" (the version probe) or "Python 3.12.1" (`-V`), on a line of its own; null for anything else. */
export function parsePythonVersion(text: string): PythonVersion | null {
  const m = /^(?:Python )?(\d+)\.(\d+)(?:\.[\w+]+)?[ \t]*\r?$/m.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const atLeast = ([major, minor]: PythonVersion, [m, n]: readonly [number, number]): boolean => major > m || (major === m && minor >= n);

export interface OwnPython3 {
  version: PythonVersion;
  /** A Store shortcut that does not work comes before it on PATH, so `python3` would not reach it. */
  behindStub: boolean;
}

/**
 * The person's own `python3`, working and 3.9 or newer, or null: the first PATH folder with `python3.exe`, or with an
 * extensionless `python3` next to `python3.bat` or `.cmd` (pyenv-win style shims; Git Bash, which runs the hooks, does not
 * find a `.bat` alone). It is always run. The script runs from its own folder, so that no path is part of a cmd string.
 */
export async function findOwnPython3(o: OwnPythonInput): Promise<OwnPython3 | null> {
  const list = o.list ?? listFolder;
  const cmd = win.join((o.env ?? process.env).SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  let behindStub = false;
  for (const dir of ownFolders(o)) {
    const names = (await list(dir)).map((f) => f.toLowerCase());
    const script = names.includes('python3') ? ['python3.bat', 'python3.cmd'].find((f) => names.includes(f)) : undefined;
    let r: RunResult | null;
    if (names.includes('python3.exe')) r = await ran(o, win.join(dir, 'python3.exe'), ['-c', VERSION_PROBE], o.home, OWN3_TIMEOUT_MS);
    else if (script) r = await ran(o, cmd, ['/d', '/c', `.\\${script}`, '-V'], dir, OWN3_TIMEOUT_MS);
    else continue;
    const version = r && (parsePythonVersion(r.stdout) ?? parsePythonVersion(r.stderr));
    if (!version && inWindowsApps(dir)) {
      behindStub = true;
      continue;
    }
    return version && atLeast(version, OLDEST_OWN) ? { version, behindStub } : null;
  }
  return null;
}

/**
 * Why a shipped interpreter does not work, or null when it does. A first run can be slow (an antivirus reads the file), so a
 * run that times out is tried once more.
 */
export async function shippedFailure(exe: string, o: OwnPythonInput): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    let r: RunResult;
    try {
      r = await o.runner(exe, ['-c', HEALTH_PROBE], { cwd: o.home, timeoutMs: HEALTH_TIMEOUT_MS, ...(o.env ? { env: o.env } : {}) });
    } catch (e) {
      return `${exe}: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (r.code === 0 && !r.error && r.stdout.trim() === 'ok') return null;
    const timedOut = r.error === 'timeout' || Date.now() - started >= HEALTH_TIMEOUT_MS;
    if (timedOut && attempt === 0) continue;
    const reason = timedOut ? `no answer after ${HEALTH_TIMEOUT_MS / 1000} s` : r.error || r.stderr.trim() || `exit ${r.code}`;
    return `${exe}: ${reason.slice(0, 500)}`;
  }
}

/** What the checks found. */
export interface PythonChecks {
  ownPython3: OwnPython3 | null;
  ownPython: boolean;
  /** Why the shipped `python3` or `python` does not work; null when it does. */
  python3Failure: string | null;
  pythonFailure: string | null;
}

/** Where a shipped folder goes on PATH: before the person's folders, after them, or nowhere (it does not work). */
export type Place = 'first' | 'last' | 'out';
export interface PythonPlan {
  python3: Place;
  python: Place;
}

/** The person's `python3` stays theirs: it works, it is new enough and it is the one the name reaches. */
const keptOwnPython3 = (c: PythonChecks): boolean => !!c.ownPython3 && !c.ownPython3.behindStub;

/** `null`: the checks have not ended, so the shipped ones come first. */
export function planPython(c: PythonChecks | null): PythonPlan {
  if (!c) return { python3: 'first', python: 'first' };
  return {
    python3: c.python3Failure !== null ? 'out' : keptOwnPython3(c) ? 'last' : 'first',
    python: c.pythonFailure !== null ? 'out' : c.ownPython ? 'last' : 'first',
  };
}

export type Python3State = 'own' | 'shipped' | 'none';

/** Which `python3` the scripts get. */
export function python3State(c: PythonChecks): Python3State {
  if (keptOwnPython3(c)) return 'own';
  return c.python3Failure === null ? 'shipped' : 'none';
}

/**
 * The plugin's scripts print and read UTF-8 on pipes, which Python does by default only from 3.15, so an older own `python3`
 * is told to. Their files are opened with an explicit encoding, so nothing wider is set (PYTHONUTF8 would change how the
 * person's own scripts read files), and nothing at all when the person already chose.
 */
export function needsIoEncoding(c: PythonChecks | null, env: NodeJS.ProcessEnv): boolean {
  if (!c?.ownPython3 || !keptOwnPython3(c) || atLeast(c.ownPython3.version, UTF8_BY_DEFAULT)) return false;
  return !Object.keys(env).some((k) => /^python(ioencoding|utf8)$/i.test(k));
}

/** `pathValue` with the shipped folders placed as the plan says (Windows only). */
export function pathWithPython(
  pathValue: string,
  bundled: BundledPython | null,
  plan: PythonPlan,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== 'win32' || !bundled) return pathValue;
  const ours = ourFolders(bundled);
  const rest = pathValue.split(win.delimiter).filter((p) => p && !ours.includes(folderKey(p)));
  const at = (place: Place): string[] => [...(plan.python3 === place ? [bundled.python3Dir] : []), ...(plan.python === place ? [bundled.pythonDir] : [])];
  return [...at('first'), ...rest, ...at('last')].join(win.delimiter);
}

interface State {
  bundled: BundledPython;
  input: OwnPythonInput;
  checks: PythonChecks | null;
  running: Promise<void> | null;
}

let current: State | null = null;
let ready: Promise<void> = Promise.resolve();

async function check(state: State): Promise<void> {
  const o = state.input;
  const [ownPython3, ownPython, python3Failure, pythonFailure] = await Promise.all([
    findOwnPython3(o).catch(() => null),
    hasOwnPython(o).catch(() => false),
    shippedFailure(win.join(state.bundled.python3Dir, 'python3.exe'), o),
    shippedFailure(win.join(state.bundled.pythonDir, 'python.exe'), o),
  ]);
  state.checks = { ownPython3, ownPython, python3Failure, pythonFailure };
}

const start = (state: State): Promise<void> => {
  state.running ??= check(state)
    .catch(() => undefined)
    .finally(() => {
      state.running = null;
    });
  return (ready = state.running);
};

/**
 * Called once at startup. Finds the bundled copy and starts the checks (the person's own Python, and whether the shipped one
 * works) without waiting for them: until they end, the shipped one comes first.
 */
export function initBundledPython(
  i: BundledPythonInput,
  runner: Runner,
  platform: NodeJS.Platform = process.platform,
  list?: OwnPythonInput['list'],
): void {
  current = null;
  ready = Promise.resolve();
  const bundled = findBundledPython(i, platform);
  if (!bundled) return;
  const env = i.env ?? process.env;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  current = { bundled, checks: null, running: null, input: { pathValue: (key && env[key]) || '', home: os.homedir(), bundled, runner, env, list } };
  void start(current);
}

/** Settles when the checks have ended. Each run in them has a time limit. */
export const bundledPythonReady = (): Promise<void> => ready;

/** Runs the checks again ("Check again"); until they end, the last answer stands. */
export const recheckBundledPython = (): Promise<void> => (current ? start(current) : ready);

/** Which `python3` the scripts get; null without a bundled copy and while the first checks run. */
export const bundledPython3State = (): Python3State | null => (current?.checks ? python3State(current.checks) : null);

/** Why no `python3` works for the scripts (the raw reason), or null when one does. */
export const bundledPythonProblem = (): string | null => (bundledPython3State() === 'none' ? (current?.checks?.python3Failure ?? null) : null);

/** The PATH a child of the app gets, as far as Python goes. Unchanged without a bundled copy and outside Windows. */
export const withBundledPython = (pathValue: string, platform: NodeJS.Platform = process.platform): string =>
  pathWithPython(pathValue, current?.bundled ?? null, planPython(current?.checks ?? null), platform);

/** What Python changes in the environment of a child of the app: its PATH, and for an older own `python3` the pipe encoding. */
export function applyBundledPython(env: NodeJS.ProcessEnv, pathKey: string, platform: NodeJS.Platform): void {
  env[pathKey] = withBundledPython(env[pathKey] ?? '', platform);
  if (platform === 'win32' && needsIoEncoding(current?.checks ?? null, env)) env.PYTHONIOENCODING = 'utf-8';
}
