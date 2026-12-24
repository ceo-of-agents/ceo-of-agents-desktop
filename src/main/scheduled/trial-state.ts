// What is known of each plan's trial, by the fingerprint of what was tried. Held in memory only: a restart asks for a new one.
import type { TrialFailure, TrialReport, TrialState } from '../../shared/scheduled-trial';
import { SCHEDULED_TRIAL } from '../config';
import type { PlanScope } from './plan';
import { fingerprint } from './store';

/** Trials held for one org. */
const MAX_TRIALS = 20;

export interface TrialSubject {
  instructions: string;
  scope: PlanScope;
  /** Fingerprint of the account. */
  account: string;
}

/** The same for the same subject, whatever the order of its connectors. */
export function trialFingerprint({ instructions, scope, account }: TrialSubject): string {
  const connectors = scope.connectors.map((c) => JSON.stringify([c.name, c.url])).sort();
  return fingerprint(JSON.stringify([instructions, connectors, scope.repository, account]));
}

export type TrialOutcome = { status: 'passed'; report: TrialReport } | { status: 'failed'; failure: TrialFailure; said?: string } | { status: 'impossible'; silent: string[] };

type Held = { status: 'running' } | (TrialOutcome & { skipped?: true });

export class Trials {
  /** By org, then by fingerprint, the oldest begun first. */
  private readonly orgs = new Map<string, Map<string, Held>>();

  constructor(private readonly policy: typeof SCHEDULED_TRIAL = SCHEDULED_TRIAL) {}

  state(orgId: string, subject: TrialSubject, shared: boolean): TrialState {
    const key = trialFingerprint(subject);
    const held: Held | { status: 'none' } = this.orgs.get(orgId)?.get(key) ?? { status: 'none' };
    const needed = this.policy === 'required' && shared;
    const canCreate = !needed || held.status === 'passed' || (held.status === 'impossible' && held.skipped === true);
    return { ...held, fingerprint: key, needed, canCreate };
  }

  /** Null while one of the same fingerprint runs. Otherwise the way to end this attempt: it works once, and not after `forget`. */
  begin(orgId: string, subject: TrialSubject): ((outcome: TrialOutcome) => void) | null {
    const key = trialFingerprint(subject);
    const trials = this.orgs.get(orgId) ?? new Map<string, Held>();
    if (trials.get(key)?.status === 'running') return null;
    const running: Held = { status: 'running' };
    // What was known of it goes: an earlier pass does not come back.
    trials.delete(key);
    trials.set(key, running);
    this.orgs.set(orgId, trials);
    for (const [other, held] of trials) {
      if (trials.size <= MAX_TRIALS) break;
      if (held.status !== 'running') trials.delete(other);
    }
    return (outcome) => {
      const now = this.orgs.get(orgId);
      if (now?.get(key) === running) now.set(key, { ...outcome });
    };
  }

  /** The choice to create without a trial, only when one was found impossible. */
  skip(orgId: string, subject: TrialSubject): boolean {
    const held = this.orgs.get(orgId)?.get(trialFingerprint(subject));
    if (held?.status !== 'impossible') return false;
    held.skipped = true;
    return true;
  }

  forget(orgId: string): void {
    this.orgs.delete(orgId);
  }
}
