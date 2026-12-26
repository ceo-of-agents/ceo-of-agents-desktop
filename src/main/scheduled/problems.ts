// The problems of an org's tasks, from what was last read: one card per task in "Waiting on you". Pure: it starts nothing and
// reads nothing. A task is looked at only when the org's record names it and the app has a reading of it.
import type { OrgTaskRef, ScheduledProblem, ScheduledRun } from '../../shared/scheduled';
import type { Zone } from '../../shared/scheduled-form';
import { byClaude, hasEnded, outcomeOf, timeIsUp } from '../../shared/scheduled-rules';
import { attemptPending, runRefusal } from './act';
import { runAttemptOf, withdrawnOf, type TaskAction } from './actions-store';
import { elsewhere, type Approval } from './approved';
import { compare, tokenOf } from './compare';
import { keptKey, type Dismissed } from './dismissed';
import { missingOf } from './missing';
import { claudeUrl } from './parse';
import type { OrgRecord } from './record';
import type { StoredTask } from './store';

/**
 * The failed runs in a row, newest first, up to the last good one. A run that is running, stopped or not understood neither
 * adds nor ends the count.
 */
function failedRuns({ runs = [], lastRun }: StoredTask): ScheduledRun[] {
  // `lastRun` is the newest; the kept run of the same start holds everything known of it.
  const newest = lastRun && (runs.find((r) => r.startedAt !== undefined && r.startedAt === lastRun.startedAt) ?? lastRun);
  const all = newest ? [newest, ...runs.filter((r) => r !== newest)] : runs;
  const good = all.findIndex((r) => outcomeOf(r.status) === 'finished');
  return (good < 0 ? all : all.slice(0, good)).filter((r) => outcomeOf(r.status) === 'failed');
}

/** From this many failures in a row the card offers Pause. */
const REPEATED = 3;

/** The key of a run not found when no run is known: a dismissal holds until one is. */
const NO_RUN = 'none';

export interface ProblemInput {
  /** The tasks the org's record names. */
  refs: Iterable<OrgTaskRef>;
  /** The stored readings, of the account signed in (or, before it is known, of the account the file is marked with). */
  rows: ReadonlyMap<string, StoredTask>;
  approvals: ReadonlyMap<string, Approval>;
  records: ReadonlyMap<string, OrgRecord>;
  /** What the app itself did to the tasks. */
  actions: ReadonlyMap<string, TaskAction>;
  /** A closed org: nothing is resumed. */
  closed: boolean;
  /** The account's mark; with none, nothing can be compared. */
  mark: string | undefined;
  /** The stored readings are marked as read from that account. */
  sameAccount: boolean;
  dismissed: Dismissed;
  now: Date;
  /** The zone of the expressions, when a next run shows it. */
  zone: Zone | null;
  /** Cards whose action was done on Claude and is not saved yet: they stay as they are. */
  held?: ReadonlyMap<string, ScheduledProblem>;
}

/** At most one per task: the first of switched on again, changed, paused, failed and run not found that was not dismissed. */
export function problemsOf({ refs, rows, approvals, records, actions, closed, mark, sameAccount, dismissed, now, zone, held }: ProblemInput): ScheduledProblem[] {
  const out: ScheduledProblem[] = [];
  for (const ref of refs) {
    const kept = held?.get(ref.id);
    if (kept) {
      out.push(kept);
      continue;
    }
    const row = rows.get(ref.id);
    const approval = approvals.get(ref.id);
    if (!row || row.gone || elsewhere(approval, mark)) continue;
    const found: Pick<ScheduledProblem, 'kind' | 'key' | 'runUrl' | 'action' | 'running' | 'missing'>[] = [];
    const record = records.get(ref.id);
    const done = actions.get(ref.id);
    // Without a new approval a card never offers to start or run it: the card opens the task.
    const withdrawn = withdrawnOf(record, done) !== undefined;
    // Whether an action on the task can work at all.
    const can = mark !== undefined && sameAccount && !byClaude(row);
    const comparison = mark !== undefined && sameAccount && (approval || record) ? compare(approval, record, row, { now: null, approved: null }, done?.time) : undefined;
    if (done?.switchedOn !== undefined && row.enabled === true) {
      const offered = can && !hasEnded(row, now);
      found.push({ kind: 'switchedOn', key: done.switchedOn, ...(offered ? { action: 'delete' as const, ...(outcomeOf(row.lastRun?.status) === 'running' ? { running: true as const } : {}) } : {}) });
    }
    if (mark !== undefined && comparison?.matches === false) found.push({ kind: 'changed', key: tokenOf(mark, row) });
    if (row.pausedOutside !== undefined && row.enabled !== true && !timeIsUp(row, now)) {
      found.push({ kind: 'paused', key: row.pausedOutside, ...(can && !closed && !withdrawn && comparison?.matches === true ? { action: 'resume' as const } : {}) });
    }
    const failures = failedRuns(row);
    const run = failures[0];
    const newest = row.runs?.[0] ?? row.lastRun;
    const inProgress = outcomeOf(newest?.status) === 'running';
    // The run the app started is under way: the earlier failure waits for what it gives.
    const retrying = inProgress && done?.ran !== undefined && newest?.startedAt === done.ran;
    // A task the app paused since that run: the user has acted on it, also once it is on again.
    const paused = (row.enabled === false ? done?.off : undefined) ?? done?.settled;
    const acted = run && paused !== undefined && !(Date.parse(run.startedAt ?? run.finishedAt ?? '') > Date.parse(paused));
    if (run && !acted && !retrying) {
      const url = claudeUrl(run.url);
      const repeated = failures.length >= REPEATED;
      const offered = repeated
        ? can && row.enabled !== false && !hasEnded(row, now)
        : can && !closed && !withdrawn && !inProgress && !(done?.run && attemptPending(done.run, now)) && runRefusal(row, { switchedOn: done?.switchedOn !== undefined, matches: comparison?.matches ?? null }, now) === null;
      const attempt = runAttemptOf(done, now);
      found.push({ ...(attempt ? { runAttempt: attempt } : {}), kind: 'failed', key: run.startedAt ?? run.finishedAt ?? run.url ?? row.readAt, ...(url === undefined ? {} : { runUrl: url }), ...(offered ? { action: repeated ? ('pause' as const) : ('run' as const) } : {}) });
    }
    const missing = missingOf(row, zone);
    if (missing) found.push({ kind: 'missing', key: missing.after ?? NO_RUN, missing });
    const hidden = dismissed.get(ref.id);
    const first = found.find((p) => hidden?.[p.kind] !== keptKey(p.key));
    if (!first) continue;
    const name = ref.name ?? row.name ?? approval?.name;
    out.push({ taskId: ref.id, owner: ref.owner, ...(name === undefined ? {} : { name }), ...first });
  }
  return out;
}
