// Builds small zips in memory for the archive and import tests (fflate's `zipSync`; no files, no network).
import { zipSync, type Zippable } from 'fflate';

export interface ZipFile {
  path: string;
  data?: string | Buffer;
  /** Unix mode bits for the entry (default 0o644, or 0o755 for a folder; `0o120000` makes a symlink). */
  unix?: number;
  /** Lie about the uncompressed size in the central directory. */
  declaredSize?: number;
  /** Set the traditional "encrypted" flag in the central directory. */
  encrypted?: boolean;
}

/** A symlink entry, as GitHub zips store one: the link target is the data. */
export const symlink = (p: string, target: string): ZipFile => ({ path: p, data: target, unix: 0o120777 });
/** A folder entry. */
export const folder = (p: string): ZipFile => ({ path: p.endsWith('/') ? p : `${p}/`, unix: 0o040755 });

/** A zip with an optional end-of-central-directory comment (a GitHub zip carries the commit there). */
export function makeZip(files: ZipFile[], comment = ''): Buffer {
  const z: Zippable = {};
  for (const f of files) {
    const isDir = f.path.endsWith('/');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data ?? '');
    z[f.path] = [new Uint8Array(data), { os: 3, attrs: ((f.unix ?? (isDir ? 0o040755 : 0o100644)) << 16) >>> 0 }];
  }
  const b = Buffer.from(zipSync(z));
  const eocd = b.length - 22;
  for (let p = b.readUInt32LE(eocd + 16), n = 0; n < files.length; n++) {
    const nameLen = b.readUInt16LE(p + 28);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const f = files.find((x) => x.path === name);
    if (f?.declaredSize !== undefined) b.writeUInt32LE(f.declaredSize, p + 24);
    if (f?.encrypted) b.writeUInt16LE(b.readUInt16LE(p + 8) | 1, p + 8);
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  if (comment === '') return b;
  b.writeUInt16LE(Buffer.byteLength(comment), eocd + 20);
  return Buffer.concat([b, Buffer.from(comment, 'latin1')]);
}
