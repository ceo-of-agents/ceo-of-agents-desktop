// The problems of an org's tasks, from what was last read: one card per task in "Waiting on you". Pure: it starts nothing and
// reads nothing. A task is looked at only when the org's record names it and the app has a reading of it.
import type { OrgTaskRef, ScheduledProblem, ScheduledProblemKind, ScheduledRun, ScheduledTaskFacts } from '../../shared/scheduled';
import { hasEnded, outcomeOf } from '../../shared/scheduled-rules';
import { elsewhere, type Approval } from './approved';
import { compare, tokenOf } from './compare';
import { keptKey, type Dismissed } from './dismissed';
import { claudeUrl } from './parse';
import type { OrgRecord } from './record';
import type { StoredTask } from './store';

/** A one-time task that has run, or whose time has passed: that it is off says nothing. */
export const timeIsUp = (task: ScheduledTaskFacts, now: Date): boolean =>
  task.once !== undefined && task.cron === undefined && (hasEnded(task, now) || Date.parse(task.once) <= now.getTime());

/** The failed run not followed by a good one. A run that is running, stopped or not understood settles nothing. */
function failedRun({ runs = [], lastRun }: StoredTask): ScheduledRun | undefined {
  // `lastRun` is the newest; the kept run of the same start holds everything known of it.
  const newest = lastRun && (runs.find((r) => r.startedAt !== undefined && r.startedAt === lastRun.startedAt) ?? lastRun);
  const all = newest ? [newest, ...runs.filter((r) => r !== newest)] : runs;
  const decisive = all.find((r) => outcomeOf(r.status) === 'failed' || outcomeOf(r.status) === 'finished');
  return decisive && outcomeOf(decisive.status) === 'failed' ? decisive : undefined;
}

export interface ProblemInput {
  /** The tasks the org's record names. */
  refs: Iterable<OrgTaskRef>;
  /** The stored readings, of the account signed in (or, before it is known, of the account the file is marked with). */
  rows: ReadonlyMap<string, StoredTask>;
  approvals: ReadonlyMap<string, Approval>;
  records: ReadonlyMap<string, OrgRecord>;
  /** The account's mark; with none, nothing can be compared. */
  mark: string | undefined;
  /** The stored readings are marked as read from that account. */
  sameAccount: boolean;
  dismissed: Dismissed;
  now: Date;
}

/** At most one per task: the first of changed, paused and failed that was not dismissed. */
export function problemsOf({ refs, rows, approvals, records, mark, sameAccount, dismissed, now }: ProblemInput): ScheduledProblem[] {
  const out: ScheduledProblem[] = [];
  for (const ref of refs) {
    const row = rows.get(ref.id);
    const approval = approvals.get(ref.id);
    if (!row || row.gone || elsewhere(approval, mark)) continue;
    const found: { kind: ScheduledProblemKind; key: string; runUrl?: string }[] = [];
    const record = records.get(ref.id);
    if (mark !== undefined && sameAccount && (approval || record) && compare(approval, record, row, { now: null, approved: null }).matches === false) {
      found.push({ kind: 'changed', key: tokenOf(mark, row) });
    }
    if (row.pausedOutside !== undefined && row.enabled !== true && !timeIsUp(row, now)) found.push({ kind: 'paused', key: row.pausedOutside });
    const run = failedRun(row);
    if (run) {
      const url = claudeUrl(run.url);
      found.push({ kind: 'failed', key: run.startedAt ?? run.finishedAt ?? run.url ?? row.readAt, ...(url === undefined ? {} : { runUrl: url }) });
    }
    const hidden = dismissed.get(ref.id);
    const first = found.find((p) => hidden?.[p.kind] !== keptKey(p.key));
    if (!first) continue;
    const name = ref.name ?? row.name ?? approval?.name;
    out.push({ taskId: ref.id, owner: ref.owner, ...(name === undefined ? {} : { name }), ...first });
  }
  return out;
}
