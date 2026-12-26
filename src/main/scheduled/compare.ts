// What the user approved against what a task is now. Pure.
import type { ScheduledChange, ScheduledTaskSummary } from '../../shared/scheduled';
import { fitsNext, type Zone } from '../../shared/scheduled-form';
import { LATE_MS } from '../../shared/scheduled-rules';
import type { UpdateBody } from './act';
import type { Approval } from './approved';
import type { EditBody } from './edit-body';
import { lockHeld } from './lock';
import type { OrgRecord } from './record';
import { fingerprint } from './store';

const sorted = (list: string[] | undefined): string[] | null => (list ? [...list].sort() : null);
const sameSet = (a: string[], b: string[]): boolean => new Set(a).size === new Set(b).size && a.every((x) => b.includes(x));

/** The same single run, however its time is written. */
export const sameTime = (a: string | undefined, b: string | undefined): boolean => a === b || Date.parse(a ?? '') === Date.parse(b ?? '');

/** A time saved in the app, with the zone its expression was written in. */
export interface SavedTime {
  cron?: string;
  once?: string;
  zone?: Zone;
}

/**
 * Whether the task is at the time saved, and its next run (when given) is one that time means. An expression whose zone was
 * not kept must fit both readings.
 */
export function atTime(task: { cron?: string; once?: string; enabled?: boolean; nextRun?: string }, time: SavedTime, zone: Zone | undefined = time.zone): boolean {
  if (task.cron !== time.cron || !sameTime(task.once, time.once)) return false;
  if (task.enabled !== true || task.nextRun === undefined) return true;
  if (time.cron === undefined) return Math.abs(Date.parse(task.nextRun) - Date.parse(time.once ?? '')) <= LATE_MS / 2;
  return (zone ? [zone] : (['utc', 'local'] as const)).every((z) => fitsNext(time.cron!, task.nextRun!, z));
}

/**
 * Whether anything but the asked fields of an `update` differs between the reading before and the one after. A fact that only
 * one of them gives differs too: the update may have been taken as the whole task. Next and last run move by themselves.
 */
export function changedMore(before: ScheduledTaskSummary, after: ScheduledTaskSummary, body: UpdateBody | EditBody): boolean {
  const set = (list: string[] | undefined) => (list ? JSON.stringify(sorted(list)) : undefined);
  const facts = (t: ScheduledTaskSummary) => ({
    name: 'name' in body ? undefined : t.name,
    instructions: 'job_config' in body ? undefined : t.instructionsHash,
    connectors: set(t.connectors),
    addresses: t.connectorsHash,
    repositories: set(t.repositories),
    tools: set(t.blockedTools),
    enabled: 'enabled' in body ? undefined : t.enabled,
    cron: 'cron_expression' in body ? undefined : t.cron,
    once: 'run_once_at' in body || t.once === undefined ? undefined : Date.parse(t.once),
  });
  const [a, b] = [facts(before), facts(after)];
  // `Object.is`: a time that cannot be parsed is NaN both times.
  return (Object.keys(a) as (keyof typeof a)[]).some((k) => !Object.is(a[k], b[k]));
}

/** What the user saw of a task, as one fingerprint: the account, and the facts an approval holds. */
export const tokenOf = (account: string, t: ScheduledTaskSummary): string =>
  fingerprint(JSON.stringify([account, t.id, t.name ?? null, t.instructionsHash ?? null, t.cron ?? null, t.once ?? null, sorted(t.connectors), t.connectorsHash ?? null, sorted(t.repositories), sorted(t.blockedTools)]));

export interface Comparison {
  /** Null: cannot be compared. */
  matches: boolean | null;
  change?: Omit<ScheduledChange, 'token'>;
}

/**
 * Against the app's approval; with none (the record was written by someone else) against the record's text and connectors.
 * `texts` are the instructions to show beside a change. `saved`: a time the user saved in the app; while the task is at it,
 * it is the approved one, also before the approval can be written.
 */
export function compare(
  approval: Approval | undefined,
  record: OrgRecord | undefined,
  now: ScheduledTaskSummary,
  texts: { now: string | null; approved: string | null },
  saved?: SavedTime,
): Comparison {
  const change: Omit<ScheduledChange, 'token'> = {};
  let unknown = false;

  const expected = approval ? approval.instructionsHash : record && fingerprint(record.instructions);
  const actual = approval ? now.instructionsHash : now.textHash;
  if (expected === undefined || actual === undefined) unknown = true;
  else if (expected !== actual) change.instructions = texts;

  const own = !!saved && atTime(now, saved);
  if (!own && approval && (approval.cron !== undefined || approval.once !== undefined)) {
    if (now.cron === undefined && now.once === undefined) unknown = true;
    else if (approval.cron !== now.cron || !sameTime(approval.once, now.once)) {
      const { cron, once, nextRun } = now;
      change.when = { now: { ...(cron === undefined ? {} : { cron }), ...(once === undefined ? {} : { once }), ...(nextRun === undefined ? {} : { nextRun }) }, approved: { ...(approval.cron === undefined ? {} : { cron: approval.cron }), ...(approval.once === undefined ? {} : { once: approval.once }) } };
    }
  }

  for (const key of ['connectors', 'repositories'] as const) {
    const approved = approval ? approval[key] : key === 'connectors' ? record?.connectors : undefined;
    const current = now[key];
    if (!approved) {
      // An approval with no repository was made on a reading that gave none: one given now was attached since.
      if (approval && key === 'repositories' && current?.length) change.repositories = { now: current, approved: [] };
      continue;
    }
    if (!current) unknown = true;
    else if (!sameSet(current, approved)) change[key] = { now: current, approved };
  }

  // A lock approved and not read back the same, or not said: it may be gone.
  if (approval?.blockedTools && !lockHeld(now.blockedTools, approval.blockedTools)) change.tools = true;

  // The same names with another address. An approval with no fingerprint says nothing about it; a reading with none cannot
  // be compared with one that has it.
  if (approval?.connectorsHash && now.connectors?.length && !now.connectorsHash) unknown = true;
  const address = !!approval?.connectorsHash && !!now.connectorsHash && approval.connectorsHash !== now.connectorsHash;
  if (address && !change.connectors) change.connectors = { now: now.connectors ?? [], approved: approval.connectors ?? [], address: true };

  if (Object.keys(change).length > 0) return { matches: false, change };
  return { matches: unknown ? null : true };
}
