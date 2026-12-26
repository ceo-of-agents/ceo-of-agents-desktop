// Run in several computer time zones: every expectation is built from the same instants the rules see.
import { describe, expect, it } from 'vitest';
import { changeRows } from '../../src/renderer/scheduled-detail-logic';
import { frequencyOf, groupsOf, laterRunsMissing, otherRows, resultOf, scheduledState, whenText } from '../../src/renderer/scheduled-logic';
import { formatDayMonth, formatTime } from '../../src/shared/format';
import type { ScheduledOwnTask, ScheduledViewData } from '../../src/shared/scheduled';

const L = 'en-GB';
/** Wednesday 10 March 2027, noon, local time. */
const NOW = new Date(2027, 2, 10, 12, 0);
/** A local time of March 2027. */
const at = (day: number, h = 0, m = 0) => new Date(2027, 2, day, h, m);
const iso = (d: Date) => d.toISOString();
const utc = (day: number, h = 0, m = 0) => new Date(Date.UTC(2027, 2, day, h, m));
const task = (id: string, more: Partial<ScheduledOwnTask> = {}): ScheduledOwnTask => ({ id, name: id, owner: 'mkt', readAt: iso(NOW), ...more });
const ran = (when: Date, status?: string) => ({ lastRun: { startedAt: iso(when), ...(status ? { status } : {}) } });
const data = (more: Partial<ScheduledViewData> = {}): ScheduledViewData => ({ account: null, own: [], others: [], readAt: iso(NOW), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], unrecorded: { count: 0, busy: false }, canChange: true, ...more });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('when-texts', () => {
  it('names today, tomorrow and yesterday, else the date', () => {
    expect(whenText(at(10, 9), NOW, L)).toBe('today at 09:00');
    expect(whenText(at(11, 9), NOW, L)).toBe('tomorrow at 09:00');
    expect(whenText(at(9, 23, 59), NOW, L)).toBe('yesterday at 23:59');
    expect(whenText(at(28, 9), NOW, L)).toBe('28 Mar, 09:00');
    expect(whenText(new Date(2026, 11, 28, 9), NOW, L)).toBe('28 Dec 2026, 09:00');
  });
});

describe('groups', () => {
  const once = (id: string, when: Date, more: Partial<ScheduledOwnTask> = {}) => task(id, { once: iso(when), ...more });

  it('puts tasks on, paused or ended, each in its order', () => {
    const g = groupsOf(
      [
        task('later', { cron: '0 9 * * *', enabled: true, nextRun: iso(at(12, 9)) }),
        task('soon', { cron: '0 9 * * *', enabled: true, nextRun: iso(at(11, 9)) }),
        task('b', { cron: '0 9 * * *', enabled: false, nextRun: iso(at(11, 9)) }),
        task('a', { cron: '0 9 * * *', enabled: false }),
        once('ranEarlier', at(1, 9), { enabled: false, ...ran(at(1, 9)) }),
        once('ranLater', at(9, 9), { enabled: false, ...ran(at(9, 9)) }),
        once('passedOn', at(10, 10), { enabled: true }),
        once('justPassed', at(10, 11, 30), { enabled: true }),
        once('turnedOff', at(9, 9), { enabled: false }),
        once('fired', at(2, 9), { enabled: false, endedReason: 'run_once_fired' }),
      ],
      true,
      NOW,
      L,
    );
    expect(ids(g.on)).toEqual(['justPassed', 'soon', 'later']);
    expect(ids(g.paused)).toEqual(['a', 'b', 'turnedOff']);
    expect(ids(g.ended)).toEqual(['passedOn', 'ranLater', 'fired', 'ranEarlier']);
    expect(g.paused.every((r) => r.next === undefined)).toBe(true);
    expect(g.on.map((r) => r.next)).toEqual([undefined, 'Next: tomorrow at 09:00', 'Next: 12 Mar, 09:00']);
  });

  it('lists the other tasks by name, those made by Claude last', () => {
    const rows = otherRows([{ id: '1', name: 'z', kind: 'routine' }, { id: '2', name: 'a', kind: 'Built_In' }, { id: '3', name: 'b' }, { id: '4', name: 'c', kind: 'system', ...ran(at(9, 9), 'failed') }], true, NOW, L);
    expect(rows.map((r) => [r.id, r.byClaude])).toEqual([['3', false], ['1', false], ['2', true], ['4', true]]);
    expect(rows[3].lastRun).toBe('Last run yesterday at 09:00');
  });
});

describe('the last run', () => {
  const mark = (more: Partial<ScheduledOwnTask>) => resultOf(task('x', more), NOW, L);

  it('turns the status into a word that claims no more than it says', () => {
    for (const s of ['succeeded', 'Success', 'completed']) expect(mark(ran(at(10, 9), s))).toEqual({ text: 'Finished', tone: 'unknown', plain: true });
    for (const s of ['failed', 'error']) expect(mark(ran(at(10, 9), s))).toEqual({ text: 'Failed', tone: 'failed' });
    for (const s of ['cancelled', 'canceled']) expect(mark(ran(at(10, 9), s))).toEqual({ text: 'Stopped', tone: 'stopped' });
    for (const s of ['running', 'in progress', 'in_progress']) expect(mark({ ...ran(at(10, 9), s), readAt: iso(at(10, 9, 5)) })).toEqual({ text: 'Was running at 09:05', tone: 'unknown' });
    expect(mark({ ...ran(at(8, 9), 'running'), readAt: iso(at(8, 9, 5)) })?.text).toBe('Was running at 8 Mar, 09:05');
    for (const s of [undefined, 'something', 'constructor']) expect(mark(ran(at(10, 9), s))).toEqual({ text: 'Not confirmed', tone: 'unknown' });
  });

  it('is not confirmed when a planned time passed with no run, and says nothing before that', () => {
    expect(mark({ once: iso(at(10, 9)), enabled: true })?.text).toBe('Not confirmed');
    expect(mark({ cron: '0 9 * * *', enabled: true, nextRun: iso(at(10, 9)) })?.text).toBe('Not confirmed');
    expect(mark({ once: iso(at(10, 11, 30)), enabled: true })).toBeNull();
    expect(mark({ once: iso(at(9, 9)), enabled: false })).toBeNull();
    expect(mark({ cron: '0 9 * * *', enabled: true, nextRun: iso(at(11, 9)) })).toBeNull();
    expect(mark({})).toBeNull();
  });

  const stale = (day: number) => ({ text: `Last run on ${formatDayMonth(at(day, 9), 'long', false, L)}, later runs not confirmed`, tone: 'unknown' });

  it('says later runs are not confirmed: of the org as main found it, of another after two planned times with no run', () => {
    const daily = { cron: '0 9 * * *', enabled: true };
    const missing = { first: iso(at(8, 9)), count: 2, after: iso(at(7, 9)) };
    expect(mark({ ...daily, missing, ...ran(at(7, 9), 'succeeded') })).toEqual(stale(7));
    expect(mark({ ...daily, missing, ...ran(at(7, 9)) })).toEqual(stale(7));
    expect(mark({ ...daily, missing, ...ran(at(7, 9), 'failed') })?.text).toBe('Failed');
    expect(mark({ ...daily, missing: { first: iso(at(8, 9)), count: 1 } })?.text).toBe('Not confirmed');
    // A task of the org says it only as main found it.
    expect(mark({ ...daily, ...ran(at(7, 9), 'succeeded') })?.text).toBe('Finished');
    expect(otherRows([{ id: 'o', ...daily, ...ran(at(7, 9), 'succeeded') }], true, NOW, L)[0].lastRun).toBe(stale(7).text);
  });

  it('counts with lists, ranges, steps, Sunday as 7 and day of month or day of week', () => {
    const since = (cron: string, day: number) => laterRunsMissing(task('o', { cron, enabled: true, ...ran(at(day, 12), 'succeeded') }), NOW);
    expect(since('0 12 * * 1,2', 1)).toBe(true);
    expect(since('0 12 * * 1,2', 8)).toBe(false);
    expect(since('*/30 8-10 * * *', 9)).toBe(true);
    expect(since('0 12 * * 7', 1)).toBe(false);
    expect(since('0 12 * * 7', -7)).toBe(true);
    // The 3rd of the month, or any Friday: 3 and 5 March after the 1st.
    expect(since('0 12 3 * 5', 1)).toBe(true);
    expect(since('0 12 3 * *', 1)).toBe(false);
    expect(since('0 0 31 2 *', 1)).toBe(false);
    for (const bad of ['', 'nonsense', '0 9 * *', '61 * * * *', '* * * * MON', '0 9 5-1 * *', '*/0 * * * *']) expect(since(bad, 1), bad).toBe(false);
  });
});

describe('frequency', () => {
  const freq = (cron: string, nextRun?: Date) => frequencyOf({ cron, ...(nextRun ? { nextRun: iso(nextRun) } : {}) }, NOW, L);

  it('reads the expression as local time when the next run fits it', () => {
    const clock = formatTime(at(11, 7), L);
    expect(freq('0 7 * * *', at(11, 7))).toBe(`Every day at ${clock}`);
    expect(freq('0 7 * * 1-5', at(11, 7, 29))).toBe(`Every weekday at ${clock}`);
    expect(freq('0 7 * * 4', at(11, 7))).toBe(`Every Thursday at ${clock}`);
    expect(freq('0 7 11 * *', at(11, 7))).toBe(`Every month on day 11 at ${clock}`);
  });

  it('reads it as UTC when the next run fits that, in the local time and day', () => {
    const next = utc(11, 7);
    const clock = formatTime(next, L);
    const moved = next.getDate() !== next.getUTCDate();
    expect(freq('0 7 * * *', next)).toBe(`Every day at ${clock}`);
    expect(freq('0 7 * * 1-5', next)).toBe(moved ? 'Every week' : `Every weekday at ${clock}`);
    expect(freq('0 7 * * 4', next)).toBe(`Every ${next.toLocaleDateString(L, { weekday: 'long' })} at ${clock}`);
    expect(freq('0 7 11 * *', next)).toBe(`Every month on day ${next.getDate()} at ${clock}`);
  });

  it('gives no time when the next run fits neither or is not known', () => {
    // 45 minutes after both readings of 07:00 cannot both be: no zone is half past the other by that.
    const off = new Date(at(11, 7).getTime() + 45 * 60_000);
    const offUtc = off.getUTCHours() === 7 && off.getUTCMinutes() <= 30;
    if (!offUtc) expect(freq('0 7 * * *', off)).toBe('Every day');
    expect(freq('0 7 * * 1-5')).toBe('Every weekday');
    expect(freq('0 7 * * *')).toBe('Every day');
    expect(freq('0 7 * * 4')).toBe('Every week');
    expect(freq('0 7 11 * *')).toBe('Every month');
  });

  it('says an hourly window only when it can say it exactly', () => {
    const all = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22].join(',');
    const next = at(11, 0);
    if (next.getTimezoneOffset() === 0) expect(freq(`0 ${all} * * *`, next)).toBe(`Every 2 hours from ${formatTime(at(11, 0), L)} to ${formatTime(at(11, 22), L)}, every day`);
    // The first hour of a window tells the zones apart: an hour earlier is outside it.
    const first = at(11, 9);
    const utcHour = first.getUTCHours();
    if (utcHour < 9 || utcHour > 18) {
      expect(freq('0 9-18 * * 1-5', first)).toBe(`Every hour from ${formatTime(at(11, 9), L)} to ${formatTime(at(11, 18), L)}, Monday to Friday`);
      expect(freq('0 9-18/3 * * *', first)).toBe(`Every 3 hours from ${formatTime(at(11, 9), L)} to ${formatTime(at(11, 18), L)}, every day`);
    }
    expect(freq('0 9-18 * * *')).toBeUndefined();
    expect(freq('0 9,10,13 * * *', first)).toBeUndefined();
    expect(freq('0 9-18 * * 1,3', first)).toBeUndefined();
    expect(freq('*/5 * * * *', first)).toBeUndefined();
  });

  it('says nothing for an expression it does not understand, and a single run by its time', () => {
    for (const bad of ['@daily', '0 7 * 3 *', '0 7 1,15 * *', '0 7 * * 1,3', '0 7 1 * 1', '0 7 L * *']) expect(freq(bad, at(11, 7)), bad).toBeUndefined();
    expect(frequencyOf({ once: iso(at(11, 17)) }, NOW, L)).toBe('Once, tomorrow at 17:00');
    expect(frequencyOf({ once: 'soon' }, NOW, L)).toBeUndefined();
    expect(frequencyOf({}, NOW, L)).toBeUndefined();
  });
});

describe('the state to show', () => {
  const rows = [task('a', { cron: '0 9 * * *', enabled: true, nextRun: iso(at(11, 9)) })];
  const state = (more: Partial<ScheduledViewData>) => scheduledState(data(more), NOW, L);

  it('is loading, a list, or nothing scheduled with the others under it', () => {
    expect(scheduledState(null, NOW, L)).toEqual({ kind: 'loading' });
    expect(state({ own: rows })).toMatchObject({ kind: 'list', groups: { on: [{ id: 'a', next: 'Next: tomorrow at 09:00' }] } });
    expect(state({ others: [{ id: 'o' }] })).toMatchObject({ kind: 'empty', title: 'Nothing scheduled yet', others: [{ id: 'o' }] });
  });

  it('never says nothing is scheduled after a failed or never made reading', () => {
    for (const reason of ['off', 'timeout', 'commandFailed', 'notFound', 'badOutput', 'tooLarge', 'unexpectedCall', 'morePages', 'unsafeFolder', 'other', 'notSignedIn', 'unavailable'] as const) {
      expect(state({ reason }).kind, reason).not.toBe('empty');
      expect(state({ reason, others: null, readAt: null }).kind, reason).not.toBe('empty');
    }
    expect(state({ others: null }).kind).toBe('failed');
    expect(state({ readAt: null }).kind).toBe('failed');
  });

  it('says that a list with pages left unread may not be complete, and never that it is empty', () => {
    expect(state({ reason: 'morePages' })).toMatchObject({ kind: 'list', notices: ['We could not read all the tasks on your account. Some that are not part of this org may be missing from this list.'] });
  });

  it('after a failed reading keeps the old rows, says when, and shows no next run', () => {
    const s = state({ own: rows, reason: 'timeout', others: null, readAt: iso(at(9, 18, 20)) });
    expect(s).toMatchObject({ kind: 'failed', checked: 'Last checked yesterday at 18:20', others: null, unread: [] });
    expect(s.kind === 'failed' && s.groups.on.map((r) => [r.id, r.next])).toEqual([['a', undefined]]);
  });

  it('with no reading shows the rows of the record, with no next run and no mark', () => {
    const s = state({ own: [task('r', { cron: '0 9 * * *', readAt: null })], reason: 'commandFailed', others: null, readAt: null });
    expect(s).toMatchObject({ kind: 'failed', groups: { on: [], paused: [], ended: [] }, unread: [{ id: 'r', result: null, frequency: 'Every day, As written on Claude: 0 9 * * *' }] });
    expect(s).not.toHaveProperty('checked');
    expect(s.kind === 'failed' && s.unread[0].next).toBeUndefined();
  });

  it('says signed out, not available, and which tasks left the list', () => {
    expect(state({ reason: 'notSignedIn' })).toEqual({ kind: 'notSignedIn', title: 'Sign in to Claude to see your scheduled tasks' });
    expect(state({ reason: 'unavailable' })).toEqual({ kind: 'unavailable', title: 'Scheduled tasks are not available on this account.' });
    expect(state({ gone: ['Weekly'] })).toMatchObject({ kind: 'list', notices: ['Weekly is no longer on your Claude account, so it left the list.'] });
  });
});

describe('what changed', () => {
  it('names a repository that could not be read as not known, never as a blank item', () => {
    const [row] = changeRows({ token: 't', repositories: { now: ['', 'o/r'], approved: [] } }, new Date('2027-03-01T10:00:00Z'));
    expect(row.now).toEqual(['Not known', 'o/r']);
  });
});
