// What "Try again" does with the files a failed setup left: they are moved (renamed, never deleted) to a new folder next to
// the one they were in. Only what was not there when the run started moves: the run records that first.
import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../shared/strings';

/** What a folder held when a run started: names, and `.claude/<name>` for what is inside `.claude`. Empty for a folder that did not exist. */
export interface FolderSnapshot {
  dir: string;
  before: ReadonlySet<string>;
}

export type SetAside =
  /** `movedTo` null: there was nothing to move. */
  | { ok: true; movedTo: string | null }
  /** `partly`: the folder that still holds some files, when they could not be moved back either; else nothing moved. */
  | { ok: false; partly: string | null };

const isRealDir = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** The names in the folder and in its `.claude`; none for a folder that is not there. Throws when it cannot be listed. */
function listNames(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const top = fs.readdirSync(dir);
  const claude = path.join(dir, '.claude');
  return isRealDir(claude) ? [...top, ...fs.readdirSync(claude).map((n) => `.claude/${n}`)] : top;
}

export function snapshotFolder(dir: string): FolderSnapshot {
  return { dir, before: new Set(listNames(dir)) };
}

/** The names to move: new since the start, macOS's own `.DS_Store` aside. A new folder moves whole. */
function leftovers({ dir, before }: FolderSnapshot): string[] {
  return listNames(dir).filter((name) => {
    if (before.has(name) || path.posix.basename(name) === '.DS_Store') return false;
    return !name.startsWith('.claude/') || before.has('.claude');
  });
}

/** Makes `<name> (unfinished <date>)` next to the folder, with a number after it while the name is taken. */
function makeSibling(dir: string, date: string): string {
  const base = t('setup.unfinishedFolder', { name: path.basename(dir), date });
  for (let n = 1; ; n++) {
    const target = path.join(path.dirname(dir), n === 1 ? base : `${base} ${n}`);
    try {
      fs.mkdirSync(target);
      return target;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 100) throw e;
    }
  }
}

export function localDate(now: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export function setAsideLeftovers(snapshot: FolderSnapshot, date: string = localDate()): SetAside {
  const { dir } = snapshot;
  let names: string[];
  let target: string;
  try {
    names = leftovers(snapshot);
    if (names.length === 0) return { ok: true, movedTo: null };
    // A folder that became a link since the start is not the one the app saw.
    if (!isRealDir(dir)) return { ok: false, partly: null };
    target = makeSibling(dir, date);
  } catch {
    return { ok: false, partly: null };
  }
  const moved: string[] = [];
  try {
    for (const name of names) {
      if (name.startsWith('.claude/')) fs.mkdirSync(path.join(target, '.claude'), { recursive: true });
      fs.renameSync(path.join(dir, name), path.join(target, name));
      moved.push(name);
    }
    return { ok: true, movedTo: target };
  } catch {
    let back = true;
    for (const name of moved.reverse()) {
      try {
        fs.renameSync(path.join(target, name), path.join(dir, name));
      } catch {
        back = false;
      }
    }
    // Only folders this function made, and only while they are empty (`rmdir` refuses anything else).
    for (const made of [path.join(target, '.claude'), target]) {
      try {
        fs.rmdirSync(made);
      } catch {
        // not there, or it still holds something
      }
    }
    return { ok: false, partly: back ? null : target };
  }
}
