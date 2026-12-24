// Which finished runs of the org's tasks go to the chief of staff, and the message that carries them (`scheduled-results/1`, a
// format the plugin owns). Only fields: never a final message, a title or a name, and fixed sentences in place of a report's
// free text. Pure.
import type { ScheduledRun } from '../../shared/scheduled';
import { reportOf, REPORT_NONE } from '../../shared/scheduled-report';
import { outcomeOf, type RunOutcome } from '../../shared/scheduled-rules';
import { localDay } from '../../shared/scheduled-when';
import { claudeUrl, isTaskId, time } from './parse';
import type { OrgRecord } from './record';
import type { ReportRun } from './reports-store';
import type { HandedTask } from './results-store';

export const RESULTS_HEADING = '[ceo-of-agents] Scheduled results:';
export const RESULTS_SCHEMA = 'scheduled-results/1';
/** Runs in one message. */
export const MAX_RESULTS = 10;
/** After this many app runs that could not read its log, a run goes with no report. */
export const FAILED_READINGS = 3;
/**
 * What goes in place of a report's `summary` and `proposes`: that chat can run commands, and a run may repeat what it read.
 * Until the results are recorded in a locked run.
 */
export const RESULTS_SUMMARY = "The run's own words are not passed on here. They are in this task's detail in the app, and on Claude.";
export const RESULTS_PROPOSES = "The run proposes something. Its own words are in this task's detail in the app, and on Claude.";

const RUN_ID = /^[A-Za-z0-9._:-]+$/;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export interface ResultRun {
  task_id: string;
  run_id: string;
  started_at: string;
  finished_at?: string;
  state: 'succeeded' | 'failed' | 'cancelled';
  url?: string;
  report: Record<string, string | number> | null;
}

export interface ResultsBatch {
  runs: ResultRun[];
  /** Per task: where its runs to hand over started when this was chosen (see `HandedTask.since`). */
  since: Record<string, string>;
}

/** The message: the heading alone on the first line, one line of JSON on the second. */
export const resultsText = (runs: readonly ResultRun[]): string => `${RESULTS_HEADING}\n${JSON.stringify({ schema: RESULTS_SCHEMA, runs })}`;

export interface TaskRuns {
  record: OrgRecord;
  /** The runs kept of the task, in any order. */
  runs: readonly ScheduledRun[];
  handed: HandedTask | undefined;
}

/** `text` names `id` as a whole, not as the start of a longer one. */
function names(text: string, id: string): boolean {
  for (let at = text.indexOf(id); at >= 0; at = text.indexOf(id, at + 1)) {
    if (!/[A-Za-z0-9_-]/.test(text[at + id.length] ?? '')) return true;
  }
  return false;
}

const startOf = (run: ScheduledRun): number => Date.parse(run.startedAt ?? '');

/** By `last_recorded_run` (the run's id or start) or a link to it under the results. */
function recorded({ lastRecorded, results }: OrgRecord, run: ScheduledRun): boolean {
  const at = time(lastRecorded);
  if (at !== undefined && Date.parse(at) === startOf(run)) return true;
  return [run.session, run.url].some((id) => id !== undefined && (lastRecorded === id || (results !== undefined && names(results, id))));
}

/** Where to start while the app has handed over no run of the task; null when the record does not say. */
function firstSince({ record, runs }: TaskRuns): string | null {
  const last = record.lastRecorded;
  if (last !== undefined) {
    const known = runs.find((r) => r.session === last || r.url === last)?.startedAt;
    const at = known ?? time(last);
    if (at !== undefined && Number.isFinite(Date.parse(at))) return at;
  }
  return record.approved !== undefined && DAY.test(record.approved) ? record.approved : null;
}

export const sinceOf = (task: TaskRuns): string | null => task.handed?.since ?? (task.handed?.handed.length ? null : firstSince(task));

/** Whether a run started after a date-time, or on a date (`YYYY-MM-DD`) or later. Everything did with no floor kept. */
function since(run: ScheduledRun, floor: string | null): boolean {
  if (floor === null) return true;
  return DAY.test(floor) ? localDay(new Date(startOf(run))) >= floor : startOf(run) > Date.parse(floor);
}

/** The runs of a task that were neither handed over nor recorded, oldest first, whatever their state. */
export function newRuns(task: TaskRuns): ScheduledRun[] {
  const floor = sinceOf(task);
  const handed = new Set(task.handed?.handed);
  // Nothing handed yet and the record does not say where to start: nothing is taken.
  if (floor === null && handed.size === 0) return [];
  // Of a one-time task that has ended the plugin takes only the final run.
  const final = task.record.status === 'ended' ? Math.max(...task.runs.map(startOf).filter(Number.isFinite)) : null;
  return task.runs
    .filter((r) => Number.isFinite(startOf(r)) && (final === null || startOf(r) === final) && !(r.session !== undefined && handed.has(r.session)) && !recorded(task.record, r) && since(r, floor))
    .sort((a, b) => startOf(a) - startOf(b));
}

const STATES: Partial<Record<RunOutcome, ResultRun['state']>> = { finished: 'succeeded', failed: 'failed', stopped: 'cancelled' };

/** The report as the message writes it, from a kept one held to the rules again; null when it is not one. */
function reportFields(held: ReportRun['held']): ResultRun['report'] {
  const report = held.kind === 'report' ? reportOf(held.report) : null;
  if (!report) return null;
  const { outcome, read, period, changed, skipped, unsure, marker, where, proposes } = report;
  return { outcome, read, period: `${period.from} to ${period.to}`, changed, skipped, unsure, marker, where: where ?? REPORT_NONE, proposes: proposes === null ? REPORT_NONE : RESULTS_PROPOSES, summary: RESULTS_SUMMARY };
}

export interface ReadState {
  held: readonly ReportRun[];
  /** Sessions whose log could not be read in this app run. */
  unread: ReadonlySet<string>;
}

/**
 * The runs of one task that can go now, oldest first. A run still going stops the later ones, as the plugin never records past
 * it; so does a finished or unclear one whose log is not read yet. One whose log could not be read is held back alone, up to
 * `FAILED_READINGS`.
 */
export function readyRuns(task: TaskRuns, { held, unread }: ReadState): ResultRun[] {
  const out: ResultRun[] = [];
  const id = task.record.id;
  if (!isTaskId(id)) return out;
  for (const run of newRuns(task)) {
    const outcome = outcomeOf(run.status);
    if (outcome === 'running') break;
    const state = outcome && STATES[outcome];
    const session = run.session;
    if (session === undefined || !RUN_ID.test(session)) continue;
    const own = held.find((h) => h.session === session);
    let report: ResultRun['report'] = null;
    if (own) report = reportFields(own.held);
    else if (state === 'succeeded' || state === undefined) {
      const failed = task.handed?.failed[session] ?? 0;
      if (failed < FAILED_READINGS) {
        if (failed > 0 || unread.has(session)) continue;
        break;
      }
    }
    // No word on how it ended: there is nothing to say of it.
    if (!state) continue;
    const url = claudeUrl(run.url);
    const finished = time(run.finishedAt);
    out.push({
      task_id: id,
      run_id: session,
      started_at: new Date(startOf(run)).toISOString(),
      ...(finished === undefined ? {} : { finished_at: new Date(finished).toISOString() }),
      state,
      ...(url === undefined ? {} : { url }),
      report,
    });
  }
  return out;
}

/** All tasks' runs, oldest first across them. */
export const oldestFirst = (runs: ResultRun[]): ResultRun[] => runs.sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));

/**
 * The new runs of a task that need a look on Claude: those with no session yet, and finished or unclear ones whose log is
 * to be read. `due` of each says whether it is worth a reading on its own: it ended, or its log may say that it did.
 */
export function runsToLook(task: TaskRuns, { held, unread }: ReadState): Array<{ run: ScheduledRun; due: boolean }> {
  return newRuns(task).flatMap((run) => {
    const outcome = outcomeOf(run.status);
    const { session } = run;
    if (outcome === 'running') return [];
    if (session !== undefined) {
      if (outcome === 'failed' || outcome === 'stopped') return [];
      if (held.some((h) => h.session === session) || unread.has(session) || (task.handed?.failed[session] ?? 0) >= FAILED_READINGS) return [];
    }
    return [{ run, due: outcome !== undefined || session !== undefined }];
  });
}
