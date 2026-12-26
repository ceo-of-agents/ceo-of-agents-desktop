// What the trial of a task's plan changes on screen: the plan card's buttons, the facts of a trial that passed and the words
// of one that did not. Pure. Every text of a report was written by the run: it is passed on as it is, to be shown as plain text.
import type { Fact, SchedulePlanCardProps } from '@ceo-of-agents/design-system';
import type { ScheduledPlanCard } from '../shared/scheduled-plan';
import type { TrialFailure, TrialReport, TrialState } from '../shared/scheduled-trial';
import { t } from '../shared/strings';

export interface TrialActions {
  create(): void;
  tryIt(): void;
}

/**
 * The trial of a card's plan: what main said last, and before it has, what the card says. A task that writes in no shared
 * place is never held back by one.
 */
export function trialStateOf({ scope }: Pick<ScheduledPlanCard, 'scope'>, told: TrialState | undefined): TrialState {
  const passed = scope.trial === 'passed';
  const state = told ?? { fingerprint: '', needed: scope.shared, status: passed ? ('passed' as const) : ('none' as const), canCreate: !scope.shared || passed };
  return scope.shared ? state : { ...state, needed: false, canCreate: true };
}

/** The parts of the plan card that depend on the trial. `state.canCreate` alone says whether the task can be created. */
export function planTrialProps(state: TrialState, on: TrialActions, create: { label: string; busy?: boolean; busyLabel?: string }, cannot?: string): Pick<SchedulePlanCardProps, 'primary' | 'secondary' | 'blocked'> {
  const make = (onClick: () => void) => ({ label: create.label, onClick, busy: create.busy, busyLabel: create.busyLabel });
  // Nothing to try it with: a shared task that cannot be tried cannot be created.
  if (state.status === 'impossible') return state.canCreate ? { primary: make(() => on.create()) } : { blocked: { label: create.label, reason: cannot ?? t('scheduled.trial.cannotCreate', { button: t('scheduled.create.change') }) } };
  const tryLabel = t('scheduled.try');
  const tryIt = { label: tryLabel, onClick: () => on.tryIt() };
  const running = state.status === 'running';
  if (!state.canCreate) {
    return {
      primary: { ...tryIt, busy: running, busyLabel: t('scheduled.trying') },
      blocked: { label: create.label, reason: running ? t('scheduled.trial.wait') : t('scheduled.trial.required', { button: tryLabel }) },
    };
  }
  return {
    primary: make(() => on.create()),
    // Not `busy`: the card holds every other button while one is busy, and creating stays possible here.
    secondary: running ? { label: tryLabel, blockedReason: t('scheduled.trial.running') } : tryIt,
  };
}

/** Trying the same plan again cannot help. */
const NO_RETRY: readonly TrialFailure[] = ['off', 'expired', 'closedOrg'];
export const canTryAgain = (failure: TrialFailure): boolean => !NO_RETRY.includes(failure);

/** These two are put right by changing the task, not by trying it again. */
const BY_CHANGING: readonly TrialFailure[] = ['expired', 'tooLarge'];
export const failureText = (failure: TrialFailure): string => t(`scheduled.trial.failed.${failure}`, { button: t(BY_CHANGING.includes(failure) ? 'scheduled.create.change' : 'scheduled.tryAgain') });

/** The rows of a trial that passed. */
export function trialFacts(report: TrialReport): Fact[] {
  const or = (list: string[]) => (list.length > 0 ? list : t('scheduled.nothing'));
  return [
    { id: 'read', label: t('scheduled.trial.read'), value: report.nothingRead ? t('scheduled.trial.nothingRead') : or(report.read) },
    { id: 'would', label: t('scheduled.trial.would'), value: or(report.would) },
    { id: 'unsure', label: t('scheduled.trial.unsure'), value: or(report.unsure) },
    ...(report.refused.length > 0 ? [{ id: 'refused', label: t('scheduled.trial.refused'), value: report.refused }] : []),
  ];
}

/** What is said when the trial's state changes: one line of the app's own, never a text of the run. */
export function trialAnnouncement({ status, failure }: TrialState): string {
  switch (status) {
    case 'none':
      return '';
    case 'running':
      return t('scheduled.trial.running');
    case 'passed':
      return t('scheduled.trial.title');
    case 'failed':
      return failure ? failureText(failure) : '';
    case 'impossible':
      return t('scheduled.trial.unavailable');
  }
}
