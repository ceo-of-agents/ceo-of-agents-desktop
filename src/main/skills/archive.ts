// Reads a downloaded zip into a list of entries and writes chosen entries into a fresh, empty folder.
// Hardened on purpose: nothing is executed or installed. `fflate` (MIT, no dependency) inflates; this file adds the rules on top,
// all checked BEFORE anything is inflated or written: links of any kind refuse the whole import; a path that is absolute, has `..`,
// a backslash or a drive letter refuses it (zip-slip); two entries with one path after cleaning refuse it; the file count, the
// declared sizes and the compression ratio are capped; the inflated bytes must match the declared size and CRC; files are created
// with `wx`, never overwritten. A zip64, encrypted or oddly compressed zip is refused. There is no tar reader: GitHub sources are
// fetched as zips too.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';

export type ArchiveError = 'badArchive' | 'tooLarge' | 'tooManyFiles';

export interface ArchiveEntry {
  /** The path as stored (not yet checked). */
  path: string;
  type: 'file' | 'dir' | 'symlink' | 'other';
  /** Permission bits as stored. */
  mode: number;
  /** The size the archive declares. */
  size: number;
  /** The compressed size the archive declares. */
  compSize: number;
}

export interface ArchiveInfo {
  entries: ArchiveEntry[];
  /** A 40-character commit id found in the archive's comment (GitHub writes it there), when there is one. */
  commit?: string;
  /** Inflates the entries with these stored paths (all checked first: declared size, CRC). Throws `ArchiveFailure`. */
  inflate(paths: ReadonlySet<string>): Map<string, Uint8Array>;
}

export class ArchiveFailure extends Error {
  constructor(readonly code: ArchiveError) {
    super(code);
  }
}

const MAX_ENTRIES = 100_000;
/** An entry bigger than this that shrinks more than `MAX_RATIO` times is refused as a bomb. */
const RATIO_FLOOR = 1024 * 1024;
const MAX_RATIO = 200;
const COMMIT = /^[0-9a-f]{40}$/;

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const EOCD_MIN = 22;
const EOCD_SIG = 0x06054b50;

/** Where the end-of-central-directory record starts: the last signature, within the last 65,557 bytes, whose comment length reaches exactly to the end of the file. -1 when there is none. */
function findEocd(buf: Uint8Array): number {
  const stop = Math.max(0, buf.length - EOCD_MIN - 0xffff);
  for (let i = buf.length - EOCD_MIN; i >= stop; i--) {
    if (u32(buf, i) === EOCD_SIG && i + EOCD_MIN + u16(buf, i + 20) === buf.length) return i;
  }
  return -1;
}

/** The commit id GitHub writes into the comment of the zips it serves: exactly 40 lowercase hex characters, else undefined (absent, empty or malformed). Reads only the trailing comment, bounded. */
export function readZipCommit(buf: Uint8Array): string | undefined {
  const at = findEocd(buf);
  if (at < 0) return undefined;
  const comment = Buffer.from(buf.subarray(at + EOCD_MIN)).toString('latin1');
  return COMMIT.test(comment) ? comment : undefined;
}

/** Lists the entries of a zip from its central directory, checking what can be checked without inflating. Throws `ArchiveFailure`. */
export function readZip(buf: Uint8Array, maxUnpacked: number): ArchiveInfo {
  try {
    const eocd = findEocd(buf);
    if (eocd < 0) throw new ArchiveFailure('badArchive');
    const total = u16(buf, eocd + 10);
    const cdOffset = u32(buf, eocd + 16);
    if (total === 0xffff || cdOffset === 0xffffffff || u32(buf, eocd + 12) === 0xffffffff) throw new ArchiveFailure('badArchive'); // zip64
    if (total > MAX_ENTRIES) throw new ArchiveFailure('tooManyFiles');
    const entries: ArchiveEntry[] = [];
    const crcs = new Map<string, number>();
    let declaredTotal = 0;
    let p = cdOffset;
    for (let n = 0; n < total; n++) {
      if (p + 46 > buf.length || u32(buf, p) !== 0x02014b50) throw new ArchiveFailure('badArchive');
      const madeBy = u16(buf, p + 4);
      const flags = u16(buf, p + 8);
      const method = u16(buf, p + 10);
      const crc = u32(buf, p + 16);
      const compSize = u32(buf, p + 20);
      const size = u32(buf, p + 24);
      const nameLen = u16(buf, p + 28);
      const extraLen = u16(buf, p + 30);
      const cLen = u16(buf, p + 32);
      const attrs = u32(buf, p + 38);
      const local = u32(buf, p + 42);
      if (compSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new ArchiveFailure('badArchive');
      if ((flags & 1) !== 0) throw new ArchiveFailure('badArchive'); // encrypted
      if (method !== 0 && method !== 8) throw new ArchiveFailure('badArchive');
      if (p + 46 + nameLen > buf.length) throw new ArchiveFailure('badArchive');
      // Decoded the way fflate decodes it (UTF-8 only when the flag says so), so both see the same name.
      const name = strFromU8(buf.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) === 0);
      p += 46 + nameLen + extraLen + cLen;
      const unixMode = madeBy >> 8 === 3 ? attrs >>> 16 : 0;
      const kind = unixMode & 0o170000;
      const type: ArchiveEntry['type'] = name.endsWith('/') || kind === 0o040000 ? 'dir' : kind === 0o120000 ? 'symlink' : kind === 0 || kind === 0o100000 ? 'file' : 'other';
      if (type === 'file') {
        declaredTotal += size;
        if (declaredTotal > maxUnpacked) throw new ArchiveFailure('tooLarge');
      }
      if (crcs.has(name)) throw new ArchiveFailure('badArchive'); // one stored name twice
      crcs.set(name, crc);
      entries.push({ path: name, type, mode: unixMode & 0o777, size, compSize });
    }
    const byPath = new Map(entries.map((e) => [e.path, e]));
    const inflate = (paths: ReadonlySet<string>): Map<string, Uint8Array> => {
      let declared = 0;
      for (const name of paths) {
        const e = byPath.get(name);
        if (!e || e.type !== 'file') throw new ArchiveFailure('badArchive');
        declared += e.size;
        if (declared > maxUnpacked) throw new ArchiveFailure('tooLarge');
        if (e.size >= RATIO_FLOOR && e.size > Math.max(e.compSize, 1) * MAX_RATIO) throw new ArchiveFailure('tooLarge');
      }
      let out: Record<string, Uint8Array>;
      try {
        // fflate allocates the declared size and never writes past it.
        out = unzipSync(buf instanceof Uint8Array ? buf : new Uint8Array(buf), { filter: (f) => paths.has(f.name) });
      } catch {
        throw new ArchiveFailure('badArchive');
      }
      const res = new Map<string, Uint8Array>();
      let actual = 0;
      for (const name of paths) {
        const data = out[name];
        const e = byPath.get(name);
        if (!data || !e || data.length !== e.size) throw new ArchiveFailure('badArchive');
        actual += data.length;
        if (actual > maxUnpacked) throw new ArchiveFailure('tooLarge');
        if (zlib.crc32(data) !== crcs.get(name)) throw new ArchiveFailure('badArchive');
        res.set(name, data);
      }
      return res;
    };
    return { entries, commit: readZipCommit(buf), inflate };
  } catch (e) {
    if (e instanceof ArchiveFailure) throw e;
    throw new ArchiveFailure('badArchive');
  }
}

// ---- Paths and writing -------------------------------------------------------------------------------------------

/** The clean relative path of an entry (no `.` parts, no leading `./`), or null when it is unsafe: absolute, `..`, a backslash, a drive letter or a NUL. An empty path is `''`. */
export function safeRelPath(p: string): string | null {
  if (p.includes('\0') || p.includes('\\') || p.startsWith('/') || /^[A-Za-z]:/.test(p)) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.join('/');
}

export type ExtractError = 'symlink' | 'unsafePath' | 'tooManyFiles' | 'tooLarge' | 'badArchive' | 'writeFailed';
export type ExtractResult = { ok: true; files: number; bytes: number } | { ok: false; error: ExtractError };

export interface ExtractOptions {
  /** Leading path parts to drop (1 for a GitHub archive, whose files sit in `<repo>-<commit>/`). Entries with fewer parts are skipped. */
  strip: number;
  /** Only entries equal to or below one of these relative paths (after stripping) are written; `''` means everything. */
  under?: readonly string[];
  maxFiles: number;
  maxBytes: number;
  /** A fresh, empty folder. */
  dest: string;
}

const isUnder = (rel: string, prefix: string): boolean => prefix === '' || rel === prefix || rel.startsWith(`${prefix}/`);

/** Refuses unsafe paths anywhere in the archive and two entries (other than folders) that clean to one path. */
function checkPaths(info: ArchiveInfo): ExtractError | null {
  const seen = new Set<string>();
  for (const e of info.entries) {
    const safe = safeRelPath(e.path);
    if (safe === null) return 'unsafePath';
    if (e.type === 'dir') continue;
    if (seen.has(safe)) return 'unsafePath';
    seen.add(safe);
  }
  return null;
}

/** The relative paths of the regular files an archive holds after stripping (for deciding what to take), or an error when any path is unsafe. */
export function listEntryPaths(info: ArchiveInfo, strip: number): { ok: true; paths: string[] } | { ok: false; error: ExtractError } {
  const bad = checkPaths(info);
  if (bad) return { ok: false, error: bad };
  const paths: string[] = [];
  for (const e of info.entries) {
    const safe = safeRelPath(e.path) ?? '';
    const parts = safe === '' ? [] : safe.split('/');
    if (parts.length <= strip) continue;
    if (e.type === 'file') paths.push(parts.slice(strip).join('/'));
  }
  return { ok: true, paths };
}

/** Writes the chosen entries below `dest`. Every check runs before the first byte is inflated or written. Never executes anything; a refusal leaves a partly written `dest` only when the disk fails, and the caller deletes it. */
export function extractEntries(info: ArchiveInfo, o: ExtractOptions): ExtractResult {
  const bad = checkPaths(info);
  if (bad) return { ok: false, error: bad };
  const chosen: Array<{ e: ArchiveEntry; rel: string }> = [];
  let bytes = 0;
  for (const e of info.entries) {
    const parts = (safeRelPath(e.path) ?? '').split('/').filter(Boolean);
    if (parts.length <= o.strip) continue;
    const rel = parts.slice(o.strip).join('/');
    if (o.under && !o.under.some((u) => isUnder(rel, u))) continue;
    if (e.type === 'symlink') return { ok: false, error: 'symlink' };
    if (e.type === 'other') return { ok: false, error: 'unsafePath' };
    if (e.type === 'dir') continue;
    if (chosen.length + 1 > o.maxFiles) return { ok: false, error: 'tooManyFiles' };
    bytes += e.size;
    if (bytes > o.maxBytes) return { ok: false, error: 'tooLarge' };
    chosen.push({ e, rel });
  }
  let data: Map<string, Uint8Array>;
  try {
    data = info.inflate(new Set(chosen.map((c) => c.e.path)));
  } catch (err) {
    return { ok: false, error: err instanceof ArchiveFailure && err.code === 'tooLarge' ? 'tooLarge' : 'badArchive' };
  }
  try {
    const root = fs.realpathSync(o.dest);
    for (const { e, rel } of chosen) {
      const target = path.join(root, ...rel.split('/'));
      if (!target.startsWith(root + path.sep)) return { ok: false, error: 'unsafePath' };
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // A parent that exists as a link or a file is refused (nothing here creates links, so only a clash inside the archive can cause it).
      const parent = fs.realpathSync(path.dirname(target));
      if (parent !== root && !parent.startsWith(root + path.sep)) return { ok: false, error: 'unsafePath' };
      fs.writeFileSync(target, data.get(e.path) as Uint8Array, { flag: 'wx', mode: (e.mode & 0o111) !== 0 ? 0o755 : 0o644 });
    }
    return { ok: true, files: chosen.length, bytes };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}
