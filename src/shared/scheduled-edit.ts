// Changing a task that is there: what the renderer sends and gets back. The same checks as the form of a new task.
import { planOwnerOf, planPlacesOf, planReachOf, planTextsOf, type ScheduledPlanBlock, type ScheduledPlanCard } from './scheduled-plan';
import { moreRuns, scheduleFormOf, type ScheduleForm } from './scheduled-form';

export interface ScheduledEditVersion {
  what: string;
  reads?: string;
  updates?: string;
  cron?: string;
  /** `cos` or a department id. */
  owner?: string;
  /** Uuids; absent when the task's connectors are not known. */
  connectors?: readonly string[];
  knows?: 'instructions' | 'org';
}

/** Some connector of `next` is not one of `now`: added, or swapped for another. */
const adds = (now: readonly string[] | undefined, next: readonly string[] | undefined): boolean => {
  if (!next) return false;
  if (!now) return true;
  const had = new Set(now.map((id) => id.toLowerCase()));
  return next.some((id) => !had.has(id.toLowerCase()));
};

/** The expression of `next` runs more often than the one on Claude or the one approved. */
export const moreOften = (now: string | undefined, next: string | undefined, approved?: string): boolean =>
  now !== undefined && next !== undefined && now !== next && (moreRuns(now, next) || (approved !== undefined && moreRuns(approved, next)));

/**
 * Whether a change lets the task do more than what was approved: then it is shown and approved. The name never does; nor do
 * fewer runs, another date of a single run, saying it updates nothing where it stated what it updates, connectors only
 * removed, or the org taken away. Another one in charge always does, and so does a connector added or swapped and the org
 * given. The screen uses it to say so before the press; the main process decides.
 */
export function widens(now: ScheduledEditVersion, next: ScheduledEditVersion, approvedCron?: string): boolean {
  if (now.what !== next.what || now.reads !== next.reads) return true;
  if (now.owner !== next.owner) return true;
  if (adds(now.connectors, next.connectors) || (next.knows === 'org' && now.knows !== 'org')) return true;
  if (now.updates !== next.updates && !(next.updates === '' && now.updates !== undefined)) return true;
  return moreOften(now.cron, next.cron, approvedCron);
}

/** What the form of a change starts from (`ScheduledTaskView.edit`), or why the task cannot be changed. */
export type ScheduledEditStart =
  /** `base`: opaque, sent back with the change. A place that is absent is not stated; '' says none. */
  /** `connectors`: the task's, by uuid; absent when they are not known whole, and then they are no part of the change. */
  | { ok: true; base: string; name: string; what: string; reads?: string; updates?: string; onlyMe?: boolean; owner: string; connectors?: string[]; knows: 'instructions' | 'org' }
  /** `changed`: it is not as approved. `text`: its text or name cannot be shown whole in the form. */
  | { ok: false; why: 'changed' | 'notComparable' | 'text' };

export interface ScheduledEditInput {
  id: string;
  base: string;
  name: string;
  what: string;
  /** Absent: the time stays as it is. */
  schedule?: ScheduleForm;
  reads?: string;
  updates?: string;
  onlyMe?: boolean;
  /** Each of these three, absent: it stays as it is. */
  owner?: string;
  connectors?: string[];
  knows?: 'instructions' | 'org';
}

export type ScheduledEditInputResult =
  | { ok: true; input: ScheduledEditInput }
  /** `badInput`: it carries what cannot be changed here. */
  | { ok: false; error: 'badInput' | 'missing' | 'tooLong' | 'badTime'; field?: keyof ScheduledEditInput };

const KEYS = ['id', 'base', 'name', 'what', 'schedule', 'reads', 'updates', 'onlyMe', 'owner', 'connectors', 'knows'];

/** An input from anything, cleaned as that of a new task. Never throws. */
export function editInputOf(v: unknown): ScheduledEditInputResult {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  if (Object.keys(o).some((k) => !KEYS.includes(k) && o[k] !== undefined)) return { ok: false, error: 'badInput' };
  const { id, base } = o;
  if (typeof id !== 'string' || !id || typeof base !== 'string' || !base) return { ok: false, error: 'badInput' };
  const texts = planTextsOf(o);
  if (!texts.ok) return texts;
  const schedule = o.schedule === undefined ? undefined : scheduleFormOf(o.schedule);
  if (schedule === null) return { ok: false, error: 'badTime', field: 'schedule' };
  const places = planPlacesOf(o);
  if (!places.ok) return places;
  const owner = o.owner === undefined ? undefined : planOwnerOf(o.owner);
  if (owner === '') return { ok: false, error: 'missing', field: 'owner' };
  const reach = planReachOf(o);
  if (!reach.ok) return { ok: false, error: 'badInput', field: reach.field };
  return { ok: true, input: { id, base, name: texts.name, what: texts.what, ...(schedule ? { schedule } : {}), ...places.places, ...(owner === undefined ? {} : { owner }), ...reach.reach } };
}

export interface ScheduledEditTime {
  /** Null: not one of the form's shapes. */
  form: ScheduleForm | null;
  cron?: string;
  once?: string;
}

/** Only what changes, each as it is and as it would be. A place absent is not stated. */
export interface ScheduledEditChanges {
  name?: { now: string; new: string };
  /** `cos` or department ids. */
  owner?: { now: string; new: string };
  knows?: { now: 'instructions' | 'org'; new: 'instructions' | 'org' };
  /** The names, each list whole. */
  connectors?: { now: string[]; new: string[] };
  /** `more`: it would run more often. */
  when?: { now: ScheduledEditTime; new: ScheduledEditTime; more?: true };
  /** The tools removed from the task; `now` null: it does not say. */
  tools?: { now: string[] | null; new: string[] };
  /** What the task is asked to do, whole. */
  what?: { now: string; new: string };
  reads?: { now?: string; new?: string };
  updates?: { now?: string; new?: string };
  never?: { now?: string; new: string };
  /** The rules the app writes change too, whatever the user chose: the task has none, or older ones. */
  rules?: { now: 'none' | 'old'; new: 'current' };
}

export type ScheduledEditBlock =
  | ScheduledPlanBlock
  /** Its connectors are not known well enough to keep them as they are. */
  | 'connectorsUnread'
  /** Its repository is not one that can be sent again as it is. */
  | 'otherRepository'
  /** No request the app can make says what it would be. */
  | 'unbuildable';

/** A change as shown: the new task as a plan shows one (`scope.trial` says whether it has to be tried), and what changes. */
export interface ScheduledEditCard extends Omit<ScheduledPlanCard, 'blocked' | 'like' | 'input'> {
  /** As of a new task; no `schedule` when the time stays and the form cannot say it. */
  input: Omit<ScheduledPlanCard['input'], 'schedule'> & { schedule?: ScheduleForm };
  id: string;
  changes: ScheduledEditChanges;
  /** Not empty: it cannot be sent. */
  blocked: ScheduledEditBlock[];
  /** `YYYY-MM-DD`, of the approval in force. */
  approvedOn: string;
  /** Whether the task is on now; a change leaves it so. */
  on: boolean;
}

export type ScheduledEditError =
  | 'off'
  | 'closedOrg'
  /** Its approval is withdrawn: a new one comes first. */
  | 'withdrawn'
  | 'account'
  | 'otherAccount'
  | 'recordUnread'
  /** The task, or what was approved of it, is not what the form or the summary started from. */
  | 'taskChanged'
  /** What it may use is not what the summary showed: make it again. */
  | 'scopeChanged'
  | 'badOwner'
  | 'past'
  | 'tooSoon'
  | 'trial'
  | 'orgNotChosen'
  | 'blocked'
  | 'expired'
  | 'writeFailed'
  | 'zoneUnknown'
  | 'badTime'
  /** Nothing differs. */
  | 'nothing'
  | 'missing'
  | 'tooLong'
  | 'badInput'
  | 'readFailed'
  /** An earlier change of the task is not ended. */
  | 'unconfirmed';

/** What came of a change that was sent. */
export type ScheduledEditOutcome =
  /** Read back: as it was. The summary may be approved again. */
  | 'notChanged'
  /** Not as asked; it was paused and is off. */
  | 'stillPaused'
  /** Not as asked, and read back off. */
  | 'switchedOff'
  /** Not as asked or not known, and not confirmed off. */
  | 'notSwitchedOff'
  /** Could not be confirmed: check on Claude. */
  | 'unconfirmed';

export type ScheduledEditPlanResult = { ok: true; card: ScheduledEditCard } | { ok: false; reason: ScheduledEditError; field?: keyof ScheduledEditInput };

export type ScheduledEditResult =
  /** `recordSaved` false: it is on Claude as asked and the org does not say so yet. */
  | { ok: true; recordSaved: boolean; alarm?: 'unasked' }
  | { ok: false; reason: ScheduledEditError | ScheduledEditOutcome; field?: keyof ScheduledEditInput; alarm?: 'unasked' | 'altered' };

/** `card`: it widens what the task does, so nothing was sent. */
export type ScheduledEditSaveResult = ScheduledEditResult | { ok: false; card: ScheduledEditCard };
