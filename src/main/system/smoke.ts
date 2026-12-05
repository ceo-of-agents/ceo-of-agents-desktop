// CI smoke hook: when COA_SMOKE_FILE names an absolute path, the first prerequisite check at startup is written there as a small JSON report.
// Only the fields below are written: no account data, no paths other than the claude binary's.
// Fields: ok, platform, packaged, claude { found, path, version, supported }, git { found, version }, bundledPlugin { found, version }.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { PrereqStatus } from '../../shared/types';

export const SMOKE_FILE_ENV = 'COA_SMOKE_FILE';

export interface SmokeOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  packaged: boolean;
  /** The plugin bundled in the app (null when none); only its version is reported. */
  bundledPlugin?: () => { version: string } | null;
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
    return writeSmokeReport(await check(), o);
  } catch (e) {
    console.warn('smoke check failed', e instanceof Error ? e.message : e);
    return false;
  }
}
