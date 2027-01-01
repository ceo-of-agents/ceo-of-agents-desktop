// CI smoke hook: when COA_SMOKE_FILE names an absolute path, the first prerequisite check at startup is written there as a small JSON report.
// Only the fields below are written: no account data, no paths other than the claude binary's.
// Fields: ok, platform, packaged, claude { found, path, version, supported }, git { found, version }, bundledPlugin { found, version }.
// On Windows also python { python3, python } (what a child of the app runs under each name, with its path), path (its PATH),
// pythonIoEncoding (its PYTHONIOENCODING, or null) and pythonState (which python3 the app's scripts get).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { PrereqStatus } from '../../shared/types';
import { bundledPython3State, bundledPythonReady, type Python3State } from './bundled-python';
import { childEnv, run, type Runner } from './exec';

export const SMOKE_FILE_ENV = 'COA_SMOKE_FILE';

export interface SmokeOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  packaged: boolean;
  /** The plugin bundled in the app (null when none); only its version is reported. */
  bundledPlugin?: () => { version: string } | null;
  /** What children of the app run as Python (Windows only). */
  python?: PythonReport;
  /** Runs the Python probes. */
  runner?: Runner;
}

export type PythonProbe = { executable: string; version: string; utf8Mode: number; encoding: string; isolated: number } | { error: string };

export interface PythonReport {
  python: { python3: PythonProbe; python: PythonProbe };
  path: string;
  pythonIoEncoding: string | null;
  pythonState: Python3State | null;
}

const PROBE =
  'import json,sys;print(json.dumps({"executable":sys.executable,"version":"%d.%d.%d"%sys.version_info[:3],' +
  '"utf8Mode":sys.flags.utf8_mode,"encoding":sys.stdout.encoding,"isolated":sys.flags.isolated}))';

async function probe(name: string, env: NodeJS.ProcessEnv, runner: Runner): Promise<PythonProbe> {
  try {
    const r = await runner(name, ['-c', PROBE], { env, cwd: os.homedir(), timeoutMs: 30_000 });
    if (r.code !== 0 || r.error) return { error: r.error ?? `exit ${r.code}: ${r.stderr.trim().slice(0, 300)}` };
    return JSON.parse(r.stdout) as PythonProbe;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Runs `python3` and `python` by name with the environment children of the app get. */
export async function pythonReport(runner: Runner = run, env: NodeJS.ProcessEnv = childEnv()): Promise<PythonReport> {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  return {
    python: { python3: await probe('python3', env, runner), python: await probe('python', env, runner) },
    path: (key && env[key]) || '',
    pythonIoEncoding: env.PYTHONIOENCODING ?? null,
    pythonState: bundledPython3State(),
  };
}

/** Writes the report (tmp file, then rename) when the env asks for it. Returns whether it wrote. Never throws. */
export function writeSmokeReport(status: PrereqStatus, o: SmokeOptions): boolean {
  const file = (o.env ?? process.env)[SMOKE_FILE_ENV];
  if (!file || !path.isAbsolute(file)) return false;
  let bundled: { version: string } | null = null;
  try {
    bundled = o.bundledPlugin?.() ?? null;
  } catch {
    bundled = null;
  }
  const report = {
    ok: true,
    platform: o.platform ?? process.platform,
    packaged: o.packaged,
    claude: { found: status.claude.found, path: status.claude.path, version: status.claude.version, supported: status.claude.supported },
    git: { found: status.git.found, version: status.git.version },
    bundledPlugin: { found: bundled !== null, version: bundled?.version ?? null },
    ...o.python,
  };
  try {
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    console.warn('smoke report not written', e instanceof Error ? e.message : e);
    return false;
  }
}

/** Runs one prerequisite check and writes the report, only when COA_SMOKE_FILE is set. Once per call; call it once at startup. */
export async function runSmokeIfRequested(check: () => Promise<PrereqStatus>, o: SmokeOptions): Promise<boolean> {
  if (!(o.env ?? process.env)[SMOKE_FILE_ENV]) return false;
  try {
    const status = await check();
    if ((o.platform ?? process.platform) !== 'win32') return writeSmokeReport(status, o);
    await bundledPythonReady();
    return writeSmokeReport(status, { ...o, python: await pythonReport(o.runner) });
  } catch (e) {
    console.warn('smoke check failed', e instanceof Error ? e.message : e);
    return false;
  }
}
