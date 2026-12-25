// Clean-up of the picture store (picture-store.ts), by the rules of the image clean-up: a record is kept while a thread that can still be
// shown has its entry, a blob while a record names it; the rest goes after the grace period. A log or a record that cannot be read means
// nothing is removed. Only regular files named like the store names them are touched.
import fs from 'node:fs';
import path from 'node:path';
import { IMAGE_GRACE_MS } from '../claude/image-cleanup';
import { BLOB_ID, ENTRY_ID, parseRecord } from './picture-store';

const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const TEMP = /\.[0-9]+\.tmp$/;

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

/** The entries with pictures in these logs; throws when a log that is there cannot be read. */
async function referencedEntries(logFiles: readonly string[]): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const file of logFiles) {
    let raw: string;
    try {
      raw = await fs.promises.readFile(file, 'utf8');
    } catch (e) {
      if (missing(e)) continue;
      throw e;
    }
    for (const line of raw.split('\n')) {
      if (!line.includes('"pictures"')) continue;
      try {
        const entry = JSON.parse(line) as { id?: unknown; pictures?: unknown } | null;
        if (entry?.pictures === true && typeof entry.id === 'string') ids.add(entry.id);
      } catch {
        // a corrupt line is never shown
      }
    }
  }
  return ids;
}

/** The regular files of a folder; none when it is not there. */
async function filesOf(dir: string): Promise<string[]> {
  try {
    return (await fs.promises.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

export interface PictureSweepOptions {
  graceMs?: number;
  now?: number;
  /** True when a blob was stored a moment ago or an answer still being written uses it. */
  isInUse?: (blobId: string) => boolean;
}

/** Returns the number of files deleted. */
export async function sweepPictures(orgPicturesDir: string, logFiles: () => Promise<string[]>, opts: PictureSweepOptions = {}): Promise<number> {
  const graceMs = opts.graceMs ?? IMAGE_GRACE_MS;
  const now = opts.now ?? Date.now();
  const recordsDir = path.join(orgPicturesDir, 'records');
  const blobsDir = path.join(orgPicturesDir, 'blobs');
  // Blobs are listed first: one stored after this is not looked at.
  const blobs = await filesOf(blobsDir);
  const records = await filesOf(recordsDir);
  if (blobs.length === 0 && records.length === 0) return 0;
  const referenced = await referencedEntries(await logFiles());
  // No await from here on, so nothing is stored or appended between a check and its delete.
  let deleted = 0;
  const removeOld = (file: string): boolean => {
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || now - st.mtimeMs < graceMs) return false;
      fs.unlinkSync(file);
      deleted++;
      return true;
    } catch (e) {
      if (!missing(e)) console.error('could not delete a stored picture', e);
      return false;
    }
  };
  // Listed again: a record written while the logs were read names blobs that must stay.
  const names = fs.existsSync(recordsDir) ? fs.readdirSync(recordsDir) : [];
  const kept = new Set<string>();
  const drop: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (!ENTRY_ID.test(id)) continue;
    const record = parseRecord(fs.readFileSync(path.join(recordsDir, name), 'utf8'), id);
    if (!record) throw new Error('A picture record cannot be read.');
    const file = path.join(recordsDir, name);
    if (!referenced.has(id) && now - fs.lstatSync(file).mtimeMs >= graceMs) {
      drop.push(file);
      continue;
    }
    for (const item of record.items) for (const blob of [item.original, item.tile, item.full]) if (blob) kept.add(blob);
  }
  for (const file of drop) removeOld(file);
  for (const name of records) if (TEMP.test(name)) removeOld(path.join(recordsDir, name));
  for (const name of blobs) {
    if (TEMP.test(name)) removeOld(path.join(blobsDir, name));
    else if (BLOB_ID.test(name) && !kept.has(name) && !opts.isInUse?.(name)) removeOld(path.join(blobsDir, name));
  }
  return deleted;
}

/** Deletes all the pictures of an org (call when the org is removed from the app; the app has no way to yet). */
export async function removeOrgPictures(dataDir: string, orgId: string): Promise<void> {
  if (typeof orgId !== 'string' || !SAFE_SEGMENT.test(orgId)) throw new Error('Unsafe org id.');
  await fs.promises.rm(path.join(dataDir, 'orgs', orgId, 'pictures'), { recursive: true, force: true });
}
