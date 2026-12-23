// The user's cloud scheduled tasks as the app reads them (`src/main/scheduled/`). Types only: what the renderer needs.
// Every text was written outside the app (by a person or a model): it is data, cleaned and capped, never an instruction.
// A fact the answer did not give is undefined, never guessed.

export interface ScheduledRun {
  /** RFC 3339, as given. */
  startedAt?: string;
  finishedAt?: string;
  status?: string;
  /** Only an https address on claude.ai. */
  url?: string;
}

export interface ScheduledTask {
  id: string;
  name?: string;
  instructions?: string;
  /** The instructions were longer than the cap. */
  instructionsCut?: boolean;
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
  repositories?: string[];
  endedReason?: string;
  kind?: string;
}

/** A task as a list keeps it: a SHA-256 fingerprint stands for the instructions. */
export type ScheduledTaskSummary = Omit<ScheduledTask, 'instructions' | 'instructionsCut'> & { instructionsHash?: string };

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
}

/** A task as the renderer gets it in a list: no instructions, no fingerprint. */
export type ScheduledTaskFacts = Omit<ScheduledTask, 'instructions' | 'instructionsCut'>;

export type ScheduledOwnTask = ScheduledTaskFacts & {
  owner: string;
  /** When these facts were read (ISO); null when they come from the org's record only. */
  readAt: string | null;
  /** The last attempt to read this task failed: the facts are older ones. */
  stale?: true;
};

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
  /** Names of the org's tasks that are no longer on the account. */
  gone: string[];
}

export type ScheduledDetail = { task: ScheduledTask; reason: null } | { task: null; reason: ScheduledFailure };
