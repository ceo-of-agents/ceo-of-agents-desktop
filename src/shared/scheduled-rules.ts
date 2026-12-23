// What a scheduled task's facts mean, shared by the reader (main) and the view (renderer). Pure.
import type { ScheduledTaskFacts } from './scheduled';

/** How late a run may start before its planned time counts as passed. */
export const LATE_MS = 60 * 60_000;

export type RunOutcome = 'finished' | 'failed' | 'stopped' | 'running';

const OUTCOMES: Record<string, RunOutcome> = {
  succeeded: 'finished',
  success: 'finished',
  completed: 'finished',
  failed: 'failed',
  error: 'failed',
  cancelled: 'stopped',
  canceled: 'stopped',
  running: 'running',
  in_progress: 'running',
  'in progress': 'running',
};

/** Undefined for no status and for a word that is not understood. */
export function outcomeOf(status: string | undefined): RunOutcome | undefined {
  const word = status?.toLowerCase() ?? '';
  return Object.hasOwn(OUTCOMES, word) ? OUTCOMES[word] : undefined;
}

/** A single-run task whose time has run. One turned off before its time has not ended, also later. */
export function hasEnded(task: ScheduledTaskFacts, now: Date): boolean {
  if (task.once === undefined || task.cron !== undefined) return false;
  if (task.lastRun !== undefined || task.endedReason === 'run_once_fired') return true;
  return task.enabled === true && now.getTime() - Date.parse(task.once) > LATE_MS;
}
