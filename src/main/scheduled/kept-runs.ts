// The runs kept of a task: which facts are of the same run, and what a run gets when it is shown. Pure.
import type { ScheduledRun } from '../../shared/scheduled';
import { wordOfRun } from '../../shared/scheduled-report';
import { outcomeOf } from '../../shared/scheduled-rules';
import type { ReportRun } from './reports-store';
import type { FoundRun } from './run-log';
import { defined, MAX_RUNS } from './store';

/** A run's start is told apart from the list and from the task: this far apart it can still be one run. */
export const NEAR_RUN_MS = 2 * 60_000;

const at = (run: { startedAt?: string }): number => Date.parse(run.startedAt ?? '');
const newestFirst = (runs: ScheduledRun[]): ScheduledRun[] => runs.sort((a, b) => at(b) - at(a)).slice(0, MAX_RUNS);

/** The run of `runs` that `run` is: the same session, else the same link, else the only one that started about then. */
export function sameRun(runs: readonly ScheduledRun[], run: ScheduledRun): ScheduledRun | undefined {
  const another = (r: ScheduledRun): boolean => r.session !== undefined && run.session !== undefined && r.session !== run.session;
  const known = runs.filter((r) => !another(r));
  const only = (match: (r: ScheduledRun) => boolean): ScheduledRun | undefined => {
    const found = known.filter(match);
    return found.length === 1 ? found[0] : undefined;
  };
  return (
    only((r) => run.session !== undefined && r.session === run.session) ??
    only((r) => run.url !== undefined && r.url === run.url) ??
    only((r) => r.startedAt === run.startedAt) ??
    only((r) => Math.abs(at(r) - at(run)) <= NEAR_RUN_MS)
  );
}

/** `run`, as a reading of the task gave it, among `runs`: the newer facts of the same run win. A run with no start is not kept. */
export function withRun(runs: ScheduledRun[], run: ScheduledRun | undefined): ScheduledRun[] {
  if (run?.startedAt === undefined) return runs;
  const same = sameRun(runs, run);
  const next: ScheduledRun = { ...same, ...defined(run) };
  // A state taken from the run's log stays while the task's reading has no word that is understood.
  if (same?.session !== undefined && outcomeOf(run.status) === undefined && same.status !== undefined) next.status = same.status;
  return newestFirst([next, ...runs.filter((r) => r !== same)]);
}

/** The runs the list of runs gave, joined to the kept ones: what is already kept wins, but a state that says nothing. */
export function withFound(runs: readonly ScheduledRun[], found: readonly FoundRun[]): ScheduledRun[] {
  const out = [...runs];
  const taken = new Set<ScheduledRun>();
  for (const run of found) {
    const same = sameRun(out.filter((r) => !taken.has(r)), run);
    if (!same && run.startedAt === undefined) continue;
    const next: ScheduledRun = { ...run, ...same, session: run.session };
    if (outcomeOf(next.status) === undefined && outcomeOf(run.status) !== undefined) next.status = run.status;
    taken.add(next);
    if (same) out[out.indexOf(same)] = next;
    else out.push(next);
  }
  return newestFirst(out);
}

/** `run` with what its final message gave: a kept report or text, or that it could not be read. */
export function reported(run: ScheduledRun, held: readonly ReportRun[], unread: ReadonlySet<string>): ScheduledRun {
  if (run.session === undefined) return run;
  const own = held.find((h) => h.session === run.session);
  if (!own) return unread.has(run.session) ? { ...run, report: { word: null, held: { kind: 'unread' } } } : run;
  // The reports before this one say what is usual.
  const earlier = held.flatMap((h) => (h.held.kind === 'report' && at(h) < at(run) ? [h.held.report] : []));
  return { ...run, report: { word: wordOfRun(outcomeOf(run.status), own.held, earlier), held: own.held } };
}
