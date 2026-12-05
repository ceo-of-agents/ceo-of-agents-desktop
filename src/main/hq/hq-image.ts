// Safe reading, writing and deleting of one file (a PNG, or the looks file) at a fixed path inside the hq working tree. Shared by the org icon
// (`company/icon.png`) and the look pictures (`company/avatars/...`). The path is a list of folder names plus a file name
// built by the caller from a fixed pattern, never from user input. No link on the way (every part is lstat-ed), nothing
// outside the hq, reads from the open descriptor, writes atomically (temporary file, then rename). Never throws.
import fs from 'node:fs';
import path from 'node:path';
import type { OrgIconResult } from '../../shared/types';

// Windows has no O_NOFOLLOW or O_NONBLOCK: 0 there, and the lstat and realpath checks still apply.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** True when the bytes start with the full 8-byte PNG signature. */
export function hasPngSignature(b: Uint8Array): boolean {
  return b.length >= 8 && PNG_SIGNATURE.every((v, i) => b[i] === v);
}

/** The width and height in the PNG's IHDR chunk (always the first chunk), or null when the header is not one. */
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (!hasPngSignature(b) || b.length < 24) return null;
  const type = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (type !== 'IHDR') return null;
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

export interface HqFile {
  file: string;
  stat: fs.Stats;
  fd: number;
}

function closeQuiet(fd: number): void {
  try {
    fs.closeSync(fd);
  } catch {
    // already closed
  }
}

/** A regular file below the hq: `parts` are folder names then the file name. */
function parts(rel: readonly string[]): string[] | null {
  return rel.length > 0 && rel.every((p) => typeof p === 'string' && p !== '' && p !== '.' && p !== '..' && !/[\\/\0]/.test(p)) ? [...rel] : null;
}

/**
 * The file, opened read-only and non-blocking without following a link at the last step, with its fstat; the caller
 * closes `fd`. Null on any problem, a missing file, a file that is empty or over `maxSize`. Never throws.
 */
export function openHqFile(hqPath: string, rel: readonly string[], maxSize: number): HqFile | null {
  let fd = -1;
  try {
    const p = parts(rel);
    if (!p || typeof hqPath !== 'string' || !hqPath) return null;
    const realHq = fs.realpathSync(hqPath);
    let cur = realHq;
    for (const dirName of p.slice(0, -1)) {
      cur = path.join(cur, dirName);
      if (!fs.lstatSync(cur).isDirectory()) return null; // lstat: a link is not a directory
    }
    const file = path.join(cur, p[p.length - 1]);
    if (!fs.lstatSync(file).isFile()) return null;
    if (!fs.realpathSync(file).startsWith(realHq + path.sep)) return null;
    // O_NOFOLLOW: a link swapped in after the checks above fails the open. O_NONBLOCK: a FIFO swapped in cannot hang it.
    fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK);
    // fstat of the open descriptor is what is read, whatever the path points to now.
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxSize) {
      closeQuiet(fd);
      return null;
    }
    return { file, stat, fd };
  } catch {
    if (fd >= 0) closeQuiet(fd);
    return null;
  }
}

/** `<mtimeMs>-<size>` of an open file. */
export const stampOf = (stat: fs.Stats): string => `${Math.round(stat.mtimeMs)}-${stat.size}`;

/** Reads the whole open file (and closes it). Null when it cannot be read in full. */
export function readOpenFile(f: HqFile): Buffer | null {
  try {
    const bytes = Buffer.alloc(f.stat.size);
    let got = 0;
    while (got < bytes.length) {
      const n = fs.readSync(f.fd, bytes, got, bytes.length - got, got);
      if (n <= 0) break;
      got += n;
    }
    return got === bytes.length ? bytes : null;
  } catch {
    return null;
  } finally {
    closeQuiet(f.fd);
  }
}

/** The first `n` bytes of an open file (and closes it); fewer when the file is shorter. Null when it cannot be read. */
export function readOpenHead(f: HqFile, n: number): Buffer | null {
  try {
    const bytes = Buffer.alloc(Math.min(n, f.stat.size));
    const got = fs.readSync(f.fd, bytes, 0, bytes.length, 0);
    return bytes.subarray(0, got);
  } catch {
    return null;
  } finally {
    closeQuiet(f.fd);
  }
}

/**
 * Writes bytes at the path atomically (a temporary file next to it, then a rename). Missing folders on the way are created
 * (plain folders only); a link anywhere on the path, or a folder where the file should be, is refused (false). Never throws.
 */
export function writeHqFileAtomic(hqPath: string, rel: readonly string[], bytes: Buffer | string): boolean {
  try {
    const p = parts(rel);
    if (!p) return false;
    let dir = fs.realpathSync(hqPath);
    for (const dirName of p.slice(0, -1)) {
      dir = path.join(dir, dirName);
      let st: fs.Stats | null = null;
      try {
        st = fs.lstatSync(dir);
      } catch {
        st = null;
      }
      if (st) {
        if (st.isSymbolicLink() || !st.isDirectory()) return false;
      } else {
        fs.mkdirSync(dir);
      }
    }
    const file = path.join(dir, p[p.length - 1]);
    try {
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink() || !st.isFile()) return false;
    } catch {
      // no file yet
    }
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, file);
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // nothing to clean
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes a PNG the renderer made. The bytes are not trusted: full PNG signature, at most `maxBytes`, an IHDR of exactly
 * `size` x `size`; nothing else is written (see `writeHqFileAtomic` for the path rules; a refusal is `writeFailed`).
 */
export function writeHqPng(hqPath: string, rel: readonly string[], png: Buffer, size: number, maxBytes: number): OrgIconResult {
  if (!Buffer.isBuffer(png) || png.length === 0) return { ok: false, error: 'unsupported' };
  if (png.length > maxBytes) return { ok: false, error: 'tooLarge' };
  const dims = pngSize(png);
  if (!dims || dims.width !== size || dims.height !== size) return { ok: false, error: 'unsupported' };
  return writeHqFileAtomic(hqPath, rel, png) ? { ok: true } : { ok: false, error: 'writeFailed' };
}

/** Deletes the file when it is a regular file (never a link's target). A missing file or folder counts as done. */
export function removeHqFile(hqPath: string, rel: readonly string[]): { ok: boolean } {
  try {
    const p = parts(rel);
    if (!p) return { ok: false };
    let dir = fs.realpathSync(hqPath);
    for (const dirName of p.slice(0, -1)) {
      dir = path.join(dir, dirName);
      let st: fs.Stats;
      try {
        st = fs.lstatSync(dir);
      } catch {
        return { ok: true };
      }
      if (!st.isDirectory()) return { ok: false };
    }
    const file = path.join(dir, p[p.length - 1]);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(file);
    } catch {
      return { ok: true };
    }
    if (!stat.isFile()) return { ok: false };
    fs.unlinkSync(file);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
