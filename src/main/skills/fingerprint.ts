// Content fingerprint of a skill folder: SHA-256 over the files in sorted order. For each file the hash is fed the relative POSIX
// path in UTF-8, a NUL byte, the byte length as decimal ASCII, a NUL byte, then the bytes. `.DS_Store` and `Thumbs.db` (at any
// depth) are ignored. The result is `sha256:<64 hex>`. The plugin's hygiene script uses the same layout.
import { createHash } from 'node:crypto';

export const IGNORED_FILES: readonly string[] = ['.DS_Store', 'Thumbs.db'];

/** True for a file the fingerprint, the copy and the file list leave out. */
export function isIgnoredFile(relPath: string): boolean {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1);
  return IGNORED_FILES.includes(base);
}

/** Fingerprint of files held in memory (`path` relative, POSIX separators). Order of the input does not matter. */
export function fingerprintFiles(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): string {
  const sorted = files
    .filter((f) => !isIgnoredFile(f.path))
    .map((f) => ({ key: Buffer.from(f.path, 'utf8'), f }))
    .sort((a, b) => Buffer.compare(a.key, b.key));
  const h = createHash('sha256');
  for (const { key, f } of sorted) {
    h.update(key);
    h.update(Buffer.from([0]));
    h.update(Buffer.from(String(f.bytes.length), 'ascii'));
    h.update(Buffer.from([0]));
    h.update(f.bytes);
  }
  return `sha256:${h.digest('hex')}`;
}
