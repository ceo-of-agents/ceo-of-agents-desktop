// What is kept of the scheduled tasks: `<dataDir>/orgs/<orgId>/scheduled.json` (schema `scheduled/1`), app data only, never
// the hq. It holds only the tasks the org's record names, filtered both on write and on read, with a SHA-256 fingerprint in
// place of each task's instructions and of the account's email.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ScheduledRun, ScheduledTask, ScheduledTaskFacts, ScheduledTaskSummary } from '../../shared/scheduled';
import { isSessionId } from '../../shared/scheduled-rules';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';

export const STORE_SCHEMA = 'scheduled/1';

/** How many runs of a task are kept. */
export const MAX_RUNS = 50;

export type StoredTask = ScheduledTaskSummary & {
  /** When this task was read (ISO). */
  readAt: string;
  /** The runs seen, newest first. */
  runs?: ScheduledRun[];
  /** No longer found on the account that had it. */
  gone?: true;
  /** It was on and a reading found it off, not by the app (the time of that reading); kept while it stays off. */
  pausedOutside?: string;
  /** Since when (`at`) the app knows the task was on with this time; removed while it is off. Never sent to the renderer. */
  onSince?: { at: string; cron?: string; once?: string };
  /** When the list of its runs was last read whole enough to say which there are. Never sent to the renderer. */
  runsReadAt?: string;
};

export interface ScheduledStore {
  schema: typeof STORE_SCHEMA;
  /** Fingerprint of the email of the account the tasks were read from. */
  account?: string;
  tasks: StoredTask[];
}

export const scheduledFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled.json');

export const fingerprint = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** A task as the renderer gets it: no fingerprint and not the tools removed from it. */
export const factsOf = ({ instructionsHash: _hash, textHash: _text, connectorsHash: _addresses, blockedTools: _tools, ...task }: ScheduledTaskSummary): ScheduledTaskFacts => task;

/** The task without its instructions, their fingerprint in their place. */
export function summaryOf({ instructions, instructionsCut: _cut, ...task }: ScheduledTask): ScheduledTaskSummary {
  return { ...task, ...(instructions === undefined ? {} : { textHash: fingerprint(instructions.trim()) }) };
}

type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 500) : undefined);
export const strs = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50).map((x) => x.slice(0, 500)) : undefined);
export const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** A lock with connectors names many servers. */
export const MAX_BLOCKED_TOOLS = 400;
/** The tools removed from a task; undefined when not given, or not a short list of texts: nothing is made of a part of it. */
export const blockedToolsOf = (v: unknown): string[] | undefined => (Array.isArray(v) && v.length <= MAX_BLOCKED_TOOLS && v.every((t) => typeof t === 'string') ? (v as string[]) : undefined);

function runOf(v: unknown): ScheduledRun | undefined {
  if (!isObj(v)) return undefined;
  return defined({ startedAt: str(v.startedAt), finishedAt: str(v.finishedAt), status: str(v.status), url: str(v.url), session: isSessionId(v.session) ? v.session : undefined });
}

export const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
export const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

function runsOf(v: unknown): ScheduledRun[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.slice(0, MAX_RUNS).map(runOf).filter((r): r is ScheduledRun => r?.startedAt !== undefined);
}

const onSinceOf = (v: unknown): StoredTask['onSince'] => (isObj(v) && isTime(v.at) ? defined({ at: v.at, cron: str(v.cron), once: str(v.once) }) : undefined);

/** Field by field: whatever else a file holds is left behind. */
function taskOf(v: unknown): StoredTask | null {
  if (!isObj(v)) return null;
  const id = str(v.id);
  if (!id || !isTime(v.readAt)) return null;
  return defined({
    id,
    readAt: v.readAt,
    pausedOutside: isTime(v.pausedOutside) ? v.pausedOutside : undefined,
    onSince: onSinceOf(v.onSince),
    runsReadAt: isTime(v.runsReadAt) ? v.runsReadAt : undefined,
    gone: v.gone === true ? (true as const) : undefined,
    name: str(v.name),
    cron: str(v.cron),
    once: str(v.once),
    enabled: typeof v.enabled === 'boolean' ? v.enabled : undefined,
    nextRun: str(v.nextRun),
    lastRun: runOf(v.lastRun),
    connectors: strs(v.connectors),
    connectorsHash: isHash(v.connectorsHash) ? v.connectorsHash : undefined,
    repositories: strs(v.repositories),
    blockedTools: blockedToolsOf(v.blockedTools),
    endedReason: str(v.endedReason),
    kind: str(v.kind),
    instructionsHash: isHash(v.instructionsHash) ? v.instructionsHash : undefined,
    textHash: isHash(v.textHash) ? v.textHash : undefined,
    runs: runsOf(v.runs),
  });
}

/** The entries of a stored file as written; empty for a missing, unreadable or foreign file. */
export function storedEntries(file: string): unknown[] {
  const raw = readJsonFile<unknown>(file, null);
  return isObj(raw) && raw.schema === STORE_SCHEMA && Array.isArray(raw.tasks) ? raw.tasks : [];
}

/** The stored tasks among `ids`; null for a missing, unreadable or foreign file. Never throws. */
export function readStore(file: string, ids: ReadonlySet<string>): ScheduledStore | null {
  const raw = readJsonFile<unknown>(file, null);
  if (!isObj(raw) || raw.schema !== STORE_SCHEMA || !Array.isArray(raw.tasks)) return null;
  const tasks = raw.tasks.map(taskOf).filter((t): t is StoredTask => t !== null && ids.has(t.id));
  return { schema: STORE_SCHEMA, ...(isHash(raw.account) ? { account: raw.account } : {}), tasks };
}

/**
 * Atomic write (temporary file, then rename) of the tasks among `ids`, after the entries in `keep`, which go back as they were.
 * With no id and nothing to keep there is no file: an old one is removed.
 */
export function writeStore(file: string, store: ScheduledStore, ids: ReadonlySet<string>, keep: readonly unknown[] = []): void {
  if (ids.size === 0 && keep.length === 0) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // the next call tries again; what it holds is never read
    }
    return;
  }
  const tasks = store.tasks.filter((t) => ids.has(t.id));
  if (tasks.length > 0) writeFileAtomic(file, JSON.stringify({ ...store, tasks: [...keep, ...tasks] }, null, 2) + '\n');
}
