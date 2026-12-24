// Trying a scheduled task before creating it: what is known of a plan's trial, as the card gets it. Pure.

/** What a trial gave, for the card. Every text was written by the run: data, shown as plain text. */
export interface TrialReport {
  read: string[];
  would: string[];
  unsure: string[];
  nothingRead?: true;
  refused: string[];
}

export type TrialFailure =
  /** The section, or creating, is switched off. */
  | 'off'
  /** The plan is not held any more. */
  | 'expired'
  /** The org is closed. */
  | 'closedOrg'
  /** Who is signed in is not known, or changed. */
  | 'account'
  /** Claude is not signed in. */
  | 'notSignedIn'
  /** The run's command did not succeed. */
  | 'commandFailed'
  /** The folder it would run in is not safe. */
  | 'unsafeFolder'
  /** It took too long. */
  | 'timeout'
  /** It gave more than can be taken. */
  | 'tooLarge'
  /** The user stopped it. */
  | 'stopped'
  /** The org's files could not be prepared. */
  | 'orgUnread'
  /** A chosen connector did not load, or is not the one chosen. */
  | 'connectorMissing'
  /** It has connectors or the org, and no reading call worked. */
  | 'noReading'
  /** Its account of what it did could not be read. */
  | 'unreadable'
  /** A tool that is not allowed gave an answer, or the guard did not work. */
  | 'unexpectedCall';

/** `impossible`: no chosen connector says of any tool that it only reads. */
export type TrialStatus = 'none' | 'running' | 'passed' | 'failed' | 'impossible';

export interface TrialState {
  /** Of the exact instructions, connectors, access and account: a plan with another one has no trial. */
  fingerprint: string;
  /** The task writes in a shared place and trials are compulsory: it cannot be created without one. */
  needed: boolean;
  status: TrialStatus;
  /** The one question for whoever creates: true only when none is needed, one of this very plan passed, or it was found impossible and the user chose to go on without. */
  canCreate: boolean;
  /** With `impossible`: the user chose to create without a trial. */
  skipped?: true;
  report?: TrialReport;
  /** With `failed`. */
  failure?: TrialFailure;
  /** With `unreadable`: what it said, as plain text. */
  said?: string;
  /** Connectors that say of no tool that it only reads. */
  silent?: string[];
}

/**
 * A task writes in a shared place unless only the user uses it, when it names a place it updates (blank text counts) or,
 * with none stated, has a connector. Only an empty `updates` says it updates nothing.
 */
export const writesShared = ({ onlyMe, updates, connectors }: { onlyMe?: boolean; updates?: string; connectors?: readonly unknown[] }): boolean =>
  !onlyMe && (updates === undefined ? !!connectors?.length : updates !== '');
