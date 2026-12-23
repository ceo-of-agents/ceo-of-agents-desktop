// What a reading of one task means beside the app's own actions: paused on Claude, and what became of a time saved in the
// app. Every reading that reaches the kept rows passes through `observe`.
import { localTimeZone } from '../../shared/format';
import type { OrgTaskRef } from '../../shared/scheduled';
import { fitsNext, type Zone } from '../../shared/scheduled-form';
import { hasEnded, LATE_MS } from '../../shared/scheduled-rules';
import { parseCron, planned, recordWhen } from '../../shared/scheduled-when';
import { actionsFile, putAction, type TaskAction } from './actions-store';
import { approvedFile, putApproval, type Approval } from './approved';
import { sameTime } from './compare';
import { readRecords, setRecordState } from './record';
import type { StoredTask } from './store';

/** An org's tasks: what the record names and, while it is not whole, what the app had approved, without those taken off the list. */
export interface Context {
  whole: boolean;
  refs: Map<string, OrgTaskRef>;
  approvals: Map<string, Approval>;
  actions: Map<string, TaskAction>;
}

export interface Reading {
  dataDir: string;
  orgId: string;
  hq: string | null;
  /** The account the task was read from. */
  mark: string | undefined;
  now: Date;
  context: Context;
  /** False for a view from memory: nothing is written. */
  commit: boolean;
  /** The zone the app wrote the expression in; only right after it did. */
  zone?: Zone;
}

/** A one-time task whose time is behind. */
export const passed = (task: { cron?: string; once?: string }, now: Date): boolean => task.cron === undefined && task.once !== undefined && Date.parse(task.once) <= now.getTime();

/** Whether the task read is at the time saved, and its next run (when given) is one that time means. */
export function atTime(task: StoredTask, time: { cron?: string; once?: string }, zone?: Zone): boolean {
  if (task.cron !== time.cron || !sameTime(task.once, time.once)) return false;
  if (task.enabled !== true || task.nextRun === undefined) return true;
  if (time.cron === undefined) return Math.abs(Date.parse(task.nextRun) - Date.parse(time.once ?? '')) <= LATE_MS / 2;
  return (zone ? [zone] : (['utc', 'local'] as const)).some((z) => fitsNext(time.cron!, task.nextRun!, z));
}

/** Takes a saved time as approved: only the time changes, so anything else changed outside is still reported. */
function adopt(r: Reading, action: TaskAction, row: StoredTask): boolean {
  const approval = r.context.approvals.get(row.id);
  if (approval && approval.account === r.mark) {
    const { cron: _cron, once: _once, ...rest } = approval;
    const next: Approval = { ...rest, ...action.time };
    if (!putApproval(approvedFile(r.dataDir, r.orgId), row.id, next)) return false;
    r.context.approvals.set(row.id, next);
  }
  const cron = parseCron(row.cron ?? '');
  // A task that is off has no next run: the zone just used gives the words one.
  const nextRun = row.nextRun ?? (cron && r.zone ? planned(cron, r.zone, r.now.getTime(), r.now.getTime() + 400 * 24 * LATE_MS, 1)[0]?.toISOString() : undefined);
  const when = recordWhen({ cron: row.cron, once: row.once, nextRun }, r.now);
  const record = r.hq === null ? undefined : readRecords(r.hq).tasks.find((t) => t.id === row.id);
  return !!record && setRecordState(r.hq!, record.slug, { id: row.id, ...(when === undefined ? {} : { when, timezone: localTimeZone() }) });
}

/** `row` as it is to be kept, after `old`. `recordSaved` is false when a saved time could not be written down. */
export function observe(r: Reading, old: StoredTask | undefined, row: StoredTask): { row: StoredTask; recordSaved: boolean } {
  const action = r.context.actions.get(row.id);
  let { pausedOnClaude } = old ?? {};
  // Over once it is on again, or the app has turned it off itself.
  if (row.enabled === true || action?.off) pausedOnClaude = undefined;
  else if (row.enabled === false && old?.enabled === true && !hasEnded(row, r.now) && !passed(row, r.now)) {
    const record = r.hq === null ? undefined : readRecords(r.hq).tasks.find((t) => t.id === row.id);
    if (record?.status !== 'paused') pausedOnClaude = true;
  }
  const { pausedOnClaude: _before, ...facts } = row;
  const out: StoredTask = pausedOnClaude ? { ...facts, pausedOnClaude } : facts;
  let recordSaved = true;
  if (r.commit && action && action.account === r.mark) {
    const next = { ...action };
    if (row.enabled === true && action.off) {
      delete next.off;
      // On again since the app paused it: its record no longer says paused.
      const record = r.hq === null ? undefined : readRecords(r.hq).tasks.find((t) => t.id === row.id);
      if (record?.status === 'paused') setRecordState(r.hq!, record.slug, { id: row.id, status: 'on' });
    }
    if (action.time && (row.cron !== undefined || row.once !== undefined)) {
      if (!atTime(row, action.time, r.zone)) delete next.time;
      else {
        recordSaved = adopt(r, action, row);
        // An approval that could not be written is tried again at the next reading.
        const approval = r.context.approvals.get(row.id);
        if (!approval || approval.account !== r.mark || (approval.cron === action.time.cron && approval.once === action.time.once)) delete next.time;
      }
    }
    if ((next.off !== action.off || next.time !== action.time) && putAction(actionsFile(r.dataDir, r.orgId), row.id, next)) r.context.actions.set(row.id, next);
  }
  return { row: out, recordSaved };
}
