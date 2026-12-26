// "A run was not found": the one rule, for the card, the row and the detail. Pure. It says only that the app found no run for
// a planned time, never that there was none.
import type { ScheduledMissing } from '../../shared/scheduled';
import type { Zone } from '../../shared/scheduled-form';
import { LATE_MS } from '../../shared/scheduled-rules';
import { parseCron, planned, time } from '../../shared/scheduled-when';
import { RUN_CLOCK_MS } from './act';
import { sameTime } from './compare';
import type { StoredTask } from './store';

/** `due`: the planned time by which the task misses enough for a card; the list of runs must be read after it. */
export type SeemsMissing = ScheduledMissing & { due: number };

/**
 * From the facts kept alone, before the list of runs is asked. Only planned times passed by more than `LATE_MS` before the
 * last good reading, and later than the moment the app knows the task was on with that time (`onSince`). Without a `zone`,
 * an expression must have passed in UTC and in local time.
 */
export function seemsMissing(row: StoredTask, zone: Zone | null): SeemsMissing | null {
  const { onSince } = row;
  if (row.gone || row.enabled !== true || !onSince || onSince.cron !== row.cron || !sameTime(onSince.once, row.once)) return null;
  const known = [...(row.lastRun ? [row.lastRun] : []), ...(row.runs ?? [])];
  const starts = known.map((r) => time(r.startedAt ?? r.finishedAt));
  // A run with no time cannot be placed.
  if (starts.some(Number.isNaN)) return null;
  const last = known.length > 0 ? Math.max(...starts) : undefined;
  // A run this close before a planned time, or after it, is its run.
  const from = Math.max(time(onSince.at), last === undefined ? -Infinity : last + RUN_CLOCK_MS);
  const until = time(row.readAt) - LATE_MS - 1;
  let series: Date[][];
  let need = 1;
  if (row.cron !== undefined) {
    const cron = parseCron(row.cron);
    if (!cron) return null;
    // Several times a day: two planned times in a row.
    if (cron.hours.length * cron.minutes.length > 1) need = 2;
    series = (zone ? [zone] : (['utc', 'local'] as const)).map((z) => planned(cron, z, from, until, 2));
  } else {
    // A single run: one that ran, or that Claude ended, is over.
    if (known.length > 0 || row.endedReason !== undefined) return null;
    const at = time(row.once);
    series = [at > from && at <= until ? [new Date(at)] : []];
  }
  if (series.some((s) => s.length < need)) return null;
  const fewest = series.reduce((a, b) => (b.length < a.length ? b : a));
  return {
    first: fewest[0].toISOString(),
    count: fewest.length,
    ...(last === undefined ? {} : { after: new Date(last).toISOString() }),
    due: Math.max(...series.map((s) => s[need - 1].getTime())),
  };
}

/** The same, once the list of runs was read late enough to have answered; null otherwise. */
export function missingOf(row: StoredTask, zone: Zone | null): ScheduledMissing | null {
  const seen = seemsMissing(row, zone);
  if (!seen || !(time(row.runsReadAt) > seen.due + LATE_MS)) return null;
  const { due: _due, ...missing } = seen;
  return missing;
}
