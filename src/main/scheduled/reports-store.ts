// What the runs of the org's tasks reported, in app data: `<dataDir>/orgs/<orgId>/scheduled-reports.json` (schema
// `scheduled-reports/1`), never the hq. One entry per task. A message not read is not kept: it is tried again.
import path from 'node:path';
import { multiline } from '../../shared/remote-trigger';
import { reportOf, type HeldReport } from '../../shared/scheduled-report';
import { keyedFile } from './keyed';
import { defined, isHash, isObj, isTime, str } from './store';

export const REPORTS_SCHEMA = 'scheduled-reports/1';
export const MAX_REPORT_RUNS = 50;
export const MAX_QUOTE = 8000;

export interface ReportRun {
  session: string;
  startedAt?: string;
  /** When it was read (ISO). */
  at: string;
  held: HeldReport;
}

export interface TaskReports {
  /** The task's id. */
  id: string;
  /** Fingerprint of the account's email. */
  account: string;
  /** Newest first. */
  runs: ReportRun[];
}

export const reportsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-reports.json');

function heldOf(v: unknown): HeldReport | null {
  if (!isObj(v)) return null;
  if (v.kind === 'report') {
    const report = reportOf(v.report);
    return report && { kind: 'report', report };
  }
  if (v.kind !== 'quote' || typeof v.text !== 'string') return null;
  const { text, cut } = multiline(v.text, MAX_QUOTE);
  return { kind: 'quote', text, ...(cut || v.cut === true ? { cut: true as const } : {}) };
}

function runOf(v: unknown): ReportRun | null {
  if (!isObj(v)) return null;
  const session = str(v.session);
  const held = heldOf(v.held);
  if (!session || !isTime(v.at) || !held) return null;
  return defined({ session, startedAt: isTime(v.startedAt) ? v.startedAt : undefined, at: v.at, held });
}

const when = (run: ReportRun): number => Date.parse(run.startedAt ?? run.at);

/** Field by field. A run that cannot be read is left out; the others stay. */
function entryOf(v: unknown): TaskReports | null {
  if (!isObj(v) || !Array.isArray(v.runs)) return null;
  const id = str(v.id);
  if (!id || !isHash(v.account)) return null;
  const runs = v.runs
    .map(runOf)
    .filter((r): r is ReportRun => r !== null)
    .sort((a, b) => when(b) - when(a))
    .slice(0, MAX_REPORT_RUNS);
  return { id, account: v.account, runs };
}

const reports = keyedFile(REPORTS_SCHEMA, entryOf);

export const readReports = reports.read;

/** Sets or, with no entry, removes what a task's runs reported. Written under the same rules as it is read. */
export function putReports(file: string, id: string, entry: TaskReports | undefined): boolean {
  if (!entry) return reports.put(file, id, undefined);
  const clean = entryOf({ ...entry, id });
  return clean !== null && reports.put(file, id, clean);
}

/** The entries of the tasks the org still names (`ids`). */
export function pruneReports(entries: ReadonlyMap<string, TaskReports>, ids: Iterable<string>): Map<string, TaskReports> {
  const named = new Set(ids);
  return new Map([...entries].filter(([id]) => named.has(id)));
}
