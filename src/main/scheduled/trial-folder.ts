// The folder a trial may read: a copy of what is committed in the org's folder and nothing else, so that it holds what the
// task itself would find in the repository. Nothing is ever written to the org's folder.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { childEnv, run, type Runner } from '../system/exec';

const CLONE_TIMEOUT_MS = 60_000;

export interface PrepareOptions {
  run?: Runner;
  timeoutMs?: number;
}

const real = (p: string): string => {
  try {
    return fs.realpathSync(p);
  } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(real(parent), path.basename(p));
  }
};

function hasSymlink(dir: string): boolean {
  return fs.readdirSync(dir).some((name) => {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file);
    return stat.isSymbolicLink() || (stat.isDirectory() && hasSymlink(file));
  });
}

const remove = (p: string): void => fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });

/**
 * Makes `dest`, absent or an empty folder, a copy of the last commit of `hq`, without `.git` and without symlinks (a committed
 * one comes out as a plain file). False on any failure; what was made is then removed. Never throws.
 */
export async function prepareOrgFolder(hq: string, dest: string, opts: PrepareOptions = {}): Promise<boolean> {
  let ours = false;
  let ok = false;
  try {
    if (!path.isAbsolute(hq) || !path.isAbsolute(dest)) return false;
    const rel = path.relative(real(hq), real(dest));
    if (rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))) return false;
    if (fs.existsSync(dest) && (!fs.lstatSync(dest).isDirectory() || fs.readdirSync(dest).length > 0)) return false;
    ours = true;
    const r = await (opts.run ?? run)(
      'git',
      [
        '-c', 'core.symlinks=false',
        '-c', 'core.hooksPath=/dev/null',
        'clone', '--quiet', '--depth', '1', '--no-tags', '--single-branch', '--template=',
        pathToFileURL(hq).href,
        dest,
      ],
      { timeoutMs: opts.timeoutMs ?? CLONE_TIMEOUT_MS, env: childEnv({ GIT_LFS_SKIP_SMUDGE: '1', GIT_TERMINAL_PROMPT: '0' }) },
    );
    if (r.code !== 0 || r.error) return false;
    remove(path.join(dest, '.git'));
    ok = !hasSymlink(dest);
    return ok;
  } catch {
    return false;
  } finally {
    if (ours && !ok) {
      try {
        remove(dest);
      } catch {
        // nothing to clean
      }
    }
  }
}
