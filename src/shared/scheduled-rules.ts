// What a scheduled task's facts mean, shared by the reader (main) and the view (renderer). Pure.
import type { ScheduledTaskFacts } from './scheduled';

/** The id of a run's session, as it can be sent back. */
export const isSessionId = (v: unknown): v is string => typeof v === 'string' && /^(cse|session)_[A-Za-z0-9_-]{1,100}$/.test(v);

/** `kind` values taken to mark a task made by Claude itself. Not proved: the service's own word is not established. */
const BUILT_IN_KINDS = ['built_in', 'builtin', 'built-in', 'system'];
export const byClaude = (task: ScheduledTaskFacts): boolean => BUILT_IN_KINDS.includes(task.kind?.toLowerCase() ?? '');

/**
 * The task id in a pasted link; null when it is not a link to a task on claude.ai. The address of a task's page is not
 * established, so any path is accepted that names exactly one id.
 */
export function taskIdOfLink(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'claude.ai' || url.port || url.username || url.password) return null;
  const ids = url.pathname.split('/').filter((s) => /^trig_[A-Za-z0-9_-]{1,90}$/.test(s));
  return ids.length === 1 ? ids[0] : null;
}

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

/** A single-run task that has run, or whose time has passed: that it is off says nothing, and it cannot be resumed. */
export const timeIsUp = (task: ScheduledTaskFacts, now: Date): boolean =>
  task.once !== undefined && task.cron === undefined && (hasEnded(task, now) || Date.parse(task.once) <= now.getTime());

/** A single-run task whose time has run. One turned off before its time has not ended, also later. */
export function hasEnded(task: ScheduledTaskFacts, now: Date): boolean {
  if (task.once === undefined || task.cron !== undefined) return false;
  if (task.lastRun !== undefined || task.endedReason === 'run_once_fired') return true;
  return task.enabled === true && now.getTime() - Date.parse(task.once) > LATE_MS;
}
