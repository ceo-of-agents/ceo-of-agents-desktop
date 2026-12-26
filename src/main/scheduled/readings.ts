// What a reading of one task means beside the app's own actions: paused on Claude, what became of a time saved in the
// app, whether a run it asked for started, and since when it is on with its time. Every reading that reaches the kept rows passes through `observe`.
import { localTimeZone } from '../../shared/format';
import type { OrgTaskRef } from '../../shared/scheduled';
import type { Zone } from '../../shared/scheduled-form';
import { LATE_MS, outcomeOf, timeIsUp } from '../../shared/scheduled-rules';
import { parseCron, planned, recordWhen } from '../../shared/scheduled-when';
import { attemptPending, startedBy } from './act';
import { without, type TaskAction } from './actions-store';
import { approvedFile, putApproval, type Approval } from './approved';
import { atTime, sameTime } from './compare';
import { readRecords, setRecordState } from './record';
import type { StoredTask } from './store';

/** An org's tasks: what the record names and, while it is not whole, what the app had approved, without those taken off the list. */
export interface Context {
  whole: boolean;
  refs: Map<string, OrgTaskRef>;
  approvals: Map<string, Approval>;
  actions: Map<string, TaskAction>;
  /** Writes a task's actions. When the file cannot be written, `hold` (the default) keeps them in memory. */
  keep(next: TaskAction, hold?: boolean): boolean;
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

/** Takes a saved time as approved: only the time changes, so anything else changed outside is still reported. */
function adopt(r: Reading, action: TaskAction, row: StoredTask): boolean {
  const approval = r.context.approvals.get(row.id);
  if (approval && approval.account === r.mark) {
    const { cron: _cron, once: _once, ...rest } = approval;
    const { zone: _zone, ...time } = action.time!;
    const next: Approval = { ...rest, ...time };
    if (!putApproval(approvedFile(r.dataDir, r.orgId), row.id, next)) return false;
    r.context.approvals.set(row.id, next);
  }
  const when = timeWords(row, r.now, r.zone ?? action.time?.zone);
  const record = r.hq === null ? undefined : readRecords(r.hq).tasks.find((t) => t.id === row.id);
  return !!record && setRecordState(r.hq!, record.slug, { id: row.id, ...(when === undefined ? {} : { when, timezone: localTimeZone() }) });
}

/** The record's words for the time of `row`. A task that is off has no next run: the zone just used gives the words one. */
export function timeWords(row: StoredTask, now: Date, zone?: Zone): string | undefined {
  const cron = parseCron(row.cron ?? '');
  const nextRun = row.nextRun ?? (cron && zone ? planned(cron, zone, now.getTime(), now.getTime() + 400 * 24 * LATE_MS, 1)[0]?.toISOString() : undefined);
  return recordWhen({ cron: row.cron, once: row.once, nextRun }, now);
}

/**
 * Kept while the task stays on with the same time; set to this reading's time when it is first seen on, on again, or at
 * another time; removed once it is off. A view from memory sets and removes nothing.
 */
function onSinceOf({ commit }: Reading, old: StoredTask | undefined, row: StoredTask): StoredTask['onSince'] {
  const kept = old && !old.gone ? old.onSince : undefined;
  if (!commit || row.enabled === undefined) return kept;
  if (!row.enabled) return undefined;
  if (kept && kept.cron === row.cron && sameTime(kept.once, row.once)) return kept;
  return { at: row.readAt, ...(row.cron === undefined ? {} : { cron: row.cron }), ...(row.once === undefined ? {} : { once: row.once }) };
}

/** `row` as it is to be kept, after `old`. `recordSaved` is false when a saved time could not be written down. */
export function observe(r: Reading, old: StoredTask | undefined, row: StoredTask): { row: StoredTask; recordSaved: boolean } {
  const action = r.context.actions.get(row.id);
  let since = old?.pausedOutside;
  // Resumed from the app and not saved yet: it was on, whatever the kept row and the record still say.
  const resumed = action?.unsaved?.status === 'on';
  // Over once it is on again, or the app has turned it off itself (a deleted one that was on again included).
  if (row.enabled === true || action?.off || action?.switchedOn) since = undefined;
  else if (row.enabled === false && (old?.enabled === true || resumed) && !timeIsUp(row, r.now)) {
    const record = r.hq === null ? undefined : readRecords(r.hq).tasks.find((t) => t.id === row.id);
    if (resumed || record?.status !== 'paused') since = row.readAt;
  }
  const { pausedOutside: _before, ...facts } = row;
  const out: StoredTask = since === undefined ? facts : { ...facts, pausedOutside: since };
  const onSince = onSinceOf(r, old, row);
  if (onSince) out.onSince = onSince;
  if (old?.runsReadAt !== undefined) out.runsReadAt = old.runsReadAt;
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
      if (!atTime(row, action.time, r.zone ?? action.time.zone)) {
        // Never approved: it shows as changed.
        delete next.time;
        next.unsaved = without(next.unsaved, 'time');
      } else {
        recordSaved = adopt(r, action, row);
        if (recordSaved && next.unsaved?.time) next.unsaved = without(next.unsaved, 'time');
        // An approval that could not be written is tried again at the next reading.
        const approval = r.context.approvals.get(row.id);
        if (!approval || approval.account !== r.mark || (approval.cron === action.time.cron && approval.once === action.time.once)) delete next.time;
      }
    }
    // What is not saved yet is dropped once a later reading shows something else on Claude: the newer state wins.
    const u = action.unsaved;
    if (u?.status && row.readAt >= u.statusAt! && row.enabled !== undefined && row.enabled !== (u.status === 'on')) next.unsaved = without(next.unsaved, 'status');
    if (u?.time && row.readAt >= u.timeAt! && (row.cron !== undefined || row.once !== undefined) && (row.cron !== u.time.cron || !sameTime(row.once, u.time.once))) {
      next.unsaved = without(next.unsaved, 'time');
    }
    // A pause from the app settles what had failed, or was running, by then.
    if (row.enabled === false && action.off && (out.runs ?? [out.lastRun]).some((run) => ['failed', 'running'].includes(outcomeOf(run?.status) ?? ''))) next.settled = action.off;
    // Off again after it was found switched on: once the record says so, it is a paused task like any other.
    if (row.enabled === false && action.switchedOn && r.hq !== null && setRecordState(r.hq, action.slug, { id: row.id, status: 'paused' })) delete next.switchedOn;
    if (action.run) {
      const started = startedBy(out.runs?.[0] ?? out.lastRun, action.run);
      if (started !== undefined) {
        next.ran = started;
        next.runFound = true;
      }
      // Explained, or too old to be.
      if (started !== undefined || !attemptPending(action.run, r.now)) delete next.run;
    }
    const changed = (['off', 'time', 'run', 'runFound', 'ran', 'settled', 'unsaved', 'switchedOn'] as const).some((k) => next[k] !== action[k]);
    if (changed && !r.context.keep(next) && action.time) recordSaved = false;
  }
  return { row: out, recordSaved };
}
