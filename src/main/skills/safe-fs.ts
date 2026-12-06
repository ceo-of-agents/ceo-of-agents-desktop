// Hardened file access for skills. Every path inside the hq is a list of folder names (built by the caller from fixed patterns
// and validated names, never from user input), every part is lstat-ed so a link anywhere on the way is refused, and nothing
// outside the hq (or outside the source's root) is read or written. A skill folder is copied file by file: links inside it are
// refused, not followed. Writes go to a temporary sibling and are renamed. Nothing here throws: a refusal is a typed result.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isIgnoredFile } from './fingerprint';
import { writeHqFileAtomic } from '../hq/hq-image';

/** The hard cap: a skill larger than this is refused (imports, scans and copies alike). Not the same as `LARGE_SKILL_BYTES`. */
export const MAX_SKILL_BYTES = 20 * 1024 * 1024;
export const MAX_SKILL_FILES = 500;
/** The ask-first threshold, not a cap: a copy into an org above this (and up to `MAX_SKILL_BYTES`) asks first, because the org folder keeps it twice (the copy and the original for comparing). */
export const LARGE_SKILL_BYTES = 5 * 1024 * 1024;
/** Text files are read up to this size for their content. */
export const MAX_TEXT_READ = 256 * 1024;

const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;

export type WalkProblem = 'symlink' | 'special' | 'tooManyFiles' | 'tooLarge' | 'unreadable';

export interface WalkedFile {
  /** Relative POSIX path. */
  path: string;
  abs: string;
  size: number;
  executable: boolean;
}

export interface Walk {
  files: WalkedFile[];
  bytes: number;
  problems: WalkProblem[];
}

/** The files of a skill folder in name order, depth first. Links and special files are not followed or listed (a problem each). Never throws. */
export function walkFolder(dir: string, limits: { maxFiles: number; maxBytes: number } = { maxFiles: MAX_SKILL_FILES, maxBytes: MAX_SKILL_BYTES }): Walk {
  const out: Walk = { files: [], bytes: 0, problems: [] };
  const flag = (p: WalkProblem) => {
    if (!out.problems.includes(p)) out.problems.push(p);
  };
  try {
    const top = fs.lstatSync(dir);
    if (top.isSymbolicLink()) {
      flag('symlink');
      return out;
    }
    if (!top.isDirectory()) {
      flag('unreadable');
      return out;
    }
  } catch {
    flag('unreadable');
    return out;
  }
  const visit = (abs: string, rel: string): void => {
    let names: string[];
    try {
      names = fs.readdirSync(abs).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    } catch {
      flag('unreadable');
      return;
    }
    for (const name of names) {
      if (out.problems.includes('tooManyFiles') || out.problems.includes('tooLarge')) return;
      const childAbs = path.join(abs, name);
      const childRel = rel ? `${rel}/${name}` : name;
      let st: fs.Stats;
      try {
        st = fs.lstatSync(childAbs);
      } catch {
        flag('unreadable');
        continue;
      }
      if (st.isSymbolicLink()) flag('symlink');
      else if (st.isDirectory()) visit(childAbs, childRel);
      else if (st.isFile()) {
        if (isIgnoredFile(childRel)) continue;
        if (out.files.length >= limits.maxFiles) {
          flag('tooManyFiles');
          return;
        }
        out.files.push({ path: childRel, abs: childAbs, size: st.size, executable: (st.mode & 0o111) !== 0 });
        out.bytes += st.size;
        if (out.bytes > limits.maxBytes) flag('tooLarge');
      } else flag('special');
    }
  };
  visit(dir, '');
  return out;
}

/** The first `max` bytes of a regular file (opened without following a link, from the open descriptor); null when it is not one or cannot be read. `truncated` says the file is longer. */
export function readRegularFile(file: string, max: number): { bytes: Buffer; truncated: boolean; size: number } | null {
  let fd = -1;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    const bytes = Buffer.alloc(Math.min(st.size, max));
    let got = 0;
    while (got < bytes.length) {
      const n = fs.readSync(fd, bytes, got, bytes.length - got, got);
      if (n <= 0) break;
      got += n;
    }
    return { bytes: bytes.subarray(0, got), truncated: st.size > max, size: st.size };
  } catch {
    return null;
  } finally {
    if (fd >= 0) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/** A NUL byte in the first 8 KB: not a text file. */
export const looksBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, 8192).includes(0);

/** `target` resolved, when it lies strictly inside `root` (both realpath-ed); else null. */
export function realInside(root: string, target: string): string | null {
  try {
    const r = fs.realpathSync(root);
    const t = fs.realpathSync(target);
    return t.startsWith(r + path.sep) ? t : null;
  } catch {
    return null;
  }
}

// ---- Paths inside the hq -----------------------------------------------------------------------------------------

const validParts = (rel: readonly string[]): boolean => rel.length > 0 && rel.every((p) => typeof p === 'string' && p !== '' && p !== '.' && p !== '..' && !/[\\/\0]/.test(p));

/**
 * The absolute path of `rel` below the hq, walking it part by part without following a link: every folder on the way must be a
 * plain folder (created with `create`), the last part may be missing (`exists: false`) but never a link. Null on any refusal.
 */
export function resolveHqPath(hq: string, rel: readonly string[], create = false): { abs: string; exists: boolean } | null {
  try {
    if (!validParts(rel) || typeof hq !== 'string' || !hq) return null;
    let cur = fs.realpathSync(hq);
    const folders = rel.slice(0, -1);
    for (let i = 0; i < folders.length; i++) {
      cur = path.join(cur, folders[i]);
      let st: fs.Stats | null = null;
      try {
        st = fs.lstatSync(cur);
      } catch {
        st = null;
      }
      if (st) {
        if (st.isSymbolicLink() || !st.isDirectory()) return null;
      } else if (create) fs.mkdirSync(cur);
      else return { abs: path.join(cur, ...rel.slice(i + 1)), exists: false };
    }
    const abs = path.join(cur, rel[rel.length - 1]);
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) return null;
      return { abs, exists: true };
    } catch {
      return { abs, exists: false };
    }
  } catch {
    return null;
  }
}

export type HqText = { kind: 'ok'; text: string } | { kind: 'missing' } | { kind: 'tooLarge' } | { kind: 'unreadable' };

/** A text file below the hq, read in full up to `cap` bytes. A link on the way, a folder or a special file is `unreadable`. */
export function readHqText(hq: string, rel: readonly string[], cap: number): HqText {
  const r = resolveHqPath(hq, rel, false);
  if (!r) return { kind: 'unreadable' };
  if (!r.exists) return { kind: 'missing' };
  const read = readRegularFile(r.abs, cap);
  if (!read) return { kind: 'unreadable' };
  if (read.truncated) return { kind: 'tooLarge' };
  return { kind: 'ok', text: read.bytes.toString('utf8') };
}

/** Atomic write of a text file below the hq (temporary file, then rename; links refused; missing plain folders created). */
export const writeHqText = (hq: string, rel: readonly string[], text: string): boolean => writeHqFileAtomic(hq, rel, text);

// ---- Folders -----------------------------------------------------------------------------------------------------

export type FsError = 'noSource' | 'outside' | 'symlink' | 'special' | 'tooLarge' | 'tooManyFiles' | 'large' | 'exists' | 'missing' | 'unreadable' | 'writeFailed' | 'badPath';

export type CopyResult = { ok: true; files: number; bytes: number } | { ok: false; error: FsError; bytes?: number };

export interface CopyOptions {
  /** The skill folder to copy and the root it must lie in (checked with realpath). */
  src: string;
  srcRoot: string;
  hq: string;
  /** Where the copy goes, as parts below the hq. */
  destRel: readonly string[];
  /** Applied to the bytes of each text file (not to binary files); the relative path is given. */
  transform?: (rel: string, bytes: Buffer) => Buffer;
  /** Copies over `LARGE_SKILL_BYTES` are refused with `large` unless confirmed. */
  confirmLarge?: boolean;
  /** Replace an existing folder (the old one is kept until the new one is in place). Without it an existing folder is `exists`. */
  replace?: boolean;
}

const mapWalk = (p: WalkProblem[]): FsError | null => (p.includes('symlink') ? 'symlink' : p.includes('special') ? 'special' : p.includes('tooManyFiles') ? 'tooManyFiles' : p.includes('tooLarge') ? 'tooLarge' : p.includes('unreadable') ? 'unreadable' : null);

const tmpSibling = (abs: string): string => `${abs}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;

const rmQuiet = (p: string): void => {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    // nothing to clean
  }
};

/** What a copy would take (files, bytes), or why it cannot be done: links, special files, caps. Read only. */
export function measureSkillFolder(src: string, srcRoot: string): { ok: true; files: number; bytes: number } | { ok: false; error: FsError } {
  try {
    if (fs.lstatSync(src).isSymbolicLink()) return { ok: false, error: 'symlink' };
  } catch {
    return { ok: false, error: 'noSource' };
  }
  const real = realInside(srcRoot, src);
  if (!real) return { ok: false, error: 'outside' };
  const w = walkFolder(real);
  const e = mapWalk(w.problems);
  return e ? { ok: false, error: e } : { ok: true, files: w.files.length, bytes: w.bytes };
}

/** Copies a skill folder into the hq: checks first (links, caps, root), copies into a temporary sibling, renames it into place. Never throws. */
export function copySkillFolder(o: CopyOptions): CopyResult {
  try {
    const m = measureSkillFolder(o.src, o.srcRoot);
    if (!m.ok) return m;
    if (m.bytes > LARGE_SKILL_BYTES && !o.confirmLarge) return { ok: false, error: 'large', bytes: m.bytes };
    const real = realInside(o.srcRoot, o.src)!;
    const walk = walkFolder(real);
    const dest = resolveHqPath(o.hq, o.destRel, true);
    if (!dest) return { ok: false, error: 'badPath' };
    if (dest.exists && !o.replace) return { ok: false, error: 'exists' };
    const tmp = tmpSibling(dest.abs);
    try {
      fs.mkdirSync(tmp);
      for (const f of walk.files) {
        const read = readRegularFile(f.abs, MAX_SKILL_BYTES);
        if (!read || read.truncated) throw new Error('unreadable');
        const bytes = o.transform && !looksBinary(read.bytes) ? o.transform(f.path, read.bytes) : read.bytes;
        const target = path.join(tmp, ...f.path.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes, { mode: f.executable ? 0o755 : 0o644 });
      }
      if (dest.exists) {
        const old = tmpSibling(dest.abs);
        fs.renameSync(dest.abs, old);
        try {
          fs.renameSync(tmp, dest.abs);
        } catch (e) {
          fs.renameSync(old, dest.abs);
          throw e;
        }
        rmQuiet(old);
      } else fs.renameSync(tmp, dest.abs);
    } catch {
      rmQuiet(tmp);
      return { ok: false, error: 'writeFailed' };
    }
    return { ok: true, files: walk.files.length, bytes: walk.bytes };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}

export type MoveResult = { ok: true } | { ok: false; error: 'badPath' | 'missing' | 'exists' | 'writeFailed' };

/** Moves a folder inside the hq (a rename; no link on either path; the destination must not exist). */
export function moveHqFolder(hq: string, fromRel: readonly string[], toRel: readonly string[]): MoveResult {
  try {
    const from = resolveHqPath(hq, fromRel, false);
    if (!from) return { ok: false, error: 'badPath' };
    if (!from.exists) return { ok: false, error: 'missing' };
    if (!fs.lstatSync(from.abs).isDirectory()) return { ok: false, error: 'badPath' };
    const to = resolveHqPath(hq, toRel, true);
    if (!to) return { ok: false, error: 'badPath' };
    if (to.exists) return { ok: false, error: 'exists' };
    fs.renameSync(from.abs, to.abs);
    return { ok: true };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}

/** Removes a folder inside the hq (never through a link: a link on the path is refused). A missing folder counts as done. */
export function removeHqFolder(hq: string, rel: readonly string[]): { ok: true } | { ok: false; error: 'badPath' | 'writeFailed' } {
  try {
    const r = resolveHqPath(hq, rel, false);
    if (!r) return { ok: false, error: 'badPath' };
    if (!r.exists) return { ok: true };
    if (!fs.lstatSync(r.abs).isDirectory()) return { ok: false, error: 'badPath' };
    fs.rmSync(r.abs, { recursive: true, force: true });
    return { ok: true };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}

/** Whether a folder exists below the hq (a plain folder, no link on the way). */
export function hqFolderExists(hq: string, rel: readonly string[]): boolean {
  const r = resolveHqPath(hq, rel, false);
  if (!r?.exists) return false;
  try {
    return fs.lstatSync(r.abs).isDirectory();
  } catch {
    return false;
  }
}

// ---- Files outside the hq (the app's own data folder) ------------------------------------------------------------

/**
 * Atomic write of a file in the app's data folder (temporary file, then rename). The folder is created when missing; a link at
 * the file's path, or a folder where the file should be, is refused. Returns false on any problem.
 */
export function writeFileAtomic(file: string, text: string): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink() || !st.isFile()) return false;
    } catch {
      // no file yet
    }
    const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
    } catch {
      rmQuiet(tmp);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Reads a small JSON file of the app's data folder; `fallback` when it is missing, not a regular file or not JSON. */
export function readJsonFile<T>(file: string, fallback: T, cap = 4 * 1024 * 1024): T {
  const r = readRegularFile(file, cap);
  if (!r || r.truncated) return fallback;
  try {
    return JSON.parse(r.bytes.toString('utf8')) as T;
  } catch {
    return fallback;
  }
}
