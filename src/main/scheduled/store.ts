// The last reading of the scheduled tasks: `<dataDir>/orgs/<orgId>/scheduled.json` (schema `scheduled/1`), app data only,
// never the hq. It keeps what a list needs, with a SHA-256 fingerprint in place of each task's instructions.
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ScheduledRun, ScheduledTask, ScheduledTaskSummary } from '../../shared/scheduled';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';

export const STORE_SCHEMA = 'scheduled/1';

export interface ScheduledStore {
  schema: typeof STORE_SCHEMA;
  readAt: string;
  complete: boolean;
  unreadable: number;
  tasks: ScheduledTaskSummary[];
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

/** Field by field: whatever else a file holds is left behind. */
function taskOf(v: unknown): ScheduledTaskSummary | null {
  if (!isObj(v)) return null;
  const id = str(v.id);
  if (!id) return null;
  return defined({
    id,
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
    instructionsHash: typeof v.instructionsHash === 'string' && /^[0-9a-f]{64}$/.test(v.instructionsHash) ? v.instructionsHash : undefined,
  });
}

/** The reading as stored; null for a missing, unreadable or foreign file. Never throws; a task that does not validate is counted as unreadable. */
export function readStore(file: string): ScheduledStore | null {
  const raw = readJsonFile<unknown>(file, null);
  if (!isObj(raw) || raw.schema !== STORE_SCHEMA || typeof raw.readAt !== 'string' || !Number.isFinite(Date.parse(raw.readAt)) || !Array.isArray(raw.tasks)) return null;
  const tasks = raw.tasks.map(taskOf).filter((t): t is ScheduledTaskSummary => t !== null);
  const unreadable = typeof raw.unreadable === 'number' && Number.isInteger(raw.unreadable) && raw.unreadable >= 0 ? raw.unreadable : 0;
  return { schema: STORE_SCHEMA, readAt: raw.readAt, complete: raw.complete === true, unreadable: unreadable + raw.tasks.length - tasks.length, tasks };
}

/** Atomic write (temporary file, then rename). False on any problem. */
export function writeStore(file: string, store: ScheduledStore): boolean {
  return writeFileAtomic(file, JSON.stringify(store, null, 2) + '\n');
}
