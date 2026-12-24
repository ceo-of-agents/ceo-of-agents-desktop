// Creating a scheduled task from the app: what the renderer sends and gets back. A plan is made first and shown; only that
// plan can be created, once.
import { line, multiline } from './remote-trigger';
import type { ScheduledTaskFacts, ScheduledTimeInfo } from './scheduled';
import { scheduleFormOf, type ScheduleForm } from './scheduled-form';

export const MAX_PLAN_NAME = 100;
export const MAX_PLAN_WHAT = 4000;
const MAX_OWNER = 100;

export interface ScheduledPlanInput {
  name: string;
  /** What the task is asked to do. */
  what: string;
  schedule: ScheduleForm;
  /** `cos` or a department id. */
  owner: string;
}

export type ScheduledPlanInputResult = { ok: true; input: ScheduledPlanInput } | { ok: false; error: 'missing' | 'tooLong' | 'badTime'; field: keyof ScheduledPlanInput };

/** An input from anything, cleaned and field by field. Never throws. */
export function planInputOf(v: unknown): ScheduledPlanInputResult {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const text = (x: unknown): string => (typeof x === 'string' ? x : '');
  // One past the limit is enough to know it is over.
  const name = line(text(o.name), MAX_PLAN_NAME + 1).text.trim();
  if (!name) return { ok: false, error: 'missing', field: 'name' };
  if (name.length > MAX_PLAN_NAME) return { ok: false, error: 'tooLong', field: 'name' };
  const what = multiline(text(o.what), Number.MAX_SAFE_INTEGER).text.trim();
  if (!what) return { ok: false, error: 'missing', field: 'what' };
  if (what.length > MAX_PLAN_WHAT) return { ok: false, error: 'tooLong', field: 'what' };
  const schedule = scheduleFormOf(o.schedule);
  if (!schedule) return { ok: false, error: 'badTime', field: 'schedule' };
  const owner = line(text(o.owner), MAX_OWNER).text;
  if (!owner) return { ok: false, error: 'missing', field: 'owner' };
  return { ok: true, input: { name, what, schedule, owner } };
}

export type ScheduledPlanError =
  /** The section, or creating, is switched off. */
  | 'off'
  | 'closedOrg'
  /** The org's record could not be read whole. */
  | 'recordUnread'
  /** The one in charge is not a role of the org. */
  | 'badOwner'
  | 'missing'
  | 'tooLong'
  | 'badTime'
  /** The single time has passed. */
  | 'past'
  /** It would start before it could be read back. */
  | 'tooSoon';

/** Why a plan cannot be created yet. */
export type ScheduledPlanBlock =
  /** No task of the account says where it runs: there is none to take after. */
  | 'noEnvironment'
  /** The same, but the account's list was not read whole. */
  | 'listUnread'
  /** Who is signed in is not known. */
  | 'unknownAccount';

/** A task of an attempt left open, switched off (or not confirmed so) when the org or the section was opened later. */
export interface ScheduledLateCreation {
  /** The plan's id. */
  key: string;
  name?: string;
  /** `on`: the switch-off is not confirmed; it is tried again at each opening. */
  state: 'off' | 'on';
  /** A call the app did not ask for was tried while switching it off. */
  unasked?: true;
}

/** A plan as shown: what will be on Claude, derived from the request itself. */
export interface ScheduledPlanCard {
  planId: string;
  input: ScheduledPlanInput;
  task: ScheduledTaskFacts & { time?: ScheduledTimeInfo };
  stated: { never: string; ifUnsure: string };
  instructions: string;
  account: string | null;
  /** The name of the task whose environment and model it takes. */
  like?: string;
  /** Not empty: it cannot be created. */
  blocked: ScheduledPlanBlock[];
}

export type ScheduledPlanResult = { ok: true; card: ScheduledPlanCard } | { ok: false; error: ScheduledPlanError; field?: keyof ScheduledPlanInput };

export type ScheduledCreateError =
  | 'off'
  | 'closedOrg'
  | 'recordUnread'
  | 'badOwner'
  /** Who is signed in is not known, or is not who the plan was made for. Nothing was sent. */
  | 'account'
  /** The plan has something in its way. Nothing was sent. */
  | 'blocked'
  | 'past'
  | 'tooSoon'
  /** The plan is not held any more: make it again. Nothing was sent. */
  | 'expired'
  /** The attempt could not be written down, so nothing was sent. */
  | 'writeFailed'
  /** Nothing was created (the request never left), and pressing again is allowed. */
  | 'notSent'
  /** Nothing was created (Claude turned the request down), and pressing again is allowed. */
  | 'refused'
  /** It may exist. The plan is never sent again. */
  | 'unconfirmed'
  /** Created, not as approved or not checkable, and read back off. */
  | 'switchedOff'
  /** Created, not as approved or not checkable, and not confirmed off. */
  | 'notSwitchedOff';

/** `alarm` `unasked`: a call the app did not ask for was tried meanwhile. */
export type ScheduledCreateResult =
  /** `recordSaved` false: it is on Claude as approved and the org does not say so yet. `firstRun`: RFC 3339, when known. */
  | { ok: true; id: string; name: string; recordSaved: boolean; once: boolean; firstRun?: string; alarm?: 'unasked' }
  /** `id`: the task on Claude, only with `switchedOff` and `notSwitchedOff`. */
  | { ok: false; reason: ScheduledCreateError; id?: string; alarm?: 'unasked' };
