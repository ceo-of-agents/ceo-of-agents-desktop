// The temporary working folders of a scheduled call, of a trial (which can hold a copy of the org), of an install and of the script
// of a sign-in in Terminal: made, removed, and
// swept at app start for what a crash or a lock left behind. No process is ever ended here.
import fs from 'node:fs';
import path from 'node:path';

export type TempFolderKind = 'scheduled' | 'trial' | 'install' | 'signin';

/**
 * `coa-<kind>-<pid of the app that owns it>-` and the six random characters of `fs.mkdtempSync`. Versions before the pid left
 * it out (no owner group). The temp folder is shared, so a sweep must know whether a folder is in use.
 */
const TEMP_FOLDER = /^coa-(?:scheduled|trial|install|signin)-(?:(\d+)-)?[A-Za-z0-9]{6}$/;
/** Far longer than a call or a trial takes, also one of an older app, with no owner in its name. */
export const LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000;
/** What holds a folder (on Windows, mostly) usually lets go within a few seconds. */
const REMOVE_WAITS_MS = [500, 2_000, 10_000, 30_000];

/**
 * True unless no process has this pid (a process of another user answers EPERM: it is alive). A pid the system has given to
 * another process only keeps the folder until a later start.
 */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export const makeTempFolder = (base: string, kind: TempFolderKind): string => fs.mkdtempSync(path.join(base, `coa-${kind}-${process.pid}-`));

export interface RemoveOptions {
  rm?: (dir: string) => Promise<void>;
  /** Before each further attempt. */
  waits?: readonly number[];
  log?: (line: string) => void;
}

/** The short retries (0.6 s) are for a process that was stopped just now: on Windows it lets go of its folder a moment later. */
const removeAll = (dir: string): Promise<void> => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

/** `first` settles after the first attempt; `done` after the last one, and says whether the folder went. Neither rejects. */
export function startRemoval(dir: string, { rm = removeAll, waits = REMOVE_WAITS_MS, log = console.error }: RemoveOptions = {}): { first: Promise<void>; done: Promise<boolean> } {
  let code = 'unknown';
  const attempt = async (): Promise<boolean> => {
    try {
      await rm(dir);
      return true;
    } catch (e) {
      const found = (e as NodeJS.ErrnoException | null | undefined)?.code;
      code = typeof found === 'string' ? found : 'unknown';
      return code === 'ENOENT';
    }
  };
  const first = attempt();
  const done = first.then(async (gone) => {
    for (const ms of waits) {
      if (gone) break;
      await new Promise<void>((r) => void setTimeout(r, ms).unref());
      gone = await attempt();
    }
    if (!gone) {
      try {
        // The code only: a path or a message could name the org.
        log(`temporary folder not removed (${code})`);
      } catch {
        // logging is best effort
      }
    }
    return gone;
  });
  return { first: first.then(() => undefined), done };
}

/** Answers after the first attempt, so that a held folder never delays the caller; the others go on behind. Never rejects. */
export const removeTempFolder = (dir: string, opts?: RemoveOptions): Promise<void> => startRemoval(dir, opts).first;

export interface SweepOptions extends RemoveOptions {
  /** The owner a folder must have; this user's, where the system has one. */
  uid?: number;
}

/**
 * Deletes the folders of calls and trials left in the temp folder: only real folders of these exact name shapes, owned by this
 * user, whose owning process (if named) is gone, last changed `LEFTOVER_AGE_MS` before `now`. Returns how many went, once
 * every attempt is over. Best effort, never throws.
 */
export async function sweepTempFolders(tmp: string, now: number, { uid = process.getuid?.(), ...opts }: SweepOptions = {}): Promise<number> {
  const removals: Promise<boolean>[] = [];
  try {
    for (const name of await fs.promises.readdir(tmp)) {
      const match = TEMP_FOLDER.exec(name);
      if (!match || (match[1] !== undefined && isAlive(Number(match[1])))) continue;
      const dir = path.join(tmp, name);
      try {
        // Right before the removal. A link is not a folder here, so its target is never reached.
        const st = await fs.promises.lstat(dir);
        if (!st.isDirectory() || (uid !== undefined && st.uid !== uid) || st.mtimeMs >= now - LEFTOVER_AGE_MS) continue;
        const removal = startRemoval(dir, opts);
        removals.push(removal.done);
        await removal.first;
      } catch {
        // gone meanwhile, or unreadable
      }
    }
  } catch {
    // best effort
  }
  return (await Promise.all(removals)).filter(Boolean).length;
}
