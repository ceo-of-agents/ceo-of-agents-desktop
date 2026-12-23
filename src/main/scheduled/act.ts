// What the app may ask Claude to change: `update` of one task with one of four bodies, built here and nowhere else, and `run`
// of a task, with no body. The app decides the call, not the model: `run.ts` allows exactly this input, once.
import type { ScheduledActionError, ScheduledRun, ScheduledTask } from '../../shared/scheduled';
import { byClaude, hasEnded, outcomeOf } from '../../shared/scheduled-rules';
import { parseCron } from '../../shared/scheduled-when';

/** How long an attempt to run that no reading explains keeps another one from being sent. */
export const RUN_PENDING_MS = 10 * 60_000;
/** How far behind the app's clock the start of the run it asked for may be. */
export const RUN_CLOCK_MS = 2 * 60_000;
/** Readings after a `run`, and the wait between two. */
export const RUN_READS = 3;
export const RUN_READ_WAIT_MS = 3_000;

/** A `run` the app sent, or was about to: when, and the start of the newest run known then. */
export interface RunAttempt {
  at: string;
  before?: string;
}

export const attemptPending = (attempt: RunAttempt, now: Date): boolean => now.getTime() - Date.parse(attempt.at) < RUN_PENDING_MS;

/** The start of `newest` when it is the run of `attempt`. */
export function startedBy(newest: ScheduledRun | undefined, { at, before }: RunAttempt): string | undefined {
  const start = newest?.startedAt;
  // A word the app does not know may say it did not start.
  if (start === undefined || (newest?.status !== undefined && outcomeOf(newest.status) === undefined)) return undefined;
  const t = Date.parse(start);
  return (before === undefined || t > Date.parse(before)) && t >= Date.parse(at) - RUN_CLOCK_MS ? start : undefined;
}

/**
 * Why the app does not start this task by hand, or null. Only a repeating task that is on and is the one approved: any run
 * ends a one-time task, while its planned run may still come. `matches` is what `compare` says.
 */
export function runRefusal(task: ScheduledTask, { switchedOn, matches }: { switchedOn: boolean; matches: boolean | null }, now: Date): ScheduledActionError | null {
  if (byClaude(task)) return 'builtIn';
  if (switchedOn) return 'switchedOn';
  if (hasEnded(task, now)) return 'ended';
  if (task.cron === undefined || task.once !== undefined) return 'oneTime';
  if (task.enabled !== true) return 'paused';
  return matches === true ? null : matches === false ? 'changed' : 'notComparable';
}

export type UpdateBody = { enabled: boolean } | { cron_expression: string } | { run_once_at: string };

/** A single run as the app writes it: UTC, whole seconds. */
export const runAtText = (at: Date): string => at.toISOString().replace(/\.\d{3}Z$/, 'Z');

const CRON = /^[0-9,*/-]+( [0-9,*/-]+){4}$/;

/** Exactly one field, with a value the app could have built: nothing else ever goes into a prompt. */
export function isUpdateBody(body: unknown): body is UpdateBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 1) return false;
  const b = body as Record<string, unknown>;
  if (typeof b.enabled === 'boolean') return true;
  if (typeof b.cron_expression === 'string') return CRON.test(b.cron_expression) && parseCron(b.cron_expression) !== null;
  const once = b.run_once_at;
  return typeof once === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(once) && !Number.isNaN(Date.parse(once)) && runAtText(new Date(once)) === once;
}
