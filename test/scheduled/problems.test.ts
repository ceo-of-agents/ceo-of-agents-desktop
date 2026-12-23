import { describe, expect, it } from 'vitest';
import type { Approval } from '../../src/main/scheduled/approved';
import { keptKey, type Dismissed } from '../../src/main/scheduled/dismissed';
import { problemsOf, type ProblemInput } from '../../src/main/scheduled/problems';
import type { OrgRecord } from '../../src/main/scheduled/record';
import { fingerprint, type StoredTask } from '../../src/main/scheduled/store';
import type { ScheduledRun } from '../../src/shared/scheduled';

const NOW = new Date('2027-03-10T12:00:00Z');
const MARK = fingerprint('ada@example.com');
const URL = 'https://claude.ai/code/session_1';
const row = (more: Partial<StoredTask> = {}): StoredTask => ({ id: 'a', readAt: '2027-03-10T11:00:00Z', name: 'Read name', cron: '0 7 * * *', enabled: true, textHash: fingerprint('do it'), instructionsHash: fingerprint('do it'), ...more });
const run = (day: number, status: string | undefined, more: Partial<ScheduledRun> = {}): ScheduledRun => ({ startedAt: `2027-03-0${day}T07:00:00Z`, ...(status === undefined ? {} : { status }), ...more });
const approval: Approval = { id: 'a', slug: 'a', owner: 'mkt', approvedOn: '2027-03-01', account: MARK, instructionsHash: fingerprint('do it'), textHash: fingerprint('do it'), cron: '0 7 * * *' };
const input = (stored: StoredTask[], more: Partial<ProblemInput> = {}): ProblemInput => ({
  refs: [{ id: 'a', owner: 'mkt', name: 'Kept name' }],
  rows: new Map(stored.map((r) => [r.id, r])),
  approvals: new Map(),
  records: new Map(),
  mark: MARK,
  sameAccount: true,
  dismissed: new Map(),
  now: NOW,
  ...more,
});
const kinds = (i: ProblemInput) => problemsOf(i).map((p) => p.kind);
const failed = (more: Partial<StoredTask>) => problemsOf(input([row(more)]));
const hide = (kind: 'changed' | 'paused' | 'failed', key: string): Dismissed => new Map([['a', { [kind]: keptKey(key) }]]);

describe('a failed run', () => {
  it('five failed runs are one problem, keyed by the newest, with its address', () => {
    const runs = [5, 4, 3, 2, 1].map((d) => run(d, 'failed', d === 5 ? { url: URL } : {}));
    expect(failed({ runs, lastRun: runs[0] })).toEqual([{ taskId: 'a', kind: 'failed', key: '2027-03-05T07:00:00Z', owner: 'mkt', name: 'Kept name', runUrl: URL }]);
  });
  it('a good run read later removes it; a run that settles nothing does not', () => {
    expect(failed({ runs: [run(2, 'succeeded'), run(1, 'failed')] })).toEqual([]);
    for (const status of ['running', 'cancelled', 'something new', undefined]) expect(failed({ runs: [run(2, status), run(1, 'failed')] }), String(status)).toHaveLength(1);
  });
  it('no run, a run not confirmed and later runs missing make none', () => {
    expect(failed({})).toEqual([]);
    expect(failed({ lastRun: run(1, undefined) })).toEqual([]);
    expect(failed({ runs: [run(1, 'succeeded')] })).toEqual([]);
  });
  it('a last run with no start counts first, keyed by its end, else its address, else the reading', () => {
    const at = { finishedAt: '2027-03-09T07:00:00Z', status: 'failed' };
    expect(failed({ runs: [run(2, 'succeeded')], lastRun: at })[0].key).toBe(at.finishedAt);
    expect(failed({ lastRun: { url: URL, status: 'failed' } })[0].key).toBe(URL);
    expect(failed({ lastRun: { status: 'failed' } })[0].key).toBe('2027-03-10T11:00:00Z');
  });
  it('also for a one-time task that has ended', () => {
    expect(failed({ cron: undefined, once: '2027-03-01T07:00:00Z', enabled: false, lastRun: run(1, 'failed') })).toHaveLength(1);
  });
  it('passes on only an address on claude.ai', () => {
    expect(failed({ lastRun: run(1, 'failed', { url: 'https://example.com/x' }) })[0]).not.toHaveProperty('runUrl');
  });
});

describe('paused on Claude', () => {
  const paused = (more: Partial<StoredTask> = {}) => row({ enabled: false, pausedOutside: '2027-03-09T10:00:00Z', ...more });
  it('is a problem keyed by when it was found', () => {
    expect(problemsOf(input([paused()]))).toEqual([{ taskId: 'a', kind: 'paused', key: '2027-03-09T10:00:00Z', owner: 'mkt', name: 'Kept name' }]);
  });
  it('not for a task that is on, nor one that was off at the first reading', () => {
    expect(kinds(input([row({ pausedOutside: '2027-03-09T10:00:00Z' })]))).toEqual([]);
    expect(kinds(input([row({ enabled: false })]))).toEqual([]);
  });
  it('not for a one-time task that ran, or whose time has passed', () => {
    expect(kinds(input([paused({ cron: undefined, once: '2027-03-20T07:00:00Z', lastRun: run(1, 'succeeded') })]))).toEqual([]);
    expect(kinds(input([paused({ cron: undefined, once: '2027-03-01T07:00:00Z' })]))).toEqual([]);
    expect(kinds(input([paused({ cron: undefined, once: '2027-03-20T07:00:00Z' })]))).toEqual(['paused']);
  });
});

describe('changed on Claude', () => {
  const changed = row({ cron: '0 9 * * *' });
  const record = { slug: 'a', id: 'a', owner: 'mia', status: 'on', version: 1, instructions: 'do something else' } as OrgRecord;
  it('against the approval, and against the record when there is none', () => {
    expect(kinds(input([changed], { approvals: new Map([['a', approval]]) }))).toEqual(['changed']);
    expect(kinds(input([row()], { records: new Map([['a', record]]) }))).toEqual(['changed']);
    expect(kinds(input([row()], { approvals: new Map([['a', approval]]) }))).toEqual([]);
    expect(kinds(input([changed]))).toEqual([]);
  });
  it('not when the reading is not of the account', () => {
    expect(kinds(input([changed], { approvals: new Map([['a', approval]]), sameAccount: false }))).toEqual([]);
  });
});

describe('which problems there are', () => {
  const all = row({ cron: '0 9 * * *', enabled: false, pausedOutside: '2027-03-09T10:00:00Z', lastRun: run(1, 'failed') });
  const approvals = new Map([['a', approval]]);
  it('one per task: changed, then paused, then failed; a dismissal hides only that one', () => {
    const [first] = problemsOf(input([all], { approvals }));
    expect(first.kind).toBe('changed');
    expect(kinds(input([all], { approvals, dismissed: hide('changed', first.key) }))).toEqual(['paused']);
    expect(kinds(input([all], { dismissed: hide('paused', '2027-03-09T10:00:00Z') }))).toEqual(['failed']);
    expect(kinds(input([row({ lastRun: run(1, 'failed') })], { dismissed: hide('failed', run(1, 'failed').startedAt!) }))).toEqual([]);
  });
  it('the next failure, the next pause and another change show again', () => {
    expect(kinds(input([row({ lastRun: run(2, 'failed') })], { dismissed: hide('failed', run(1, 'failed').startedAt!) }))).toEqual(['failed']);
    expect(kinds(input([row({ enabled: false, pausedOutside: '2027-03-10T10:00:00Z' })], { dismissed: hide('paused', '2027-03-09T10:00:00Z') }))).toEqual(['paused']);
    const [first] = problemsOf(input([row({ cron: '0 9 * * *' })], { approvals }));
    expect(kinds(input([row({ cron: '0 10 * * *' })], { approvals, dismissed: hide('changed', first.key) }))).toEqual(['changed']);
  });
  it('nothing for a task outside the org, a gone one, or one approved on another account', () => {
    expect(kinds(input([all], { refs: [] }))).toEqual([]);
    expect(kinds(input([{ ...all, gone: true }]))).toEqual([]);
    expect(kinds(input([all], { approvals: new Map([['a', { ...approval, account: fingerprint('other@example.com') }]]) }))).toEqual([]);
  });
});
