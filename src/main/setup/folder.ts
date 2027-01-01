// The folder a new hq is written into. The setup wizard's Step 0 (skills/init-fleet/SKILL.md) runs `ls -A` (and `ls -A .claude`) and stops
// when it finds anything other than `.git` and `.claude/settings.json`: so `.DS_Store` counts, here and inside `.claude` too.
// The app adds one rule of its own: nothing may be a symbolic link (the wizard would write through it, somewhere else).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface FolderCheck {
  ok: boolean;
  /** What blocks (names relative to the folder); empty when ok, and also when the folder is missing. */
  entries: string[];
  /** The folder does not exist or is not a folder. */
  missing?: boolean;
  /** The folder itself, or `.git`, `.claude` or `.claude/settings.json` in it, is a symbolic link. */
  symlink?: boolean;
}

const isLink = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

export function checkSetupFolder(dir: string): FolderCheck {
  let names: string[];
  try {
    if (isLink(dir)) return { ok: false, entries: [], symlink: true };
    if (!fs.statSync(dir).isDirectory()) return { ok: false, entries: [], missing: true };
    names = fs.readdirSync(dir);
  } catch {
    return { ok: false, entries: [], missing: true };
  }
  const blocking: string[] = [];
  let symlink = false;
  for (const name of names.sort()) {
    if (name === '.git') {
      if (isLink(path.join(dir, name))) {
        symlink = true;
        blocking.push(name);
      }
      continue;
    }
    if (name === '.claude') {
      if (isLink(path.join(dir, name))) {
        symlink = true;
        blocking.push(name);
        continue;
      }
      let inner: string[] = [];
      try {
        inner = fs.readdirSync(path.join(dir, '.claude'));
      } catch {
        blocking.push(name);
        continue;
      }
      for (const n of inner.sort()) {
        if (n !== 'settings.json') blocking.push(`.claude/${n}`);
        else if (isLink(path.join(dir, '.claude', n))) {
          symlink = true;
          blocking.push(`.claude/${n}`);
        }
      }
      continue;
    }
    blocking.push(name);
  }
  return { ok: blocking.length === 0, entries: blocking, ...(symlink ? { symlink: true } : {}) };
}

/** The holding's policies repo folder must be a new place of its own: never the picked folder or inside it, and empty (a `.git` aside) when it exists. */
export type PoliciesPathProblem = 'inside' | 'notEmpty';

/** The real path of the nearest folder that exists, with the missing rest appended (so a not yet created path compares like the real one). */
function resolveLoose(p: string): string {
  const rest: string[] = [];
  let cur = path.resolve(p);
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.join(cur, ...rest);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

export function expandHome(p: string): string {
  const home = os.homedir();
  return p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
}

export function checkPoliciesPath(folder: string, policiesPath: string): PoliciesPathProblem | null {
  const target = resolveLoose(expandHome(policiesPath));
  const rel = path.relative(resolveLoose(folder), target);
  if (rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))) return 'inside';
  try {
    const st = fs.statSync(target);
    // A lone `.git` is what an earlier try leaves: the plugin accepts it too.
    if (!st.isDirectory() || fs.readdirSync(target).some((n) => n !== '.git' || isLink(path.join(target, n)))) return 'notEmpty';
  } catch {
    // does not exist yet: fine
  }
  return null;
}

/** True when `dir` is an absolute path to a folder the app can list. The listing is also what makes macOS ask for access to Documents, Desktop or iCloud Drive; a decline makes it fail. */
export function canReadNotesFolder(dir: string): boolean {
  try {
    if (!path.isAbsolute(dir) && !/^[A-Za-z]:[\\/]/.test(dir)) return false;
    if (!fs.statSync(dir).isDirectory()) return false;
    fs.readdirSync(dir);
    return true;
  } catch {
    return false;
  }
}
