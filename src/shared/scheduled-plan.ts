// Creating a scheduled task from the app: what the renderer sends and gets back. A plan is made first and shown; only that
// plan can be created, once.
import { line, multiline } from './remote-trigger';
import type { ScheduledTaskFacts, ScheduledTimeInfo } from './scheduled';
import { scheduleFormOf, type ScheduleForm } from './scheduled-form';

export const MAX_PLAN_NAME = 100;
export const MAX_PLAN_WHAT = 4000;
const MAX_OWNER = 100;
/** Of what a task reads, and of what it updates. */
export const MAX_PLAN_PLACE = 500;
export const MAX_PLAN_CONNECTORS = 10;
/** How far ahead the first run must be: the task is read back before it can start. */
export const CREATE_LEAD_MS = 5 * 60_000;
export const PLAN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ScheduledPlanInput {
  name: string;
  /** What the task is asked to do. */
  what: string;
  schedule: ScheduleForm;
  /** `cos` or a department id. */
  owner: string;
  reads?: string;
  /** '': it states that it updates nothing. Undefined: not stated. */
  updates?: string;
  onlyMe?: boolean;
  /** Connector uuids. */
  connectors?: string[];
  knows?: 'instructions' | 'org';
}

/**
 * A connector of the account for one role. `forbidden`: by the org or this computer. `unclear`: another looks the same.
 * `noId`: no task read says where it is. `notGiven`: the role does not have it. `missing`: a chat says it is not connected.
 * `unknown`: nothing says whether it is.
 */
export type ScheduledConnectorState = 'ready' | 'missing' | 'notGiven' | 'forbidden' | 'noId' | 'unclear' | 'unknown';

export interface ScheduledConnectorChoice {
  /** The uuid, or the name with `noId`. */
  id: string;
  name: string;
  /** Its host only. */
  address?: string;
  state: ScheduledConnectorState;
}

export interface ScheduledConnectors {
  choices: ScheduledConnectorChoice[];
  /** The account's list of tasks was read whole. */
  complete: boolean;
}

export const pickable = (state: ScheduledConnectorState): boolean => state === 'ready' || state === 'unknown';

export type ScheduledPlanInputResult = { ok: true; input: ScheduledPlanInput } | { ok: false; error: 'missing' | 'tooLong' | 'badTime' | 'badConnectors' | 'badKnows'; field: keyof ScheduledPlanInput };

/** Why a text field of a form is not one. */
export type PlanFieldError = { ok: false; error: 'missing' | 'tooLong'; field: 'name' | 'what' | 'reads' | 'updates' };

const textOf = (x: unknown): string => (typeof x === 'string' ? x : '');

/** A name as it is sent. One past the limit is enough to know it is over. */
export const planNameOf = (v: unknown): string => line(textOf(v), MAX_PLAN_NAME + 1).text.trim();
/** What a task is asked to do, as it is sent. */
export const planWhatOf = (v: unknown): string => multiline(textOf(v), Number.MAX_SAFE_INTEGER).text.trim();
/** A place as it is sent; undefined, not stated, for anything but a text: '' would say "nothing". */
export const planPlaceOf = (v: unknown): string | undefined => (typeof v === 'string' ? line(v, MAX_PLAN_PLACE + 1).text.trim() : undefined);

/** The record's word for a place stated as none. */
export const RECORD_NONE = 'none';
export const placeRecorded = (v: string): string => (v === '' ? RECORD_NONE : v);
/** A place as a record states it: its word for none is ''; what it does not state stays so. */
export const placeStated = (v: string | undefined): string | undefined => (v === RECORD_NONE ? '' : v);

/** The name and the text of a form, cleaned. */
export function planTextsOf(o: Record<string, unknown>): { ok: true; name: string; what: string } | PlanFieldError {
  const name = planNameOf(o.name);
  if (!name) return { ok: false, error: 'missing', field: 'name' };
  if (name.length > MAX_PLAN_NAME) return { ok: false, error: 'tooLong', field: 'name' };
  const what = planWhatOf(o.what);
  if (!what) return { ok: false, error: 'missing', field: 'what' };
  if (what.length > MAX_PLAN_WHAT) return { ok: false, error: 'tooLong', field: 'what' };
  return { ok: true, name, what };
}

/** `reads`, `updates` and "only I use it", cleaned. */
export function planPlacesOf(o: Record<string, unknown>): { ok: true; places: Pick<ScheduledPlanInput, 'reads' | 'updates' | 'onlyMe'> } | PlanFieldError {
  const places: Pick<ScheduledPlanInput, 'reads' | 'updates' | 'onlyMe'> = {};
  for (const field of ['reads', 'updates'] as const) {
    const place = planPlaceOf(o[field]);
    if (place === undefined) continue;
    if (place.length > MAX_PLAN_PLACE) return { ok: false, error: 'tooLong', field };
    places[field] = place;
  }
  if (typeof o.onlyMe === 'boolean') places.onlyMe = o.onlyMe;
  return { ok: true, places };
}

/** An input from anything, cleaned and field by field. Never throws. */
export function planInputOf(v: unknown): ScheduledPlanInputResult {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const texts = planTextsOf(o);
  if (!texts.ok) return texts;
  const schedule = scheduleFormOf(o.schedule);
  if (!schedule) return { ok: false, error: 'badTime', field: 'schedule' };
  const owner = planOwnerOf(o.owner);
  if (!owner) return { ok: false, error: 'missing', field: 'owner' };
  const places = planPlacesOf(o);
  if (!places.ok) return places;
  const reach = planReachOf(o);
  if (!reach.ok) return reach;
  return { ok: true, input: { name: texts.name, what: texts.what, schedule, owner, ...places.places, ...reach.reach } };
}

/** Who is in charge as typed: one line, '' for none. */
export const planOwnerOf = (v: unknown): string => line(textOf(v), MAX_OWNER).text;

/** The connectors and what it knows, cleaned. An absent one is not said. */
export function planReachOf(o: Record<string, unknown>): { ok: true; reach: Pick<ScheduledPlanInput, 'connectors' | 'knows'> } | { ok: false; error: 'badConnectors' | 'badKnows'; field: 'connectors' | 'knows' } {
  const reach: Pick<ScheduledPlanInput, 'connectors' | 'knows'> = {};
  if (o.connectors !== undefined) {
    const ids = connectorIds(o.connectors);
    if (!ids) return { ok: false, error: 'badConnectors', field: 'connectors' };
    reach.connectors = ids;
  }
  if (o.knows !== undefined) {
    if (o.knows !== 'instructions' && o.knows !== 'org') return { ok: false, error: 'badKnows', field: 'knows' };
    reach.knows = o.knows;
  }
  return { ok: true, reach };
}

/** Each uuid once; null for anything else: a connector is never dropped unsaid. */
function connectorIds(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const ids = new Map<string, string>();
  for (const id of v) {
    if (typeof id !== 'string' || !PLAN_UUID.test(id)) return null;
    if (!ids.has(id.toLowerCase())) ids.set(id.toLowerCase(), id);
  }
  return ids.size > MAX_PLAN_CONNECTORS ? null : [...ids.values()];
}

/** What says where a task reads and writes. */
export type ScheduledPlanPlaces = Pick<ScheduledPlanInput, 'reads' | 'updates' | 'onlyMe' | 'connectors'>;

/**
 * It writes where others look, unless only the user uses it: it names a place it updates (blank text counts) or, with none
 * stated, it has a connector. Only an empty `updates` says it updates nothing.
 */
export const writesShared = ({ onlyMe, updates, connectors }: ScheduledPlanPlaces): boolean => !onlyMe && (updates === undefined ? !!connectors?.length : updates !== '');

/** It reads what others wrote. Not stated, with a connector: it may. */
export const readsOthers = ({ reads, connectors }: ScheduledPlanPlaces): boolean => (reads === undefined ? !!connectors?.length : reads !== '');

/** Whether the org is offered to it from the start: not when it both reads others and writes where they look. */
export const startsWithOrg = (input: ScheduledPlanPlaces, onGithub: boolean): boolean => onGithub && !(writesShared(input) && readsOthers(input));

/** Whether anyone can read a repository; `unknown` when that could not be checked. */
export type ScheduledOrgVisibility = 'public' | 'private' | 'unknown';

/** What giving tasks the whole org would attach, and whether it was chosen. `off`: creating is switched off, or the org cannot be read. */
export interface ScheduledOrgAccess {
  state: 'ready' | 'notOnGithub' | 'several' | 'insideAnother' | 'closedOrg' | 'off';
  /** `owner/repo`, with `ready`. */
  repository?: string;
  visibility?: ScheduledOrgVisibility;
  /** YYYY-MM-DD, when the choice holds. */
  chosenOn?: string;
  /** The hq has changes GitHub may not have; null when that cannot be told. */
  unsynced?: boolean | null;
  /** With `ready`: the GitHub name this computer is set up with for the repository; null when not known. */
  githubAccount?: string | null;
  account: string | null;
}

export type ScheduledOrgChoiceResult = { ok: true } | { ok: false; reason: 'off' | 'closedOrg' | 'account' | 'changed' | 'writeFailed' };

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
  /** Not a short list of connector uuids. */
  | 'badConnectors'
  | 'badKnows'
  /** The single time has passed. */
  | 'past'
  /** It would start before it could be read back. */
  | 'tooSoon';

/**
 * What a department's task knows of its department's rules. `read`: it reads them at each run. `notKnown`: it has no org to
 * read them in. `before`: made with the org before tasks could read them. `asIs`: its text does not end with the app's rules.
 */
export type ScheduledOwnerRules = 'read' | 'notKnown' | 'before' | 'asIs';

/** Why a plan cannot be created yet. */
export type ScheduledPlanBlock =
  /** No task of the account says where it runs: there is none to take after. */
  | 'noEnvironment'
  /** The same, but the account's list was not read whole. */
  | 'listUnread'
  /** Who is signed in is not known. */
  | 'unknownAccount'
  /** A picked connector is not connected. */
  | 'connectorMissing'
  /** The role does not have it. */
  | 'connectorNotGiven'
  | 'connectorForbidden'
  /** It cannot be told apart from another, or no request can name it. */
  | 'connectorUnclear'
  /** It asks to know the org, which is on no GitHub repository. */
  | 'orgNotOnGithub'
  /** The same, but it is on more than one. */
  | 'orgSeveralRepos'
  | 'orgInsideAnother'
  /** The files of the department in charge, which it would work by, cannot be read. */
  | 'roleFiles';

/** A task of an attempt left open, switched off (or not confirmed so) when the org or the section was opened later. */
export interface ScheduledLateCreation {
  /** The plan's id. */
  key: string;
  name?: string;
  /** `on`: the switch-off is not confirmed; it is tried again at each opening. */
  state: 'off' | 'on';
  /** A call the app did not ask for was tried while switching it off. */
  unasked?: true;
  /** It is as approved: switched off only because the org is closed. */
  closed?: true;
}

/** The tools every task the app creates is set not to have, by what they do (see `scheduled.diff.toolsOff`). */
export const REMOVED_TOOLS = {
  shell: ['Bash', 'PowerShell', 'Monitor', 'REPL'],
  files: ['Edit', 'Write', 'NotebookEdit', 'EnterWorktree', 'ExitWorktree'],
  web: ['WebFetch', 'WebSearch'],
  publishing: ['Artifact', 'ShareOnboardingGuide', 'CodeHost'],
  messages: ['SendMessage', 'SendUserFile', 'PushNotification'],
} as const;

/** A plan as shown: what will be on Claude, derived from the request itself. */
export interface ScheduledPlanCard {
  planId: string;
  input: ScheduledPlanInput;
  /** `blockedTools`: what the request itself removes. */
  task: ScheduledTaskFacts & { time?: ScheduledTimeInfo; blockedTools?: string[] };
  stated: { never: string; ifUnsure: string };
  /** What was asked about what it knows and touches; `repository` only when one is attached. */
  scope: { knows: 'instructions' | 'org'; repository?: string; org?: { repository: string; visibility: ScheduledOrgVisibility; chosen: boolean; unsynced: boolean | null }; shared: boolean; readsOthers: boolean; trial: 'notNeeded' | 'missing' | 'passed'; connectors: ScheduledConnectorChoice[] };
  instructions: string;
  account: string | null;
  /** The name of the task whose environment and model it takes. */
  like?: string;
  /** Not empty: it cannot be created. */
  blocked: ScheduledPlanBlock[];
  /** See `ScheduledOwnerRules`; absent for the chief of staff. */
  ownerRules?: 'read' | 'notKnown';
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
  /** What it may use changed since the plan was made: make it again. Nothing was sent. */
  | 'scopeChanged'
  /** It writes where others look and was not tried. Nothing was sent. */
  | 'trial'
  /** It would get the whole org and that was not chosen. Nothing was sent. */
  | 'orgNotChosen'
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
  /** `id`: the task on Claude, only with `switchedOff` and `notSwitchedOff`. `noAccess`: Claude may not be able to read the org. */
  | { ok: false; reason: ScheduledCreateError; id?: string; alarm?: 'unasked'; noAccess?: true };
