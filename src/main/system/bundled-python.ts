// The embeddable Python shipped inside the Windows app (`resources\python`, fetched at the version pinned in python-pin.json
// by scripts/fetch-python.mjs), and where it sits on the PATH of everything the app starts (`childEnv` in exec.ts).
// exec.ts imports this file, so this file imports nothing of the app at run time: the runner is handed in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Runner } from './exec';

/** Development and test override: a folder laid out like `resources\python`, used as the bundled copy. */
export const BUNDLED_PYTHON_ENV = 'COA_BUNDLED_PYTHON_DIR';
/** The folder that offers only the name `python` (the same name as in scripts/fetch-python.mjs). */
export const PYTHON_ALIAS_DIR = 'as-python';
const STUB_TIMEOUT_MS = 5000;
const OWN_NAMES = ['python.exe', 'python.bat', 'python.cmd'];
const win = path.win32;

export interface BundledPython {
  /** Offers only `python3`. */
  dir: string;
  /** Offers only `python`. */
  aliasDir: string;
}

export interface BundledPythonInput {
  env?: NodeJS.ProcessEnv;
  resourcesPath: string;
  /** The answer of `isPackagedBuild`. */
  packaged: boolean;
}

/** Pure lookup: the environment override, else the packaged app's resources folder; Windows only, and only a complete layout. */
export function findBundledPython(
  i: BundledPythonInput,
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = fs.existsSync,
): BundledPython | null {
  if (platform !== 'win32') return null;
  const dir = (i.env ?? process.env)[BUNDLED_PYTHON_ENV] || (i.packaged ? win.join(i.resourcesPath, 'python') : '');
  if (!dir) return null;
  const aliasDir = win.join(dir, PYTHON_ALIAS_DIR);
  return exists(win.join(dir, 'python3.exe')) && exists(win.join(aliasDir, 'python.exe')) ? { dir, aliasDir } : null;
}

/** A PATH entry as it is compared: Windows ignores case, a trailing backslash and quotes around it. */
const folderKey = (p: string): string => win.normalize(p.replaceAll('"', '')).replace(/\\+$/, '').toLowerCase();

export interface OwnPythonInput {
  pathValue: string;
  home: string;
  bundled: BundledPython;
  runner: Runner;
  /** The names in a folder, empty when it cannot be read. Listing also shows the Store's links, which `stat` cannot open. */
  list?: (dir: string) => Promise<string[]>;
}

const listFolder = (dir: string): Promise<string[]> => fs.promises.readdir(dir).catch(() => []);

/**
 * Whether the person has a working `python`: the first folder on PATH that holds one. Inside `Microsoft\WindowsApps` it may
 * be the Store shortcut, which only prints a hint, so that file is run once; the search goes on when it does not work.
 */
export async function hasOwnPython(o: OwnPythonInput): Promise<boolean> {
  const ours = [folderKey(o.bundled.dir), folderKey(o.bundled.aliasDir)];
  const list = o.list ?? listFolder;
  for (const entry of o.pathValue.split(win.delimiter)) {
    const dir = entry.replaceAll('"', '');
    if (!win.isAbsolute(dir) || ours.includes(folderKey(dir))) continue;
    const names = await list(dir);
    const found = OWN_NAMES.map((n) => names.find((f) => f.toLowerCase() === n)).find((f) => f !== undefined);
    if (!found) continue;
    if (!/\\microsoft\\windowsapps$/.test(folderKey(dir))) return true;
    try {
      const r = await o.runner(win.join(dir, found), ['-c', "print('ok')"], { cwd: o.home, timeoutMs: STUB_TIMEOUT_MS });
      if (r.code === 0 && !r.error && r.stdout.trim() === 'ok') return true;
    } catch {
      // a file that cannot be started is not a working Python
    }
  }
  return false;
}

/**
 * `pathValue` with the shipped Python on it (Windows only). `python3` is always the shipped one, so its folder comes first:
 * the plugin's scripts need the UTF-8 output on pipes that Python has by default only from 3.15. The `python` folder comes
 * next when the person has no `python` of their own, else last, so that their projects keep theirs.
 */
export function pathWithPython(
  pathValue: string,
  bundled: BundledPython | null,
  own: boolean,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== 'win32' || !bundled) return pathValue;
  const ours = [folderKey(bundled.dir), folderKey(bundled.aliasDir)];
  const rest = pathValue.split(win.delimiter).filter((p) => p && !ours.includes(folderKey(p)));
  const parts = own ? [bundled.dir, ...rest, bundled.aliasDir] : [bundled.dir, bundled.aliasDir, ...rest];
  return parts.join(win.delimiter);
}

let current: { bundled: BundledPython; own: boolean } | null = null;
let ready: Promise<void> = Promise.resolve();

/**
 * Called once at startup. Finds the bundled copy and starts the search for the person's own `python` without waiting for
 * it: until it ends, and when it fails, the shipped one comes first.
 */
export function initBundledPython(
  i: BundledPythonInput,
  runner: Runner,
  platform: NodeJS.Platform = process.platform,
  exists?: (file: string) => boolean,
  list?: OwnPythonInput['list'],
): void {
  current = null;
  ready = Promise.resolve();
  const bundled = findBundledPython(i, platform, exists);
  if (!bundled) return;
  const state = { bundled, own: false };
  current = state;
  const env = i.env ?? process.env;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  ready = hasOwnPython({ pathValue: (key && env[key]) || '', home: os.homedir(), bundled, runner, list }).then(
    (own) => {
      state.own = own;
    },
    () => undefined,
  );
}

/** Settles when the search for the person's own `python` has ended. */
export const bundledPythonReady = (): Promise<void> => ready;

/** The PATH a child of the app gets, as far as Python goes. Unchanged without a bundled copy and outside Windows. */
export const withBundledPython = (pathValue: string, platform: NodeJS.Platform = process.platform): string =>
  pathWithPython(pathValue, current?.bundled ?? null, current?.own ?? false, platform);
