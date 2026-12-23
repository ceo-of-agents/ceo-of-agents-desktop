// What is kept of the scheduled tasks: `<dataDir>/orgs/<orgId>/scheduled.json` (schema `scheduled/1`), app data only, never
// the hq. It holds only the tasks the org's record names, filtered both on write and on read, with a SHA-256 fingerprint in
// place of each task's instructions and of the account's email.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ScheduledRun, ScheduledTask, ScheduledTaskSummary } from '../../shared/scheduled';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';

export const STORE_SCHEMA = 'scheduled/1';

export type StoredTask = ScheduledTaskSummary & {
  /** When this task was read (ISO). */
  readAt: string;
  /** No longer found on the account that had it. */
  gone?: true;
};

export interface ScheduledStore {
  schema: typeof STORE_SCHEMA;
  /** Fingerprint of the email of the account the tasks were read from. */
  account?: string;
  tasks: StoredTask[];
}

export const scheduledFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled.json');

export const fingerprint = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The task without its instructions, their fingerprint in their place. */
export function summaryOf({ instructions, instructionsCut: _cut, ...task }: ScheduledTask): ScheduledTaskSummary {
  return { ...task, ...(instructions === undefined ? {} : { instructionsHash: fingerprint(instructions) }) };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 500) : undefined);
const strs = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50).map((x) => x.slice(0, 500)) : undefined);
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function runOf(v: unknown): ScheduledRun | undefined {
  if (!isObj(v)) return undefined;
  return defined({ startedAt: str(v.startedAt), finishedAt: str(v.finishedAt), status: str(v.status), url: str(v.url) });
}

const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** Field by field: whatever else a file holds is left behind. */
function taskOf(v: unknown): StoredTask | null {
  if (!isObj(v)) return null;
  const id = str(v.id);
  if (!id || !isTime(v.readAt)) return null;
  return defined({
    id,
    readAt: v.readAt,
    gone: v.gone === true ? (true as const) : undefined,
    name: str(v.name),
    cron: str(v.cron),
    once: str(v.once),
    enabled: typeof v.enabled === 'boolean' ? v.enabled : undefined,
    nextRun: str(v.nextRun),
    lastRun: runOf(v.lastRun),
    connectors: strs(v.connectors),
    repositories: strs(v.repositories),
    endedReason: str(v.endedReason),
    kind: str(v.kind),
    instructionsHash: isHash(v.instructionsHash) ? v.instructionsHash : undefined,
  });
}

/** The stored tasks among `ids`; null for a missing, unreadable or foreign file. Never throws. */
export function readStore(file: string, ids: ReadonlySet<string>): ScheduledStore | null {
  const raw = readJsonFile<unknown>(file, null);
  if (!isObj(raw) || raw.schema !== STORE_SCHEMA || !Array.isArray(raw.tasks)) return null;
  const tasks = raw.tasks.map(taskOf).filter((t): t is StoredTask => t !== null && ids.has(t.id));
  return { schema: STORE_SCHEMA, ...(isHash(raw.account) ? { account: raw.account } : {}), tasks };
}

/** Atomic write (temporary file, then rename) of the tasks among `ids`. With no id there is no file: an old one is removed. */
export function writeStore(file: string, store: ScheduledStore, ids: ReadonlySet<string>): void {
  if (ids.size === 0) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // the next call tries again; what it holds is never read
    }
    return;
  }
  const tasks = store.tasks.filter((t) => ids.has(t.id));
  if (tasks.length > 0) writeFileAtomic(file, JSON.stringify({ ...store, tasks }, null, 2) + '\n');
}
