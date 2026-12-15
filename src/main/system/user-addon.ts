// The add-on the app itself installed for this user (during Get ready, before any org folder existed), and its cleanup.
// The record lives in the app's own data folder, never in an org folder. A user-scope copy without a record is the
// user's own and is never touched.
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ID } from '../config';
import { run, type Runner } from './exec';
import { parsePluginList } from './plugin-scopes';

/** Where the record is kept inside the app's data folder. */
export const USER_ADDON_RECORD_FILE = 'user-scope-addon.json';

export interface UserAddonRecord {
  /** True when a record exists: the app installed the user-scope copy and has not removed it yet. */
  has(): boolean;
  set(): void;
  clear(): void;
}

/** The record as a small JSON file (`{ "installedAt": "<ISO time>" }`). Reads and writes never throw. */
export function fileUserAddonRecord(dataDir: string, now: () => Date = () => new Date()): UserAddonRecord {
  const file = path.join(dataDir, USER_ADDON_RECORD_FILE);
  return {
    has: () => fs.existsSync(file),
    set: () => {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ installedAt: now().toISOString() }) + '\n');
      } catch {
        // best effort: without a record the user-scope copy is simply left alone
      }
    },
    clear: () => {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // best effort: the next start tries again
      }
    },
  };
}

export type UserAddonCleanup = 'no-record' | 'waiting' | 'removed' | 'failed';

export interface UserAddonCleanupDeps {
  record: UserAddonRecord;
  runner?: Runner;
  log?: (line: string) => void;
}

function real(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

async function listEntries(claudePath: string, cwd: string, runner: Runner) {
  const r = await runner(claudePath, ['plugin', 'list', '--json'], { cwd, timeoutMs: 30000 });
  if (r.error || r.code !== 0) return null;
  try {
    const json: unknown = JSON.parse(r.stdout);
    return Array.isArray(json) ? parsePluginList(json, PLUGIN_ID) : null;
  } catch {
    return null;
  }
}

/** True when the user-scope copy is certainly there; false when it is certainly not; null when the list could not be read. */
export async function hasUserScopeCopy(claudePath: string, cwd: string, runner: Runner = run): Promise<boolean | null> {
  const entries = await listEntries(claudePath, cwd, runner);
  return entries === null ? null : entries.some((e) => e.scope === 'user');
}

/**
 * Removes the user-scope copy the app installed itself, once the org folder has the add-on at project scope. Nothing
 * happens without a record. A failure keeps the record (the next app start tries again) and never throws.
 */
export async function cleanupUserScopeAddon(claudePath: string, hqPath: string, deps: UserAddonCleanupDeps): Promise<UserAddonCleanup> {
  const { record, runner = run, log = () => undefined } = deps;
  if (!record.has()) return 'no-record';
  try {
    const entries = await listEntries(claudePath, hqPath, runner);
    if (entries === null) {
      log('user-scope add-on cleanup: the plugin list could not be read');
      return 'failed';
    }
    const here = (p: string | null): boolean => p !== null && real(p) === real(hqPath);
    if (!entries.some((e) => e.scope === 'project' && here(e.projectPath))) return 'waiting';
    if (!entries.some((e) => e.scope === 'user')) {
      record.clear(); // already gone (the user removed it): nothing left to clean
      return 'removed';
    }
    const res = await runner(claudePath, ['plugin', 'uninstall', PLUGIN_ID, '--scope', 'user'], { cwd: hqPath, timeoutMs: 60000 });
    if (res.error || res.code !== 0) {
      log(`user-scope add-on cleanup failed: ${(res.error || res.stderr || res.stdout).trim().slice(0, 300)}`);
      return 'failed';
    }
    record.clear();
    return 'removed';
  } catch (e) {
    log(`user-scope add-on cleanup failed: ${e instanceof Error ? e.message : String(e)}`);
    return 'failed';
  }
}
