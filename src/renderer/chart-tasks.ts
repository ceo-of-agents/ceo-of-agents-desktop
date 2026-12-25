// What the org chart shows under each node: the tasks that are on, by who is in charge. Pure.
// The rules of a task (on or not, its words, its next run) are the section's own (`scheduled-logic.ts`); here is only which
// reading is current enough to say a next run, which tasks need attention and come first, and what each item reads.
import { ORG_MAX_TASKS, type OrgNodeTask } from '@ceo-of-agents/design-system';
import type { ScheduledProblem, ScheduledViewData } from '../shared/scheduled';
import { byClaude } from '../shared/scheduled-rules';
import { whenText } from '../shared/scheduled-when';
import { t } from '../shared/strings';
import { problemNote, problemTitle } from './scheduled-actions';
import { groupsOf, nameOf, type OwnRow } from './scheduled-logic';

export interface ChartTask {
  id: string;
  name: string;
  /** The next run, when the last reading is current; else how often. Absent when neither is known. */
  when?: string;
  problem?: OrgNodeTask['problem'];
  ariaLabel: string;
  /** The lines of the tooltip. */
  tooltip: string[];
  /** When its facts were read; null when they come from the org's record only. */
  readAt: string | null;
}

export interface ChartTasks {
  /** Every task that is on, in order, by role id (`cos` and department ids). A role with none has no entry. */
  of: Map<string, ChartTask[]>;
}

const capitalised = (s: string, locale: string): string => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);

/** The word a task needs attention with, and the whole sentence of it. */
function attention(row: OwnRow, problems: readonly ScheduledProblem[]): { problem: NonNullable<ChartTask['problem']>; sentence: string } | undefined {
  const mine = problems.filter((p) => p.taskId === row.id);
  const found = mine.find((p) => p.kind === 'failed') ?? mine.find((p) => p.kind === 'changed' || p.kind === 'switchedOn');
  if (found) {
    const note = problemNote(found);
    const sentence = problemTitle(found.kind, row);
    return {
      problem: found.kind === 'failed' ? { tone: 'failed', label: t('scheduled.result.failed') } : { tone: 'action', label: t('scheduled.result.check') },
      sentence: note ? `${sentence}. ${note}` : sentence,
    };
  }
  if (row.task.lastRun?.report?.word !== 'check') return undefined;
  const label = t('scheduled.result.check');
  return { problem: { tone: 'action', label }, sentence: label };
}

export function chartTasks(data: ScheduledViewData | null, problems: readonly ScheduledProblem[], roles: readonly string[], now: Date, locale: string): ChartTasks {
  const of = new Map<string, ChartTask[]>();
  if (!data) return { of };
  // A list with pages left unread is still a reading of the tasks it gave.
  const current = data.reason === null || data.reason === 'morePages';
  const own = data.own.filter((x) => !byClaude(x) && x.recordStatus === undefined);
  const items = groupsOf(own, current, now, locale).on.map((row) => {
    // A task of another account is not read: nothing is said of how it went.
    const found = data.otherAccount && row.task.readAt === null ? undefined : attention(row, problems);
    const name = nameOf(row);
    // `row.next` follows the section's rule (on, repeating, a next run still to come); here the words stand without "Next:".
    const when = row.next === undefined ? row.frequency : capitalised(whenText(new Date(row.task.nextRun!), now, locale), locale);
    const item: ChartTask = {
      id: row.id,
      name,
      ariaLabel: [name, row.frequency, row.next, found?.problem.label].filter(Boolean).join(', '),
      tooltip: [name, row.frequency, row.next, found?.sentence].filter((x): x is string => !!x),
      readAt: row.task.readAt,
      ...(when === undefined ? {} : { when }),
      ...(found ? { problem: found.problem } : {}),
    };
    return { owner: row.owner, item };
  });
  for (const role of roles) {
    // Failed first, then "Check this", then the rest; the order of the section (next run, then name) holds within each.
    const list = items.filter((x) => x.owner === role).map((x) => x.item);
    const rank = (x: ChartTask): number => (x.problem ? (x.problem.tone === 'failed' ? 0 : 1) : 2);
    // The sort is stable, so the section's order stays within a rank.
    if (list.length > 0) of.set(role, list.sort((a, b) => rank(a) - rank(b)));
  }
  return { of };
}

/** The oldest reading among the tasks the chart draws (the first of each node); null when none of them was read. */
export function oldestShownReading({ of }: ChartTasks): string | null {
  const read = [...of.values()]
    .flatMap((list) => list.slice(0, ORG_MAX_TASKS))
    .map((x) => x.readAt)
    .filter((x): x is string => x !== null);
  return read.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
}
