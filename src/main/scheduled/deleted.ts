// Tasks taken off the list: the record is brought in line when it could not be, and for 30 days a deleted one is read by id,
// to see whether it was switched on again.
import type { OrgTaskRef, ScheduledDetail, ScheduledTaskSummary } from '../../shared/scheduled';
import { actionsFile, isHidden, putAction, readActions, type TaskAction } from './actions-store';
import { readRecords, setRecordState } from './record';
import { summaryOf } from './store';

export const WATCH_DELETED_MS = 30 * 24 * 60 * 60_000;

/** Writes the record again where an action could not. A record of another file for a hidden task means it was added again. */
export function settleRecords(dataDir: string, orgId: string, hq: string | null): void {
  if (hq === null) return;
  const file = actionsFile(dataDir, orgId);
  const actions = readActions(file);
  if (actions.size === 0) return;
  const { whole, tasks } = readRecords(hq);
  for (const a of actions.values()) {
    const record = tasks.find((t) => t.id === a.id);
    if (isHidden(a) && record) {
      if (record.slug === a.slug) setRecordState(hq, a.slug, { id: a.id, status: 'removed' });
      else putAction(file, a.id, undefined);
    } else if (a.switchedOn && !record && whole) setRecordState(hq, a.slug, { id: a.id, status: 'on' });
  }
}

export const watched = (a: TaskAction, mark: string | undefined, now: Date): boolean =>
  a.deletedAt !== undefined && a.account === mark && now.getTime() - Date.parse(a.deletedAt) <= WATCH_DELETED_MS;

export interface DeletedDeps {
  dataDir: string;
  orgId: string;
  hq: string | null;
  mark: string | undefined;
  now: Date;
  read: (id: string) => Promise<ScheduledDetail>;
  stillSame: () => Promise<boolean>;
}

/** The deleted tasks found on again, now back among the org's. Null when the account changed meanwhile. */
export async function readDeleted(d: DeletedDeps): Promise<{ ref: OrgTaskRef; task: ScheduledTaskSummary }[] | null> {
  const file = actionsFile(d.dataDir, d.orgId);
  const back: { ref: OrgTaskRef; task: ScheduledTaskSummary }[] = [];
  const named = new Set(d.hq === null ? [] : readRecords(d.hq).tasks.map((t) => t.id));
  for (const a of readActions(file).values()) {
    if (a.deletedAt === undefined) continue;
    // While the record still names it, the entry is what keeps it off the list.
    if (d.now.getTime() - Date.parse(a.deletedAt) > WATCH_DELETED_MS) {
      if (!named.has(a.id)) putAction(file, a.id, undefined);
      continue;
    }
    if (!watched(a, d.mark, d.now)) continue;
    const read = await d.read(a.id);
    if (!(await d.stillSame())) return null;
    if (read.task?.enabled === true) {
      const { deletedAt: _deleted, off: _off, time: _time, ...rest } = a;
      if (!putAction(file, a.id, { ...rest, switchedOn: d.now.toISOString() })) continue;
      if (d.hq !== null) setRecordState(d.hq, a.slug, { id: a.id, status: 'on' });
      back.push({ ref: { id: a.id, owner: a.owner, ...(a.name === undefined ? {} : { name: a.name }) }, task: summaryOf(read.task) });
    } else if (!read.task && read.reason === 'notFound' && !named.has(a.id)) putAction(file, a.id, undefined);
  }
  return back;
}
