// What the org chart says of each task: which ones are on, their order, their second line, the word of one that needs
// attention and the legend's reading time. All data is invented.
import { describe, expect, it } from 'vitest';
import { chartTasks, oldestShownReading } from '../../src/renderer/chart-tasks';
import type { ScheduledOwnTask, ScheduledProblem, ScheduledViewData } from '../../src/shared/scheduled';

const NOW = new Date(2027, 2, 10, 12, 0);
const at = (day: number, hour: number, minute = 0): string => new Date(2027, 2, day, hour, minute).toISOString();
const task = (id: string, patch: Partial<ScheduledOwnTask> = {}): ScheduledOwnTask => ({ id, name: `Task ${id}`, owner: 'eng', readAt: at(10, 11), cron: '30 8 * * *', enabled: true, nextRun: at(11, 8, 30), ...patch });
const data = (own: ScheduledOwnTask[], patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({
  account: 'sam@example.com', own, others: null, readAt: at(10, 11), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false }, ...patch,
});
const problem = (taskId: string, kind: ScheduledProblem['kind'], patch: Partial<ScheduledProblem> = {}): ScheduledProblem => ({ taskId, kind, key: 'k', owner: 'eng', ...patch });
const list = (d: ScheduledViewData, problems: ScheduledProblem[] = [], role = 'eng') => chartTasks(d, problems, ['cos', 'eng', 'ops'], NOW, 'en-GB').of.get(role) ?? [];

describe('which tasks show', () => {
  it('only those that are on: none paused, ended, made by Claude, or said so by the record alone', () => {
    const own = [
      task('on'),
      task('paused', { enabled: false, nextRun: undefined }),
      task('ended', { cron: undefined, once: at(9, 9), endedReason: 'run_once_fired', enabled: false, nextRun: undefined }),
      task('claude', { kind: 'built_in' }),
      task('record-paused', { readAt: null, enabled: undefined, nextRun: undefined, recordStatus: 'paused' }),
      task('record-ended', { readAt: null, enabled: undefined, nextRun: undefined, recordStatus: 'ended' }),
      task('record-on', { readAt: null, enabled: undefined, nextRun: undefined }),
    ];
    // Another account's or other orgs' tasks are in `others`, which the chart never reads.
    const out = list(data(own, { others: [{ id: 'x', name: 'Outside', enabled: true, cron: '0 9 * * *' }] }));
    expect(out.map((x) => x.id)).toEqual(['on', 'record-on']);
  });

  it('by who is in charge; a role with none has no entry, and nothing kept gives nothing', () => {
    const out = chartTasks(data([task('a', { owner: 'cos' }), task('b', { owner: 'gone-department' })]), [], ['cos', 'eng'], NOW, 'en-GB');
    expect([...out.of.keys()]).toEqual(['cos']);
    expect(chartTasks(null, [], ['cos'], NOW, 'en-GB').of.size).toBe(0);
  });
});

describe('order', () => {
  it('failed first, then "Check this", then the rest, each by next run then name; no next run goes last', () => {
    const own = [
      task('later', { nextRun: at(12, 8, 30) }),
      task('none', { nextRun: undefined }),
      task('b', { name: 'Beta' }),
      task('a', { name: 'Alpha' }),
      task('failed', { nextRun: at(20, 8, 30) }),
      task('failed-b', { name: 'Beta failed', nextRun: at(18, 8, 30) }),
      task('failed-a', { name: 'Alpha failed', nextRun: at(18, 8, 30) }),
      // Sooner than every failed one, and still after them.
      task('check', { nextRun: at(15, 8, 30), lastRun: { status: 'succeeded', report: { word: 'check', held: null as never } } }),
      task('changed', { nextRun: at(16, 8, 30) }),
    ];
    const problems = [problem('failed', 'failed'), problem('failed-a', 'failed'), problem('failed-b', 'failed'), problem('changed', 'changed')];
    expect(list(data(own), problems).map((x) => x.id)).toEqual(['failed-a', 'failed-b', 'failed', 'check', 'changed', 'a', 'b', 'later', 'none']);
  });
});

describe('the second line', () => {
  it('is the next run when the reading is current, without "Next:", which stays in the accessible name', () => {
    const [x] = list(data([task('a')]));
    expect(x.when).toBe('Tomorrow at 08:30');
    expect(x.ariaLabel).toBe('Task a, Every day at 08:30, Next: tomorrow at 08:30');
    expect(x.tooltip).toEqual(['Task a', 'Every day at 08:30', 'Next: tomorrow at 08:30']);
  });

  it.each([
    ['the reading failed', data([task('a')], { reason: 'commandFailed' })],
    ['not signed in', data([task('a')], { reason: 'notSignedIn' })],
    ['this task could not be read', data([task('a', { stale: true })])],
    ['the next run is past', data([task('a', { nextRun: at(10, 8, 30) })])],
  ])('is how often when %s', (_name, d) => {
    const [x] = list(d);
    expect(x.when).toMatch(/^Every day/);
    expect(x.ariaLabel).not.toContain('Next:');
  });

  it('keeps the next run with pages of the list left unread', () => {
    expect(list(data([task('a')], { reason: 'morePages' }))[0].when).toBe('Tomorrow at 08:30');
  });

  it('is when it runs for a one-time task, the record\'s words for one never read, and nothing when neither is known', () => {
    expect(list(data([task('a', { cron: undefined, once: at(11, 17), nextRun: at(11, 17) })]))[0].when).toBe('Once, tomorrow at 17:00');
    expect(list(data([task('a', { readAt: null, cron: undefined, nextRun: undefined, enabled: undefined, when: 'Every weekday at 08:30' })]))[0].when).toBe('Every weekday at 08:30');
    const [bare] = list(data([task('a', { readAt: null, cron: undefined, nextRun: undefined, enabled: undefined, name: undefined })]));
    expect(bare).not.toHaveProperty('when');
    expect(bare.name).toBe('Task with no name');
  });
});

describe('attention', () => {
  it('a failed run says Failed; a change or a switching on says Check this; dismissed, nothing', () => {
    const d = data([task('a')]);
    expect(list(d, [problem('a', 'failed')])[0].problem).toEqual({ tone: 'failed', label: 'Failed' });
    expect(list(d, [problem('a', 'failed')])[0].tooltip.at(-1)).toBe('Task a: the last run failed');
    expect(list(d, [problem('a', 'changed')])[0].problem).toEqual({ tone: 'action', label: 'Check this' });
    expect(list(d, [problem('a', 'switchedOn')])[0].problem).toEqual({ tone: 'action', label: 'Check this' });
    expect(list(d, [problem('a', 'failed')])[0].ariaLabel).toBe('Task a, Every day at 08:30, Next: tomorrow at 08:30, Failed');
    // After Dismiss the card is gone from the list the chart reads, so the word goes too.
    expect(list(data([task('a', { lastRun: { status: 'failed' } })]))[0]).not.toHaveProperty('problem');
  });

  it('a good result, "Finished" and "Not confirmed" are not said', () => {
    for (const lastRun of [{ status: 'succeeded' }, { status: 'succeeded', report: { word: 'done' as const, held: null as never } }, {}]) {
      expect(list(data([task('a', { lastRun })]))[0]).not.toHaveProperty('problem');
    }
  });

  it('no mark for a task of another account, which is not read', () => {
    const d = data([task('a', { readAt: null, enabled: undefined, nextRun: undefined })], { otherAccount: true });
    expect(list(d, [problem('a', 'failed')])[0]).not.toHaveProperty('problem');
  });
});

describe('the reading time of the legend', () => {
  const oldest = (own: ScheduledOwnTask[]) => oldestShownReading(chartTasks(data(own), [], ['eng'], NOW, 'en-GB'));
  it('is the oldest among the three drawn under each node', () => {
    const own = [1, 2, 3, 4].map((n) => task(`t${n}`, { nextRun: at(10 + n, 8, 30), readAt: at(10, 12 - n) }));
    expect(oldest(own)).toBe(at(10, 9));
  });
  it('is null when none drawn was read', () => {
    expect(oldest([task('a', { readAt: null, enabled: undefined, nextRun: undefined })])).toBeNull();
  });
});
