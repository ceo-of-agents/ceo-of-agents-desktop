import { describe, expect, it } from 'vitest';
import type { Approval } from '../../src/main/scheduled/approved';
import type { TaskAction } from '../../src/main/scheduled/actions-store';
import { keptKey, type Dismissed } from '../../src/main/scheduled/dismissed';
import { problemsOf, type ProblemInput } from '../../src/main/scheduled/problems';
import type { OrgRecord } from '../../src/main/scheduled/record';
import { fingerprint, type StoredTask } from '../../src/main/scheduled/store';
import type { ScheduledProblemKind, ScheduledRun } from '../../src/shared/scheduled';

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
  actions: new Map(),
  closed: false,
  mark: MARK,
  sameAccount: true,
  dismissed: new Map(),
  now: NOW,
  zone: null,
  ...more,
});
const kinds = (i: ProblemInput) => problemsOf(i).map((p) => p.kind);
const failed = (more: Partial<StoredTask>) => problemsOf(input([row(more)]));
const hide = (kind: ScheduledProblemKind, key: string): Dismissed => new Map([['a', { [kind]: keptKey(key) }]]);

describe('a failed run', () => {
  it('five failed runs are one problem, keyed by the newest, with its address', () => {
    const runs = [5, 4, 3, 2, 1].map((d) => run(d, 'failed', d === 5 ? { url: URL } : {}));
    expect(failed({ runs, lastRun: runs[0] })).toEqual([{ taskId: 'a', kind: 'failed', key: '2027-03-05T07:00:00Z', owner: 'mkt', name: 'Kept name', runUrl: URL, action: 'pause' }]);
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

describe('what a card offers', () => {
  const approvals = new Map([['a', approval]]);
  const action = (i: ProblemInput) => problemsOf(i).map((p) => p.action);
  const paused = row({ enabled: false, pausedOutside: '2027-03-09T10:00:00Z' });
  const failures = (...statuses: string[]) => row({ runs: statuses.map((s, i) => run(9 - i, s)), lastRun: run(9, statuses[0]) });
  const done = (more: Partial<TaskAction>) => new Map([['a', { id: 'a', slug: 'a', owner: 'mkt', account: MARK, ...more }]]);

  it('Resume only while the task is as approved, in an open org, on the account that read it', () => {
    expect(action(input([paused], { approvals }))).toEqual(['resume']);
    for (const more of [{ closed: true }, { sameAccount: false }, { mark: undefined }]) expect(action(input([paused], { approvals, ...more }))).toEqual([undefined]);
    // Nothing to compare with.
    expect(action(input([paused]))).toEqual([undefined]);
    expect(action(input([{ ...paused, cron: '0 9 * * *' }], { approvals, dismissed: hide('changed', problemsOf(input([{ ...paused, cron: '0 9 * * *' }], { approvals }))[0].key) }))).toEqual([undefined]);
    expect(action(input([{ ...paused, kind: 'system' }], { approvals }))).toEqual([undefined]);
  });

  it('Pause from the third failure in a row, also in a closed org', () => {
    expect(action(input([failures('failed', 'failed')]))).toEqual([undefined]);
    for (const runs of [['failed', 'failed', 'failed'], ['failed', 'running', 'failed', 'cancelled', 'new word', 'failed']]) {
      expect(action(input([failures(...runs)])), runs.join()).toEqual(['pause']);
      expect(action(input([failures(...runs)], { closed: true }))).toEqual(['pause']);
    }
    expect(action(input([failures('failed', 'failed', 'succeeded', 'failed')]))).toEqual([undefined]);
    expect(action(input([failures('failed', 'failed', 'failed')], { sameAccount: false }))).toEqual([undefined]);
    expect(action(input([{ ...failures('failed', 'failed', 'failed'), enabled: false }]))).toEqual([undefined]);
  });

  it('no card for failures before the app paused the task; one for a run that failed afterwards', () => {
    const off = { ...failures('failed'), enabled: false };
    expect(kinds(input([off], { actions: done({ off: '2027-03-09T08:00:00Z' }) }))).toEqual([]);
    expect(kinds(input([off], { actions: done({ off: '2027-03-09T06:00:00Z' }) }))).toEqual(['failed']);
    expect(kinds(input([off]))).toEqual(['failed']);
    expect(kinds(input([failures('failed')], { actions: done({ off: '2027-03-09T08:00:00Z' }) }))).toEqual(['failed']);
  });

  it('a deleted task found on again comes first, with Delete, until it is off', () => {
    const found = done({ switchedOn: '2027-03-09T08:00:00Z' });
    const on = row({ cron: '0 9 * * *', lastRun: run(1, 'running') });
    expect(problemsOf(input([on], { approvals, actions: found }))).toEqual([{ taskId: 'a', kind: 'switchedOn', key: '2027-03-09T08:00:00Z', owner: 'mkt', name: 'Kept name', action: 'delete', running: true }]);
    expect(action(input([on], { actions: found, closed: true }))).toEqual(['delete']);
    expect(action(input([on], { actions: found, sameAccount: false }))).toEqual([undefined]);
    expect(kinds(input([on], { approvals, actions: found, dismissed: hide('switchedOn', '2027-03-09T08:00:00Z') }))).toEqual(['changed']);
    expect(kinds(input([{ ...on, enabled: false }], { actions: found }))).toEqual([]);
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

describe('a run not found', () => {
  const missed = (more: Partial<StoredTask> = {}) => row({ readAt: '2027-03-10T11:00:00Z', runsReadAt: '2027-03-10T11:00:00Z', onSince: { at: '2027-03-09T12:00:00Z', cron: '0 7 * * *' }, ...more });
  const of = (stored: StoredTask, more: Partial<ProblemInput> = {}) => problemsOf(input([stored], { zone: 'utc', ...more }));

  it('is one card with nothing to do from it, held back by a dismissal until a run is found', () => {
    expect(of(missed())).toEqual([{ taskId: 'a', kind: 'missing', key: 'none', owner: 'mkt', name: 'Kept name', missing: { first: '2027-03-10T07:00:00.000Z', count: 1 } }]);
    expect(of(missed(), { dismissed: hide('missing', 'none') })).toEqual([]);
    const after = missed({ lastRun: run(9, 'succeeded'), onSince: { at: '2027-03-01T00:00:00Z', cron: '0 7 * * *' } });
    expect(of(after, { dismissed: hide('missing', 'none') })).toMatchObject([{ kind: 'missing', key: '2027-03-09T07:00:00.000Z' }]);
  });

  it('comes after a failed run', () => {
    const both = missed({ lastRun: run(8, 'failed'), onSince: { at: '2027-03-01T00:00:00Z', cron: '0 7 * * *' } });
    expect(of(both).map((p) => p.kind)).toEqual(['failed']);
    expect(of(both, { dismissed: hide('failed', run(8, 'failed').startedAt!) }).map((p) => p.kind)).toEqual(['missing']);
  });
});

describe('a withdrawn task', () => {
  const record = { slug: 'a', id: 'a', owner: 'mia', status: 'paused', version: 1, instructions: 'do it', withdrawn: '2027-03-09' } as OrgRecord;
  const paused = row({ enabled: false, pausedOutside: '2027-03-09T10:00:00Z' });
  const on = row({ lastRun: run(9, 'failed') });
  const records = new Map([['a', record]]);
  const unsaved = new Map([['a', { id: 'a', slug: 'a', owner: 'mkt', account: MARK, unsaved: { withdrawn: '2027-03-09' } } as TaskAction]]);
  it('keeps its cards, with no button that starts or runs it', () => {
    const approvals = new Map([['a', approval]]);
    expect(problemsOf(input([paused], { approvals }))[0]).toMatchObject({ kind: 'paused', action: 'resume' });
    expect(problemsOf(input([on], { approvals }))[0]).toMatchObject({ kind: 'failed', action: 'run' });
    for (const more of [{ records }, { actions: unsaved }]) {
      for (const stored of [paused, on]) expect(problemsOf(input([stored], { approvals, ...more }))[0]).not.toHaveProperty('action');
    }
  });
});
