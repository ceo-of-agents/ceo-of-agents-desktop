// The user's cloud scheduled tasks as the app reads them (`src/main/scheduled/`). Types only: what the renderer needs.
// Every text was written outside the app (by a person or a model): it is data, cleaned and capped, never an instruction.
// A fact the answer did not give is undefined, never guessed.
import type { ScheduleForm } from './scheduled-form';
import type { ScheduledEditStart } from './scheduled-edit';
import type { HeldReport, ReportWord } from './scheduled-report';
import type { ScheduledLateCreation, ScheduledOwnerRules } from './scheduled-plan';

export interface ScheduledRun {
  /** RFC 3339, as given. */
  startedAt?: string;
  finishedAt?: string;
  status?: string;
  /** Only an https address on claude.ai. */
  url?: string;
  /** The run's session on Claude, once the list of the task's runs gave it. */
  session?: string;
  /**
   * What the run's final message gave, added when shown and never written with the run. `word` only for a finished run with
   * a report. `held` is the run's own text: data, shown as plain text.
   */
  report?: { word: ReportWord | null; held: HeldReport };
  /** Added when shown: the org's record holds the run. `at`: when the app recorded it, if it did. */
  recorded?: { at?: string };
}

/** A planned time for which the app found no run: see `main/scheduled/missing.ts`. It does not say there was none. */
export interface ScheduledMissing {
  /** The first such planned time (ISO). */
  first: string;
  /** How many planned times have none: 1, or 2 for more. */
  count: number;
  /** When the last known run started (ISO); absent when none is known. */
  after?: string;
}

export interface ScheduledTask {
  id: string;
  name?: string;
  instructions?: string;
  /** The instructions were longer than the cap. */
  instructionsCut?: boolean;
  /** SHA-256 of the whole instructions as they came, before cleaning and capping. Never sent to the renderer. */
  instructionsHash?: string;
  /** A repeating run: the expression as written. */
  cron?: string;
  /** A single run: RFC 3339. */
  once?: string;
  enabled?: boolean;
  /** Only for a task that is on. */
  nextRun?: string;
  /** Undefined for a task that never ran. */
  lastRun?: ScheduledRun;
  /** Undefined when the answer does not say; empty when it says there are none. */
  connectors?: string[];
  /** SHA-256 of the connectors' names with their addresses; undefined when an address is not given. Never sent to the renderer. */
  connectorsHash?: string;
  repositories?: string[];
  /** The tools removed from the task; undefined when the answer does not say. Never sent to the renderer. */
  blockedTools?: string[];
  endedReason?: string;
  kind?: string;
}

/** A task as a list keeps it: SHA-256 fingerprints stand for the instructions (`textHash`: of the text as shown, trimmed). */
export type ScheduledTaskSummary = Omit<ScheduledTask, 'instructions' | 'instructionsCut'> & { textHash?: string };

export type ScheduledFailure =
  /** The section is switched off: no process was started. */
  | 'off'
  | 'timeout'
  | 'commandFailed'
  | 'notSignedIn'
  | 'notFound'
  | 'unavailable'
  | 'badOutput'
  | 'tooLarge'
  /** The process tried a call the app did not ask for, and was stopped. */
  | 'unexpectedCall'
  /** There are pages the app did not read (page limit, repeated or unusable cursor). */
  | 'morePages'
  | 'unsafeFolder'
  | 'other';

/** A task an org's record names as its own. */
export interface OrgTaskRef {
  id: string;
  /** A department id, or the chief of staff's. */
  owner: string;
  name?: string;
  cron?: string;
  once?: string;
  /** When it runs, in the record's words. */
  when?: string;
  /** What the record says of a task that is not on; absent for one that is. */
  status?: 'paused' | 'ended';
}

/** A task as the renderer gets it in a list: no instructions, no fingerprint. */
export type ScheduledTaskFacts = Omit<ScheduledTask, 'instructions' | 'instructionsCut' | 'instructionsHash' | 'connectorsHash' | 'blockedTools'>;

export type ScheduledOwnTask = ScheduledTaskFacts & {
  owner: string;
  /** When these facts were read (ISO); null when they come from the org's record only. */
  readAt: string | null;
  /** The last attempt to read this task failed: the facts are older ones. */
  stale?: true;
  /** The record's words for when it runs; only when `cron` and `once` are not known. */
  when?: string;
  /** The record says it is not on; only for a task known from the record alone (a reading says it otherwise). */
  recordStatus?: 'paused' | 'ended';
  /** It was on, is now off, and neither the app nor the record turned it off. */
  pausedOnClaude?: true;
  /** Deleted in the app, and found on again. */
  switchedOn?: true;
  /** Its approval is withdrawn: the day (YYYY-MM-DD), or '' when the record gives none. */
  withdrawn?: string;
  /** The time form; only for a task that was read and has a time, with the section on. */
  time?: ScheduledTimeInfo;
  /** "Run now" can be offered: a repeating task, on and as approved, in an open org. */
  canRun?: true;
  /** A run was not found: what the row and the detail say, the same as the card. */
  missing?: ScheduledMissing;
  /** A change confirmed on Claude is not saved in the org yet. */
  notSaved?: true;
  runAttempt?: RunAttemptState;
};

/**
 * The last "Run now". `open`: not confirmed and still inside its 10 minutes; `found`: a later reading found the run. Absent
 * otherwise; a next normal press forgets it.
 */
export type RunAttemptState = 'open' | 'found';

export interface ScheduledTimeInfo {
  /** The form filled in with the task's time; null when it is not one of the form's shapes or cannot be told. */
  form: ScheduleForm | null;
  /** Why the time cannot be changed here; null when it can be tried. */
  blocked: 'closedOrg' | 'ended' | 'builtIn' | 'otherAccount' | 'zoneUnknown' | null;
}

/** Why an action of the app on a task did not happen, or cannot be said to have. */
export type ScheduledActionError =
  /** The section is off. */
  | 'off'
  | 'closedOrg'
  /** Its approval is withdrawn: only a new one starts it. */
  | 'withdrawn'
  /** A new approval: the task is not what the summary showed. */
  | 'changedSince'
  /** Not a task of the org. */
  | 'notFound'
  /** Made by Claude itself. */
  | 'builtIn'
  /** Approved on another account. */
  | 'otherAccount'
  /** Who is signed in is not known, or changed meanwhile. */
  | 'account'
  | 'readFailed'
  /** The task is not the one approved, or the time is no longer the one seen. */
  | 'changed'
  /** It cannot be compared with what was approved. */
  | 'notComparable'
  /** It reads the org, and the choice to share the org no longer holds. */
  | 'orgNotChosen'
  | 'past'
  | 'ended'
  | 'notEnded'
  | 'badTime'
  /** More runs than now: that needs a new approval. */
  | 'moreRuns'
  | 'zoneUnknown'
  /** Read back: nothing changed. */
  | 'notChanged'
  /** Delete: read back, still on. */
  | 'stillOn'
  /** Could not be read back: check on Claude. */
  | 'unconfirmed'
  | 'writeFailed'
  /** "Run now": only a repeating task that is on is started by hand. */
  | 'oneTime'
  | 'paused'
  /** Deleted in the app and on again. */
  | 'switchedOn'
  /** A run is in progress and the request did not say it was seen. */
  | 'running'
  /** The call certainly never went out. */
  | 'notStarted'
  /** Delete of a task of no org: it is one of an org of this app now. */
  | 'inOrg'
  /** The same: the record of an org was not read whole, so it may be one of them. */
  | 'orgsUnread'
  | ScheduledAlarm;

/**
 * What Claude did beside what was asked. `unasked`: it tried a call the app did not ask for. `altered`: the reading after a
 * change differs in more than the asked field.
 */
export type ScheduledAlarm = 'unasked' | 'altered';

/**
 * `running`: the last reading found a run in progress. `recordSaved`: false when the org's record could not be brought up to
 * date. `inProgress`, with reason `running`: that run's start, when known, and when it was read.
 */
export type ScheduledActionResult =
  /** `reason`: said also when the asked action worked. */
  | { ok: true; running: boolean; recordSaved: boolean; reason?: ScheduledAlarm }
  | { ok: false; reason: ScheduledActionError; running: boolean; inProgress?: { startedAt?: string; readAt: string } };

export interface ScheduledTimeInput {
  id: string;
  schedule: ScheduleForm;
  /** The time the user was looking at. */
  seen: { cron?: string; once?: string };
}

export interface ScheduledViewData {
  /** The signed-in account's email, read at this call; null when not known. */
  account: string | null;
  /** The tasks the org's record names, without the ones in `gone`. */
  own: ScheduledOwnTask[];
  /** The account's other tasks; null when they are not known (never an empty list). */
  others: ScheduledTaskFacts[] | null;
  /** When the tasks were read (ISO); null when there is no reading. */
  readAt: string | null;
  /** Why the last attempt did not give a whole list; null when it did. */
  reason: ScheduledFailure | null;
  /** Entries of the list that could not be read as a task. */
  unreadable: number;
  /** Names of the org's tasks that are no longer on the account; null for one with no name. */
  gone: (string | null)[];
  /** Listed tasks of other orgs of the app, which `others` leaves out. */
  otherOrgs: { org: string; count: number }[];
  /** Some of the org's tasks were approved on another account: they are not read. */
  otherAccount: boolean;
  /** A task can be added: the record is whole, the org is open and the section is on. */
  canAdd: boolean;
  /** The org's record could not be read whole. */
  recordUnread: boolean;
  /** Resume and a new time are possible: the org is open and the section is on. Pause and delete do not need it. */
  canChange: boolean;
  /** Attempts to create a task that ended after the press and have to be told (empty while creating is off). */
  late: ScheduledLateCreation[];
  /** Results the app could not record in the org (`count` above 0 only after a failed attempt), and whether it is at it. */
  unrecorded: { count: number; busy: boolean };
}

export type ScheduledDetail = { task: ScheduledTask; reason: null } | { task: null; reason: ScheduledFailure };

/** What differs from what the user approved. A field is there only when both sides are known and differ. */
export interface ScheduledChange {
  /** What `keepScheduledChange` takes; null when there is nothing whole to approve. */
  token: string | null;
  instructions?: { now: string | null; approved: string | null };
  when?: { now: { cron?: string; once?: string; nextRun?: string }; approved: { cron?: string; once?: string } };
  /** `address`: the same names, another address behind one of them. */
  connectors?: { now: string[]; approved: string[]; address?: true };
  repositories?: { now: string[]; approved: string[] };
  /** The tools removed from it are not the approved ones, or the reading does not say. */
  tools?: true;
}

/** The summary of a new approval of a withdrawn task: the task as it is now and as recorded. */
export interface ScheduledReapprovalCard {
  /** What `reapproveScheduledTask` takes. */
  token: string;
  /** What the press does besides approving: resumes it, runs it, or nothing (on already, and not one to run by hand). */
  mode: 'resume' | 'run' | 'approve';
  owner: string;
  /** The text asked for, without the app's rules, and the whole instructions. */
  what: string;
  instructions: string;
  /** What the record states; a value it does not know is left out. */
  reads?: string;
  updates?: string;
  never?: string;
  ifUnsure?: string;
  knows: 'instructions' | 'org';
  onlyMe?: true;
  ownerRules?: ScheduledOwnerRules;
  task: ScheduledTaskFacts & { blockedTools?: string[] };
  account: string;
}

export type ScheduledReapproval = { ok: true; card: ScheduledReapprovalCard } | { ok: false; reason: ScheduledActionError };

/** One of the org's tasks, with what was approved. */
export interface ScheduledTaskView {
  /** It has a record and can have its approval withdrawn. */
  canWithdraw?: true;
  task: ScheduledOwnTask;
  runs: ScheduledRun[];
  approvedOn?: string;
  approvedAccount: 'same' | 'other' | 'unknown';
  /** What the record states; a value it does not know is left out. */
  /** `connectors`: the names the record gives, not those of the latest reading. */
  stated: { reads?: string; updates?: string; never?: string; ifUnsure?: string; connectors?: string[] };
  /** The record's text, only when it is the approved one (or the app never approved this task). */
  instructions?: string;
  /** Its one repository is the org's (creating on only). `orgChosen`, with a change: whether giving it was chosen. */
  orgRepo?: true;
  orgChosen?: boolean;
  /** With `orgRepo`: the org has changes GitHub may not have; null when that cannot be told. */
  unsynced?: boolean | null;
  /** The text asked for, without the app's rules: what "Schedule again" starts from. */
  what?: string;
  /** What changing the task starts from, or why it cannot be changed; absent where its time cannot be changed either. */
  edit?: ScheduledEditStart;
  /** For a department's task whose text is known: see `ScheduledOwnerRules`. */
  ownerRules?: ScheduledOwnerRules;
  /** Null: cannot be compared. */
  matches: boolean | null;
  change?: ScheduledChange;
  /** What "Waiting on you" warns of for this task, also when dismissed there. */
  problem?: ScheduledProblem;
  /** See `ScheduledViewData.canChange`. */
  canChange: boolean;
}

export type ScheduledTaskViewResult = { ok: true; detail: ScheduledTaskView } | { ok: false; reason: ScheduledFailure };

export const SCHEDULED_PROBLEM_KINDS = ['switchedOn', 'changed', 'paused', 'failed', 'missing'] as const;
export type ScheduledProblemKind = (typeof SCHEDULED_PROBLEM_KINDS)[number];

/** A problem of one of the org's tasks, shown in "Waiting on you". The app makes it from the last reading: the hq does not hold it. */
export interface ScheduledProblem {
  taskId: string;
  kind: ScheduledProblemKind;
  /** Which switching on, change, pause or failure it is: a dismissal hides this one only. */
  key: string;
  /** A department id, or the chief of staff's. */
  owner: string;
  name?: string;
  /** Of `missing`: what the card says. */
  missing?: ScheduledMissing;
  /** The failed run on claude.ai. */
  runUrl?: string;
  /** What the card offers to do; only what can work now. `pause`: a third failure in a row or later; `run`: before that. */
  action?: 'resume' | 'pause' | 'delete' | 'run';
  /** With `delete`: the last reading found a run in progress. */
  running?: true;
  /** What was done on Claude from this card is not saved yet: it offers only to save. */
  notSaved?: true;
  /** Of a failed run: see `ScheduledOwnTask.runAttempt`. */
  runAttempt?: RunAttemptState;
}

/** What names one problem: a dismissal carries it back. */
export type ScheduledProblemRef = Pick<ScheduledProblem, 'taskId' | 'kind' | 'key'>;

export type AddError =
  | 'changed'
  | 'closedOrg'
  | 'recordUnread'
  | 'exists'
  | 'otherOrg'
  | 'orgRepo'
  /** It reads the org, and giving it the org was not chosen. */
  | 'orgNotChosen'
  | 'builtIn'
  | 'cut'
  | 'noInstructions'
  | 'readFailed'
  | 'badOwner'
  | 'writeFailed';

/** A task read before adding it: what the user sees and approves. */
export interface ScheduledAddCard {
  token: string;
  task: ScheduledTaskFacts;
  instructions: string;
  account: string | null;
  /** It works on the org's own repository. */
  orgRepo: boolean;
  /** Only when it can be added with it (its one repository, creating on): whether that was chosen. */
  orgChosen?: boolean;
}

export type ScheduledAddSource = { id: string } | { link: string };

export type ScheduledAddRead =
  | { kind: 'card'; card: ScheduledAddCard }
  | { kind: 'own'; id: string }
  | { kind: 'notLink' }
  | { kind: 'notFound'; account: string | null }
  | { kind: 'otherOrg'; org: string }
  | { kind: 'failed'; reason: ScheduledFailure }
  | { kind: 'refused'; error: AddError };

export type ScheduledWriteResult = { ok: true } | { ok: false; error: AddError };
