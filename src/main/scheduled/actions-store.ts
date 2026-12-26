// What the app itself did to each task, in app data: `<dataDir>/orgs/<orgId>/scheduled-actions.json` (schema
// `scheduled-actions/1`). No instructions and no email: a fingerprint stands for the account.
import path from 'node:path';
import type { RunAttemptState } from '../../shared/scheduled';
import { attemptPending, type RunAttempt } from './act';
import type { SavedTime } from './compare';
import { keyedFile } from './keyed';
import { blockedToolsOf, defined, isHash, isObj, isTime, str, strs } from './store';

export const ACTIONS_SCHEMA = 'scheduled-actions/1';

/** What Claude confirmed and the org does not say yet. Each part has the moment it was confirmed. */
export interface Unsaved {
  status?: 'on' | 'paused';
  statusAt?: string;
  timeAt?: string;
  time?: { cron?: string; once?: string };
  /** The record's words for the new time. */
  when?: string;
  /** The day the approval was withdrawn. */
  withdrawn?: string;
  /** The day of a new approval, and the withdrawal it takes the place of: it never replaces a later one. */
  approved?: string;
  over?: string;
}

/** What a task has to say when read after a change. A fact absent is one it did not say before. */
export interface EditFacts {
  nameHash: string;
  instructionsHash?: string;
  cron?: string;
  once?: string;
  connectors?: string[];
  connectorsHash?: string;
  repositories?: string[];
  blockedTools?: string[];
}

/** How a changed place is recorded: `said`, its text is in the instructions. */
export type PlaceKind = 'said' | 'none' | 'unsaid';

/** A change sent, or about to be, and not yet ended. Fingerprints and lists only: no instructions and no email. */
export interface EditAttempt {
  at: string;
  /** `tokenOf` the task before the change, and whether it was on. */
  token: string;
  on: boolean;
  /** Its `job_config` was sent. */
  heavy: boolean;
  /** It went through the summary: a new date of approval. */
  asked: boolean;
  /** Fingerprint of the approval it started from. */
  from: string;
  want: EditFacts;
  /** As asked: the role in charge and what it knows. */
  owner?: string;
  knows?: 'instructions' | 'org';
  zone?: 'utc' | 'local';
  /** The time was changed. */
  timed?: boolean;
  reads?: PlaceKind;
  updates?: PlaceKind;
  onlyMe?: boolean;
  /** Read back as asked, and only the org does not say so yet. */
  verified?: boolean;
}

export interface TaskAction {
  id: string;
  /** The record's file, without `.md`. */
  slug: string;
  owner: string;
  name?: string;
  /** Fingerprint of the account's email. */
  account: string;
  /** The app turned it off, or tried to. */
  off?: string;
  /** The time approved with Save, until a reading says what became of it. */
  time?: SavedTime;
  deletedAt?: string;
  /** An ended task taken off the list. */
  dismissedAt?: string;
  /** Deleted, then found on again: when it was found. */
  switchedOn?: string;
  /** "Run now" was sent and no reading has shown the run yet. */
  run?: RunAttempt;
  /** A later reading showed the run of such an attempt: a press that only checks sends nothing. Until the next normal press. */
  runFound?: true;
  /** The start of the newest run the app started. */
  ran?: string;
  /** When the app paused it, confirmed: failures of runs before that are settled, also once it is on again. */
  settled?: string;
  unsaved?: Unsaved;
  edit?: EditAttempt;
}

export const actionsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-actions.json');

const when = (v: unknown): string | undefined => (isTime(v) ? v : undefined);

const timeOf = (v: unknown): { cron?: string; once?: string } | undefined => {
  const time = isObj(v) ? defined({ cron: str(v.cron), once: str(v.once) }) : {};
  return Object.keys(time).length > 0 ? time : undefined;
};

/** With the zone its expression was written in. */
function pendingTime(v: unknown): SavedTime | undefined {
  const time = timeOf(v);
  const zone = isObj(v) && (v.zone === 'utc' || v.zone === 'local') ? v.zone : undefined;
  return time && zone ? { ...time, zone } : time;
}

function unsavedOf(v: unknown): Unsaved | undefined {
  if (!isObj(v)) return undefined;
  const statusAt = when(v.statusAt);
  const status: Unsaved['status'] = statusAt !== undefined && (v.status === 'on' || v.status === 'paused') ? v.status : undefined;
  const timeAt = when(v.timeAt);
  const time = timeAt === undefined ? undefined : timeOf(v.time);
  const withdrawn = dayOf(v.withdrawn);
  const approved = dayOf(v.approved);
  const approval = withdrawn ? { withdrawn } : approved && typeof v.over === 'string' ? { approved, over: v.over } : {};
  const out = defined({ ...(status ? { status, statusAt } : {}), ...(time ? { time, timeAt, when: str(v.when) } : {}), ...approval });
  return Object.keys(out).length > 0 ? out : undefined;
}

const dayOf = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : undefined);

/** `u` without one part (the approval always stays); undefined when nothing is left. */
export function without(u: Unsaved | undefined, part: 'status' | 'time'): Unsaved | undefined {
  if (!u) return undefined;
  const { status, statusAt, time, timeAt, when: words, ...approval } = u;
  const kept = part === 'status' ? (time ? { time, timeAt, when: words } : {}) : status ? { status, statusAt } : {};
  const out = defined({ ...kept, ...approval });
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The day the approval was withdrawn ('' when the record gives none), by the record or by what could not be saved in it yet;
 * undefined when it was not.
 */
export const withdrawnOf = (record: { withdrawn?: string } | undefined, action: TaskAction | undefined): string | undefined => record?.withdrawn ?? action?.unsaved?.withdrawn;

function factsOf(v: unknown): EditFacts | undefined {
  if (!isObj(v) || !isHash(v.nameHash)) return undefined;
  return defined({
    nameHash: v.nameHash,
    instructionsHash: isHash(v.instructionsHash) ? v.instructionsHash : undefined,
    cron: str(v.cron),
    once: str(v.once),
    connectors: strs(v.connectors),
    connectorsHash: isHash(v.connectorsHash) ? v.connectorsHash : undefined,
    repositories: strs(v.repositories),
    blockedTools: blockedToolsOf(v.blockedTools),
  });
}

const placeKind = (v: unknown): PlaceKind | undefined => (v === 'said' || v === 'none' || v === 'unsaid' ? v : undefined);

function editOf(v: unknown): EditAttempt | undefined {
  if (!isObj(v)) return undefined;
  const want = factsOf(v.want);
  const { at, token, on, heavy, asked, from } = v;
  if (!want || !isTime(at) || !isHash(token) || !isHash(from) || typeof on !== 'boolean' || typeof heavy !== 'boolean' || typeof asked !== 'boolean') return undefined;
  const flag = (x: unknown) => (x === true ? (true as const) : undefined);
  return defined({ at, token, on, heavy, asked, from, want, owner: str(v.owner), knows: v.knows === 'org' || v.knows === 'instructions' ? (v.knows as 'instructions' | 'org') : undefined, zone: v.zone === 'utc' || v.zone === 'local' ? (v.zone as 'utc' | 'local') : undefined, timed: flag(v.timed), reads: placeKind(v.reads), updates: placeKind(v.updates), onlyMe: flag(v.onlyMe), verified: flag(v.verified) });
}

function actionOf(v: unknown): TaskAction | null {
  if (!isObj(v)) return null;
  const [id, slug, owner] = [str(v.id), str(v.slug), str(v.owner)];
  if (!id || !slug || !owner || !isHash(v.account)) return null;
  const at = isObj(v.run) ? when(v.run.at) : undefined;
  return defined({
    run: at === undefined || !isObj(v.run) ? undefined : defined({ at, before: when(v.run.before) }),
    runFound: v.runFound === true ? (true as const) : undefined,
    ran: when(v.ran),
    id,
    slug,
    owner,
    name: str(v.name),
    account: v.account,
    off: when(v.off),
    time: pendingTime(v.time),
    settled: when(v.settled),
    unsaved: unsavedOf(v.unsaved),
    deletedAt: when(v.deletedAt),
    dismissedAt: when(v.dismissedAt),
    switchedOn: when(v.switchedOn),
    edit: editOf(v.edit),
  });
}

const file = keyedFile(ACTIONS_SCHEMA, actionOf);
export const readActions = file.read;

/** An entry that says nothing any more is removed. */
export function putAction(path: string, id: string, action: TaskAction | undefined): boolean {
  const says = action && (action.off || action.time || action.deletedAt || action.dismissedAt || action.switchedOn || action.run || action.runFound || action.ran || action.settled || action.unsaved || action.edit);
  return file.put(path, id, says ? defined(action) : undefined);
}

/** What the screens are told of the last "Run now". */
export const runAttemptOf = (a: TaskAction | undefined, now: Date): RunAttemptState | undefined => (a?.run && attemptPending(a.run, now) ? 'open' : a?.runFound ? 'found' : undefined);

/** A task that was taken off the list. */
export const isHidden = (a: TaskAction | undefined): boolean => a?.deletedAt !== undefined || a?.dismissedAt !== undefined;
