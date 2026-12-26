// Which file a path written by an agent may open (pictures of answers, #272; the files an answer declares as results). Only files inside
// the hq folder and the registered repo folders, and for pictures the session's temporary folder (#301); links are resolved first. The
// folder check comes before anything else: every refusal is 'outside', whether or not the file exists. The isolated pages open their
// files with `openSameFile` (preview/files.ts). No Electron.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessionFolderRoot, type SessionFolder } from '../pictures/session-folder';

export interface AllowedRoots {
  hqPath: string;
  repoPaths: readonly string[];
  sessionFolder?: SessionFolder | null;
  /** The home folder (tests). */
  home?: string;
}

export type PathProblem = 'outside' | 'missing';
export type ResolvedPath = { ok: true; file: string } | { ok: false; problem: PathProblem };
export type OpenedPath = { ok: true; file: string; fd: number; size: number } | { ok: false; problem: PathProblem };

const MAX_SRC = 4096;
// Windows has no O_NOFOLLOW or O_NONBLOCK: 0 there, and the check after opening still applies.
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
const DEVICE_NAME = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i;

/** One id for a file however it is named: `file` is a resolved real path. It stands for the path where the window needs one. */
export const fileIdOf = (file: string): string => createHash('sha256').update(file).digest('hex').slice(0, 32);

const OUTSIDE = { ok: false, problem: 'outside' } as const;
const MISSING = { ok: false, problem: 'missing' } as const;

/** True when the text of a path is refused whatever is on disk. */
export function refusedSrc(src: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!src || src.length > MAX_SRC) return true;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(src)) return true;
  // UNC, `//host`, `\\?\` and `\\.\`.
  if (/^[\\/]{2}/.test(src)) return true;
  // A colon only after a drive letter at the start: no NTFS stream, no `C:name`, no scheme.
  if (src.replace(/^[A-Za-z]:(?=[\\/])/, '').includes(':')) return true;
  // `..` with either separator, on every system.
  if (src.split(/[\\/]/).includes('..')) return true;
  // A drive path names nothing on another system.
  if (platform !== 'win32') return /^[A-Za-z]:/.test(src);
  // Rooted without a drive: it depends on the current drive.
  if (/^[\\/]/.test(src)) return true;
  // Windows drops trailing dots and spaces of a name, and some names are devices in any folder.
  return src.split(/[\\/]/).some((s) => s !== '.' && (/[. ]$/.test(s) || DEVICE_NAME.test(s)));
}

/** `file` below `root` (or equal to it): the part below, else null. Text only; Windows paths ignore case. */
export function partBelow(root: string, file: string, paths: path.PlatformPath = path): string | null {
  const rel = paths.relative(root, file);
  return rel === '..' || rel.startsWith(`..${paths.sep}`) || paths.isAbsolute(rel) ? null : rel;
}

interface Root {
  given: string;
  real: string;
}

/** A folder that may be read from: absolute, there, and not a whole disk. */
function rootOf(folder: unknown): Root | null {
  try {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return null;
    const real = fs.realpathSync.native(folder);
    if (real === path.parse(real).root || !fs.statSync(real).isDirectory()) return null;
    return { given: path.resolve(folder), real };
  } catch {
    return null;
  }
}

const inside = (roots: readonly Root[], real: string): boolean => roots.some((r) => partBelow(r.real, real) !== null);

const notThere = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '');

/**
 * Follows `rel` below an allowed folder one name at a time: nothing is looked up below a point that is outside, so what is there
 * never shows in the answer.
 */
function walk(roots: readonly Root[], from: string, rel: string, folder = false): ResolvedPath {
  let real = from;
  for (const name of rel.split(path.sep).filter((s) => s !== '' && s !== '.')) {
    const next = path.join(real, name);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(next);
    } catch (e) {
      return notThere(e) ? MISSING : OUTSIDE;
    }
    try {
      // A link that leads nowhere, in a loop or where it cannot be read throws here.
      real = fs.realpathSync.native(next);
    } catch (e) {
      return !stat.isSymbolicLink() && notThere(e) ? MISSING : OUTSIDE;
    }
    if (!inside(roots, real)) return OUTSIDE;
  }
  try {
    const stat = fs.statSync(real);
    return (folder ? stat.isDirectory() : stat.isFile()) ? { ok: true, file: real } : MISSING;
  } catch (e) {
    return notThere(e) ? MISSING : OUTSIDE;
  }
}

function resolveOne(src: string, roots: readonly Root[], hq: Root | null, folder = false): ResolvedPath {
  if (refusedSrc(src)) return OUTSIDE;
  if (!path.isAbsolute(src)) return hq ? walk(roots, hq.real, path.normalize(src), folder) : OUTSIDE;
  const file = path.resolve(src);
  // The longest folder that holds it by its text, as registered or by its real path.
  let best: { root: Root; rel: string } | null = null;
  for (const root of roots) {
    for (const form of [root.given, root.real]) {
      const rel = partBelow(form, file);
      if (rel !== null && (!best || rel.length < best.rel.length)) best = { root, rel };
    }
  }
  return best ? walk(roots, best.root.real, best.rel, folder) : OUTSIDE;
}

function rootsOf({ hqPath, repoPaths, sessionFolder, home = os.homedir() }: AllowedRoots): { roots: Root[]; hq: Root | null } {
  const hq = rootOf(hqPath);
  // A repo folder that is the home folder, or holds it, is not a repo: it would open everything of the user's.
  const realHome = rootOf(home)?.real ?? path.resolve(home);
  const repos = repoPaths.map(rootOf).filter((r) => r !== null && partBelow(r.real, realHome) === null);
  return { hq, roots: [hq, ...repos, sessionFolderRoot(sessionFolder)].filter((r): r is Root => r !== null) };
}

/** The real folder a path names, by the same rules; `.` is the hq. The path is taken as written. Never throws. */
export function resolveAllowedFolder(src: string, opts: AllowedRoots): ResolvedPath {
  try {
    const { roots, hq } = rootsOf(opts);
    return resolveOne(src, roots, hq, true);
  } catch {
    return OUTSIDE;
  }
}

/** The real file a reference names. A relative path is under the hq; it is tried as written, then percent-decoded. Never throws. */
export function resolveAllowed(src: string, opts: AllowedRoots): ResolvedPath {
  try {
    if (typeof src !== 'string' || refusedSrc(src)) return OUTSIDE;
    const { roots, hq } = rootsOf(opts);
    const first = resolveOne(src, roots, hq);
    if (first.ok || first.problem !== 'missing') return first;
    let decoded = src;
    try {
      decoded = decodeURIComponent(src);
    } catch {
      // not percent-encoded
    }
    return decoded === src ? first : resolveOne(decoded, roots, hq);
  } catch {
    return OUTSIDE;
  }
}

/**
 * Opens `file` for reading without following a link at its end, then looks it up again: it must still be `allowed` and be the
 * file that was opened, so a swap between check and open is refused (null). The caller reads from `fd` only and closes it.
 * Throws what `fs` throws. Also used by the result pages (preview/files.ts).
 */
export function openSameFile(file: string, allowed: (real: string) => boolean): { fd: number; real: string; stat: fs.BigIntStats } | null {
  const fd = fs.openSync(file, OPEN_FLAGS);
  let keep = false;
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const real = fs.realpathSync.native(file);
    if (!allowed(real)) return null;
    const now = fs.statSync(real, { bigint: true });
    if (now.dev !== stat.dev || now.ino !== stat.ino) return null;
    keep = true;
    return { fd, real, stat };
  } finally {
    if (!keep) closeQuietly(fd);
  }
}

export function closeQuietly(fd: number): void {
  try {
    fs.closeSync(fd);
  } catch {
    // already closed
  }
}

/**
 * Resolves and opens the file for reading; the caller reads from `fd` only and closes it. After opening, the file is looked up again
 * and must still be inside and the one that was opened, so a swap between check and open is refused. Never throws.
 */
export function openAllowed(src: string, opts: AllowedRoots): OpenedPath {
  const found = resolveAllowed(src, opts);
  if (!found.ok) return found;
  try {
    const opened = openSameFile(found.file, (real) => inside(rootsOf(opts).roots, real));
    if (!opened) return OUTSIDE;
    if (opened.stat.isFile()) return { ok: true, file: opened.real, fd: opened.fd, size: Number(opened.stat.size) };
    closeQuietly(opened.fd);
    return MISSING;
  } catch (e) {
    return notThere(e) ? MISSING : OUTSIDE;
  }
}
