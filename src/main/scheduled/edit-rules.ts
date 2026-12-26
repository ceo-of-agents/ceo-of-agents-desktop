// What a change of a task starts from, and whether it widens what the task does. Pure.
import { planNameOf, placeStated, planPlaceOf, planWhatOf, MAX_PLAN_CONNECTORS, MAX_PLAN_NAME, MAX_PLAN_WHAT } from '../../shared/scheduled-plan';
import type { ScheduledTask } from '../../shared/scheduled';
import type { ScheduledEditStart } from '../../shared/scheduled-edit';
import type { TaskAction } from './actions-store';
import type { Approval } from './approved';
import { tokenOf } from './compare';
import type { TaskConnections } from './connectors';
import { whatOf } from './plan';
import { NOT_STATED, type OrgRecord } from './record';
import { fingerprint, type StoredTask } from './store';

export { moreOften, widens } from '../../shared/scheduled-edit';

/** The places the record states, as a form takes them. */
export function statedPlaces(record: OrgRecord): { reads?: string; updates?: string } {
  const of = (v: string | undefined) => (v === NOT_STATED ? undefined : planPlaceOf(placeStated(v)));
  const [reads, updates] = [of(record.reads), of(record.updates)];
  return { ...(reads === undefined ? {} : { reads }), ...(updates === undefined ? {} : { updates }) };
}

/**
 * The uuids of the connectors a reading puts on the task, each once and in its order; null when they are not known whole.
 * `connected` has to be of the same names as the task: another reading says nothing about these.
 */
export function connectorsOn(task: Pick<ScheduledTask, 'connectors'>, connected: TaskConnections | null, nested: boolean): string[] | null {
  if (!task.connectors || nested) return null;
  if (task.connectors.length === 0) return [];
  if (!connected || connected.unread || connected.other.length > 0) return null;
  const refs = [...new Map(connected.refs.map((r) => [r.uuid.toLowerCase(), r])).values()];
  if (refs.length === 0 || refs.length > MAX_PLAN_CONNECTORS) return null;
  const names = new Set(task.connectors);
  return refs.every((r) => names.has(r.name)) && [...names].every((n) => refs.some((r) => r.name === n)) ? refs.map((r) => r.uuid) : null;
}

export const approvalMark = (approval: Approval): string => fingerprint(JSON.stringify(approval));

/** Everything a form starts from, as one fingerprint: the task, whether it is on, what was approved and what is recorded. */
export const baseOf = (mark: string, row: StoredTask, approval: Approval, record: OrgRecord): string =>
  fingerprint(JSON.stringify([tokenOf(mark, row), row.enabled === true, approvalMark(approval), record.owner, record.reads ?? null, record.updates ?? null, record.knows ?? null]));

interface Kept {
  approval: Approval | undefined;
  record: OrgRecord | undefined;
  row: StoredTask | undefined;
  action: TaskAction | undefined;
  mark: string | undefined;
  sameAccount: boolean;
  /** What `compare` says. */
  matches: boolean | null;
  /** The role in charge. */
  owner: string;
  /** Its connectors by uuid; null when not known whole. */
  connectors: string[] | null;
}

/** Something done to the task is not ended: nothing is changed on top of it. */
export const unfinished = (action: TaskAction | undefined): boolean => !!(action?.edit || action?.unsaved || action?.time || action?.switchedOn);

export function editStart({ approval, record, row, action, mark, sameAccount, matches, owner, connectors }: Kept): ScheduledEditStart {
  if (matches === false) return { ok: false, why: 'changed' };
  const no = { ok: false, why: 'notComparable' } as const;
  if (matches !== true || !approval || approval.account !== mark || !record || !row || row.gone || !sameAccount) return no;
  if (row.enabled === undefined || unfinished(action) || approval.textHash !== fingerprint(record.instructions)) return no;
  const what = planWhatOf(whatOf(record.instructions));
  // The name on Claude: another one here would rename the task unasked.
  const name = planNameOf(row.name);
  if (!what || what.length > MAX_PLAN_WHAT || !name || name.length > MAX_PLAN_NAME) return { ok: false, why: 'text' };
  return { ok: true, base: baseOf(mark, row, approval, record), name, what, ...statedPlaces(record), ...(approval.onlyMe ? { onlyMe: true } : {}), owner, ...(connectors ? { connectors } : {}), knows: record.knows === 'org' ? 'org' : 'instructions' };
}
