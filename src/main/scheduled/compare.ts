// What the user approved against what a task is now. Pure.
import type { ScheduledChange, ScheduledTaskSummary } from '../../shared/scheduled';
import type { Approval } from './approved';
import type { OrgRecord } from './record';
import { fingerprint } from './store';

const sorted = (list: string[] | undefined): string[] | null => (list ? [...list].sort() : null);
const sameSet = (a: string[], b: string[]): boolean => new Set(a).size === new Set(b).size && a.every((x) => b.includes(x));

/** The same single run, however its time is written. */
export const sameTime = (a: string | undefined, b: string | undefined): boolean => a === b || Date.parse(a ?? '') === Date.parse(b ?? '');

/** What the user saw of a task, as one fingerprint: the account, and the facts an approval holds. */
export const tokenOf = (account: string, t: ScheduledTaskSummary): string =>
  fingerprint(JSON.stringify([account, t.id, t.name ?? null, t.instructionsHash ?? null, t.cron ?? null, t.once ?? null, sorted(t.connectors), t.connectorsHash ?? null, sorted(t.repositories)]));

export interface Comparison {
  /** Null: cannot be compared. */
  matches: boolean | null;
  change?: Omit<ScheduledChange, 'token'>;
}

/**
 * Against the app's approval; with none (the record was written by someone else) against the record's text and connectors.
 * `texts` are the instructions to show beside a change.
 */
export function compare(approval: Approval | undefined, record: OrgRecord | undefined, now: ScheduledTaskSummary, texts: { now: string | null; approved: string | null }): Comparison {
  const change: Omit<ScheduledChange, 'token'> = {};
  let unknown = false;

  const expected = approval ? approval.instructionsHash : record && fingerprint(record.instructions);
  const actual = approval ? now.instructionsHash : now.textHash;
  if (expected === undefined || actual === undefined) unknown = true;
  else if (expected !== actual) change.instructions = texts;

  if (approval && (approval.cron !== undefined || approval.once !== undefined)) {
    if (now.cron === undefined && now.once === undefined) unknown = true;
    else if (approval.cron !== now.cron || !sameTime(approval.once, now.once)) {
      const { cron, once, nextRun } = now;
      change.when = { now: { ...(cron === undefined ? {} : { cron }), ...(once === undefined ? {} : { once }), ...(nextRun === undefined ? {} : { nextRun }) }, approved: { ...(approval.cron === undefined ? {} : { cron: approval.cron }), ...(approval.once === undefined ? {} : { once: approval.once }) } };
    }
  }

  for (const key of ['connectors', 'repositories'] as const) {
    const approved = approval ? approval[key] : key === 'connectors' ? record?.connectors : undefined;
    const current = now[key];
    if (!approved) continue;
    if (!current) unknown = true;
    else if (!sameSet(current, approved)) change[key] = { now: current, approved };
  }

  // The same names with another address. An approval or a reading with no fingerprint says nothing about it.
  const address = !!approval?.connectorsHash && !!now.connectorsHash && approval.connectorsHash !== now.connectorsHash;
  if (address && !change.connectors) change.connectors = { now: now.connectors ?? [], approved: approval.connectors ?? [], address: true };

  if (Object.keys(change).length > 0) return { matches: false, change };
  return { matches: unknown ? null : true };
}
