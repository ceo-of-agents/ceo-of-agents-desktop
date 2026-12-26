// The app's copies of the pictures of answers (#272), in <dataDir>/orgs/<orgId>/pictures: `blobs/<sha256>` (the original bytes and the
// drawn PNGs) and `records/<entry id>.json`, which says which blobs an entry's pictures are. Ids and names read back from disk are checked
// before they become a path. A record holds the real path of each file: it never leaves the main process.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_PICTURES } from '../../shared/pictures';
import type { PictureProblem, PictureStatus } from '../../shared/types';
import { keepFile, RecentUse, writeAtomic } from '../claude/store-file';
import type { PictureType } from './inspect';

export const BLOB_ID = /^[0-9a-f]{64}$/;
export const ENTRY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface PictureItem {
  n: number;
  number: number | null;
  src: string;
  alt: string;
  title: string;
  name: string;
  block: boolean;
  status: PictureStatus;
  problem?: PictureProblem;
  width: number;
  height: number;
  scalable: boolean;
  backing: 'dark' | 'light' | null;
  /** The name of the file, for the save dialog; '' when there is none. */
  fileName: string;
  /** The real path. Main process only. */
  file: string | null;
  original: string | null;
  tile: string | null;
  full: string | null;
  /** The type of the original. */
  type: PictureType | null;
  /** The file's change time (ISO 8601) and size when the copy was made; only with the preview of results on. */
  changedAt?: string;
  size?: number;
}

export interface PictureRecord {
  entryId: string;
  threadId: string;
  /** No change any more. */
  final: boolean;
  items: PictureItem[];
}

const STATUSES: readonly unknown[] = ['making', 'ready', 'problem'];
const PROBLEMS: readonly unknown[] = ['missing', 'unreadable', 'tooBig', 'type', 'outside', 'copyGone'];
const TYPES: readonly unknown[] = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp'];

const text = (v: unknown): v is string => typeof v === 'string';
const size = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const blob = (v: unknown): boolean => v === null || (text(v) && BLOB_ID.test(v));
const index = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_PICTURES;

function isItem(v: unknown): v is PictureItem {
  if (!v || typeof v !== 'object') return false;
  const i = v as Record<string, unknown>;
  return (
    index(i.n) && (i.number === null || index(i.number)) &&
    [i.src, i.alt, i.title, i.name, i.fileName].every(text) &&
    typeof i.block === 'boolean' && typeof i.scalable === 'boolean' &&
    STATUSES.includes(i.status) && (i.problem === undefined || PROBLEMS.includes(i.problem)) &&
    size(i.width) && size(i.height) &&
    (i.backing === null || i.backing === 'dark' || i.backing === 'light') &&
    (i.file === null || (text(i.file) && path.isAbsolute(i.file))) &&
    blob(i.original) && blob(i.tile) && blob(i.full) &&
    (i.type === null || TYPES.includes(i.type)) &&
    (i.changedAt === undefined || text(i.changedAt)) && (i.size === undefined || size(i.size))
  );
}

/** The record a text holds for this entry id, or null. */
export function parseRecord(raw: string, entryId: string): PictureRecord | null {
  try {
    const r = JSON.parse(raw) as Partial<PictureRecord> | null;
    if (!r || r.entryId !== entryId || !text(r.threadId) || typeof r.final !== 'boolean') return null;
    if (!Array.isArray(r.items) || r.items.length > MAX_PICTURES || !r.items.every(isItem)) return null;
    return { entryId, threadId: r.threadId, final: r.final, items: r.items };
  } catch {
    return null;
  }
}

export class PictureStore {
  private readonly recent = new RecentUse();

  constructor(private readonly dir: string) {}

  private blobFile(id: string): string {
    return path.join(this.dir, 'blobs', id);
  }

  /** Stores the bytes once and returns their id. */
  put(bytes: Uint8Array): string {
    const id = createHash('sha256').update(bytes).digest('hex');
    const now = Date.now();
    this.recent.mark(id, now);
    keepFile(this.blobFile(id), bytes, now);
    return id;
  }

  /** True when the blob is there; its time is refreshed, so a clean-up leaves it. */
  touch(id: string): boolean {
    if (!this.has(id)) return false;
    this.recent.mark(id);
    try {
      const now = new Date();
      fs.utimesSync(this.blobFile(id), now, now);
    } catch {
      // `usedWithin` covers it
    }
    return true;
  }

  has(id: string): boolean {
    try {
      return BLOB_ID.test(id) && fs.lstatSync(this.blobFile(id)).isFile();
    } catch {
      return false;
    }
  }

  /** The bytes of a blob, or null when the id is not one or it is gone. */
  get(id: string | null): Buffer | null {
    if (!id || !this.has(id)) return null;
    try {
      return fs.readFileSync(this.blobFile(id));
    } catch {
      return null;
    }
  }

  usedWithin(id: string, withinMs: number): boolean {
    return this.recent.within(id, withinMs);
  }

  write(record: PictureRecord): void {
    if (!ENTRY_ID.test(record.entryId)) throw new Error('Unsafe entry id.');
    writeAtomic(path.join(this.dir, 'records', `${record.entryId}.json`), JSON.stringify(record));
  }

  read(entryId: string): PictureRecord | null {
    if (!ENTRY_ID.test(entryId)) return null;
    try {
      return parseRecord(fs.readFileSync(path.join(this.dir, 'records', `${entryId}.json`), 'utf8'), entryId);
    } catch {
      return null;
    }
  }
}
