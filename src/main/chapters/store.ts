// The backfill store: `<dataDir>/orgs/<orgId>/chapters.json` (schema `chapters/1`). The chat log is never touched; chapters point into it by entry id.
import path from 'node:path';
import { EMPTY_BACKFILL, isChapterSlug, isChapterState, type BackfillCap, type BackfillChapter, type BackfillProgress, type BackfillRunStatus } from '../../shared/chapters';
import { own } from '../../shared/own';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';

export const STORE_SCHEMA = 'chapters/1';

export interface ChaptersStore {
  schema: typeof STORE_SCHEMA;
  chapters: BackfillChapter[];
  backfill: BackfillProgress;
}

export const chaptersFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'chapters.json');

export const emptyStore = (): ChaptersStore => ({ schema: STORE_SCHEMA, chapters: [], backfill: { ...EMPTY_BACKFILL } });

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v.slice(0, 200) : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1_000_000 ? v : 0);
const STATUSES: readonly BackfillRunStatus[] = ['none', 'running', 'paused', 'done', 'failed'];

function chapterOf(v: unknown): BackfillChapter | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const slug = own(o, 'slug');
  const startEntryId = own(o, 'startEntryId');
  const title = str(own(o, 'title'), 80).trim();
  if (!isChapterSlug(slug) || typeof startEntryId !== 'string' || !startEntryId || !title) return null;
  const state = own(o, 'state');
  const stillOpen = own(o, 'stillOpen');
  const where = own(o, 'whereItStands');
  return {
    slug,
    title,
    startEntryId: startEntryId.slice(0, 200),
    theme: str(own(o, 'theme'), 60),
    state: isChapterState(state) ? state : 'closed',
    summary: str(own(o, 'summary'), 1000),
    ...(typeof where === 'string' ? { whereItStands: where.slice(0, 1000) } : {}),
    ...(Array.isArray(stillOpen) ? { stillOpen: stillOpen.filter((x): x is string => typeof x === 'string').slice(0, 8).map((x) => x.slice(0, 300)) } : {}),
    source: 'backfill',
  };
}

/** The store as stored; an empty one for a missing, unreadable or foreign file. Never throws; a chapter that does not validate is dropped. */
export function readStore(file: string): ChaptersStore {
  const raw = readJsonFile<unknown>(file, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyStore();
  const o = raw as Record<string, unknown>;
  if (own(o, 'schema') !== STORE_SCHEMA) return emptyStore();
  const list = own(o, 'chapters');
  const chapters: BackfillChapter[] = [];
  const seen = new Set<string>();
  for (const c of Array.isArray(list) ? list : []) {
    const ch = chapterOf(c);
    if (ch && !seen.has(ch.slug)) {
      seen.add(ch.slug);
      chapters.push(ch);
    }
  }
  const b = own(o, 'backfill');
  const bo = b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  const status = own(bo, 'status');
  const cap = own(bo, 'cap');
  const backfill: BackfillProgress = {
    status: STATUSES.includes(status as BackfillRunStatus) ? (status as BackfillRunStatus) : 'none',
    cap: (cap === 'all' ? 'all' : '30d') as BackfillCap,
    fromEntryId: strOrNull(own(bo, 'fromEntryId')),
    cursorEntryId: strOrNull(own(bo, 'cursorEntryId')),
    chunksDone: count(own(bo, 'chunksDone')),
    chunksTotal: count(own(bo, 'chunksTotal')),
    startedAt: strOrNull(own(bo, 'startedAt')),
    finishedAt: strOrNull(own(bo, 'finishedAt')),
    error: strOrNull(own(bo, 'error')),
  };
  return { schema: STORE_SCHEMA, chapters, backfill };
}

/** Atomic write (temporary file, then rename). False on any problem. */
export function writeStore(file: string, store: ChaptersStore): boolean {
  return writeFileAtomic(file, JSON.stringify(store, null, 2) + '\n');
}
