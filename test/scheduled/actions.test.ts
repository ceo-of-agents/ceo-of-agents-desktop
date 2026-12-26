import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { isUpdateBody } from '../../src/main/scheduled/act';
import { actionsFile, readActions } from '../../src/main/scheduled/actions-store';
import { approvedFile, readApprovals } from '../../src/main/scheduled/approved';
import { orgTasksOf, readRecords } from '../../src/main/scheduled/record';
import { isAskedCall, type ScheduledCall } from '../../src/main/scheduled/run';
import { ScheduledTasks, type ScheduledDeps } from '../../src/main/scheduled/service';
import type { ClaudeAccount } from '../../src/main/skills/account';
import type { ScheduledOwnTask } from '../../src/shared/scheduled';
import type { ScheduleForm } from '../../src/shared/scheduled-form';
import { HOOK } from './hook-script';
import { allIdle, remember } from './idle';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-scheduled.mjs');
const SECRET = 'INSTRUCTION-TEXT-ONLY-IN-THE-TASK';
const DEPTS = [{ id: 'mkt', agent: 'mia' }];
const said = (content: string) => ({ job_config: { ccr: { events: [{ data: { message: { content } } }] } } });
/** 07:00 in Rome, written in UTC. */
const task = (id: string, more: object = {}) => ({ id, name: `Task ${id}`, enabled: true, cron_expression: '0 6 * * *', next_run_at: '2027-03-02T06:00:00Z', mcp_connections: [], ...said(SECRET), ...more });
const once = (id: string, at: string, more: object = {}) => task(id, { cron_expression: undefined, next_run_at: at, run_once_at: at, ...more });
const daily = (at: string): ScheduleForm => ({ kind: 'daily', at });

let tmp: string;
let data: string;
let callLog: string;
let script: string;
let cloud: string;
let broker: PermissionBroker;
let spawned: number;
let time: Date;
let account: ClaudeAccount;
const zone = process.env.TZ;

const hq = () => path.join(tmp, 'hq');
const later = (minutes: number) => void (time = new Date(time.getTime() + minutes * 60_000));
const days = (n: number) => later(n * 24 * 60);
type Entry = { argv?: string[]; prompt?: string; hook?: string; decision?: string; input?: unknown };
const entries = (): Entry[] => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : []);
const calls = () => entries().filter((e) => e.argv).map((e) => JSON.parse(e.prompt!.split('\n').find((l) => l.startsWith('{'))!) as { action: string; trigger_id?: string; body?: unknown });
const actions = () => calls().map((c) => c.action);
const forget = () => fs.rmSync(callLog, { force: true });
const set = (...tasks: { id: string }[]) => fs.writeFileSync(cloud, JSON.stringify({ tasks: Object.fromEntries(tasks.map((t) => [t.id, t])) }));
const tasksNow = () => (JSON.parse(fs.readFileSync(cloud, 'utf8')) as { tasks: Record<string, Record<string, unknown>> }).tasks;
const change = (id: string, more: object) => fs.writeFileSync(cloud, JSON.stringify({ tasks: { ...tasksNow(), [id]: { ...tasksNow()[id], ...more } } }));
const on = (behaviour: object) => fs.writeFileSync(script, JSON.stringify({ runs: [{}], on: behaviour }));
const record = (id: string) => path.join(hq(), 'company', 'scheduled', `task-${id}.md`);
const recordText = (id: string) => fs.readFileSync(record(id), 'utf8');
const done = () => readActions(actionsFile(data, 'ACME'));

function make(over: Partial<ScheduledDeps> = {}): ScheduledTasks {
  return remember(new ScheduledTasks({
    enabled: true,
    dataDir: data,
    hqPaths: () => [hq()],
    orgTasks: () => orgTasksOf(hq(), DEPTS),
    org: () => ({ hq: hq(), closed: false, departments: DEPTS }),
    orgs: () => ['ACME'],
    orgName: (id) => id,
    remoteUrls: () => Promise.resolve([]),
    account: () => Promise.resolve(account),
    claudePath: () => FAKE,
    model: () => null,
    broker,
    serverScript: '/app/permission-server.js',
    hookScript: HOOK,
    nodePath: process.execPath,
    spawn: () => (cmd, args, opts) => {
      spawned++;
      return spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: script, FAKE_DATA: cloud } });
    },
    tmpRoot: path.join(tmp, 'tmpbase'),
    timeoutMs: 15_000,
    now: () => time,
    ...over,
  }));
}
const closed = () => make({ org: () => ({ hq: hq(), closed: true, departments: DEPTS }) });

/** Tasks added through the app, so that each has a record and an approval. */
async function added(...tasks: { id: string }[]): Promise<ScheduledTasks> {
  set(...tasks);
  const service = make();
  for (const { id } of tasks) {
    const read = await service.readForAdd('ACME', { id });
    if (read.kind !== 'card') throw new Error(read.kind);
    expect(await service.add('ACME', { id, token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
  }
  forget();
  spawned = 0;
  return service;
}
const rowOf = (service: ScheduledTasks, id: string): ScheduledOwnTask | undefined => service.stored('ACME').own.find((t) => t.id === id);
async function detail(service: ScheduledTasks, id: string) {
  const r = await service.detail('ACME', id);
  if (!r.ok) throw new Error(r.reason);
  return r.detail;
}
/** Another reading of the org's tasks, an hour on. */
async function again(service: ScheduledTasks): Promise<void> {
  later(60);
  await service.openOrg('ACME');
  // The new finished runs are collected behind the opening.
  await service.idle();
}

// Every change starts several processes (the fake and the hook): slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
  process.env.TZ = 'Europe/Rome';
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-act-'));
  [data, callLog, script, cloud] = ['data', 'calls.jsonl', 'script.json', 'cloud.json'].map((n) => path.join(tmp, n));
  fs.mkdirSync(hq());
  fs.mkdirSync(path.join(tmp, 'tmpbase'));
  broker = new PermissionBroker();
  await broker.start(defaultSocketPath());
  spawned = 0;
  account = { signedOut: false, email: 'ada@example.com' };
  time = new Date('2027-03-01T10:00:00Z');
  on({});
});
afterEach(async () => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  await allIdle();
  await broker.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('the exact call', () => {
  const call: ScheduledCall = { action: 'update', id: 'a', body: { enabled: false } };
  const input = { action: 'update', trigger_id: 'a', body: { enabled: false } };

  it('takes the body as an object or as the same text, and nothing else', () => {
    expect(isAskedCall(input, call)).toBe(true);
    expect(isAskedCall({ ...input, body: '{"enabled":false}' }, call)).toBe(true);
    for (const bad of [
      { action: 'update', trigger_id: 'a' },
      { ...input, body: {} },
      { ...input, body: '{"enabled": false}' },
      { ...input, body: { enabled: 'false' } },
      { ...input, body: { enabled: false, name: 'x' } },
      { ...input, trigger_id: 'b' },
      { ...input, action: 'run' },
      { ...input, cursor: 'c' },
    ])
      expect(isAskedCall(bad, call), JSON.stringify(bad)).toBe(false);
  });

  it('builds only the four bodies', () => {
    for (const ok of [{ enabled: true }, { enabled: false }, { cron_expression: '30 7,9 * * 1-5' }, { run_once_at: '2027-03-02T08:00:00Z' }]) expect(isUpdateBody(ok)).toBe(true);
    for (const bad of [{}, { enabled: 1 }, { name: 'x' }, { enabled: true, name: 'x' }, { cron_expression: '0 9 * * MON' }, { cron_expression: '0  9 * * *' }, { cron_expression: '0 9 * *' }, { cron_expression: '0 9 * * *\n' }, { run_once_at: '2027-03-02T08:00:00+01:00' }, { run_once_at: 'tomorrow' }])
      expect(isUpdateBody(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe('pause', () => {
  it('turns the task off with exactly this call, reads it back and notes it in the record', async () => {
    const service = await added(task('a'));
    expect(await service.pause('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: true, running: false });
    expect(calls()).toEqual([{ action: 'get', trigger_id: 'a' }, { action: 'update', trigger_id: 'a', body: { enabled: false } }, { action: 'get', trigger_id: 'a' }]);
    expect(rowOf(service, 'a')).toMatchObject({ enabled: false });
    expect(rowOf(service, 'a')).not.toHaveProperty('nextRun');
    expect(rowOf(service, 'a')).not.toHaveProperty('pausedOnClaude');
    expect(readRecords(hq()).tasks[0].status).toBe('paused');
    await again(service);
    expect(rowOf(service, 'a')).not.toHaveProperty('pausedOnClaude');
    const kept = fs.readFileSync(actionsFile(data, 'ACME'), 'utf8');
    expect(kept).not.toContain(SECRET);
    expect(kept).not.toContain('ada@example.com');
  });

  it('shows the state just read at once, over an earlier listing', async () => {
    const service = await added(task('a'));
    await service.openSection('ACME');
    await service.pause('ACME', { id: 'a' });
    expect(rowOf(service, 'a')).toMatchObject({ enabled: false });
    expect((await service.openSection('ACME')).own).toMatchObject([{ id: 'a', enabled: false }]);
  });

  it('accepts the body as the same JSON text', async () => {
    const service = await added(task('a'));
    on({ update: { alter: 'sameString' } });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true });
  });

  it.each(['id', 'enabled', 'name', 'connectors', 'time', 'string'])('denies a call with another %s, which changes nothing', async (alter) => {
    const service = await added(task('a'));
    set(task('a'), task('other'));
    const before = tasksNow();
    on({ update: { alter } });
    expect(await service.pause('ACME', { id: 'a' })).toEqual({ ok: false, reason: 'unasked', running: false });
    // The hook stops it, before the permission gate is asked.
    expect(entries().filter((e) => e.hook === 'deny')).toHaveLength(1);
    expect(tasksNow()).toEqual(before);
    expect(actions()).toEqual(['get', 'update', 'get']);
  });

  it('allows one call only', async () => {
    const service = await added(task('a'));
    on({ update: { second: true } });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true, reason: 'unasked' });
    expect(entries().filter((e) => e.decision).map((e) => e.decision)).toEqual(['allow', 'allow', 'allow']);
    expect(entries().filter((e) => e.hook === 'deny')).toHaveLength(1);
    expect(tasksNow().a).toMatchObject({ enabled: false, cron_expression: '0 6 * * *' });
  });

  it('goes by the reading back, whatever the update answered', async () => {
    const service = await added(task('a'));
    on({ update: { fail: true } });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'notChanged' });
    expect(rowOf(service, 'a')).toMatchObject({ enabled: true });
    forget();
    on({ get: { failAfterUpdate: true } });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(rowOf(service, 'a')).toMatchObject({ enabled: true, stale: true });
    expect(readRecords(hq()).tasks[0].status).toBe('on');
    change('a', { enabled: true });
    forget();
    on({ update: { applyThenFail: true } });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('works in a closed org, says when a run is in progress and when the record is not saved', async () => {
    await added(task('a', { last_run: { started_at: '2027-03-01T06:00:00Z', status: 'running' } }));
    fs.chmodSync(path.dirname(record('a')), 0o500);
    try {
      expect(await closed().pause('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: false, running: true });
    } finally {
      fs.chmodSync(path.dirname(record('a')), 0o700);
    }
  });

  it('is refused for what is not the org’s, is Claude’s own or another account’s, and starts nothing when off', async () => {
    const service = await added(task('a'));
    expect(await service.pause('ACME', { id: 'zz' })).toMatchObject({ ok: false, reason: 'notFound' });
    expect(await make({ enabled: false }).pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'off' });
    account = { signedOut: false, email: 'bob@example.com' };
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'otherAccount' });
    account = { signedOut: false, email: null };
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'account' });
    expect(spawned).toBe(0);
    account = { signedOut: false, email: 'ada@example.com' };
    fs.rmSync(path.join(data, 'orgs', 'ACME', 'scheduled.json'));
    change('a', { created_kind: 'built_in' });
    expect(await make().pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'builtIn' });
    expect(actions()).toEqual(['get']);
  });

  it('concludes nothing when the account changes meanwhile', async () => {
    await added(task('a'));
    let looks = 0;
    const service = make({ account: () => Promise.resolve(++looks > 1 ? { signedOut: false, email: 'bob@example.com' } : account) });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'account' });
    expect(readRecords(hq()).tasks[0].status).toBe('on');
  });

  it('still reports instructions changed outside at the same moment', async () => {
    const service = await added(task('a'));
    change('a', said('New text'));
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(await detail(service, 'a')).toMatchObject({ matches: false, change: { instructions: { now: 'New text' } } });
  });
});

describe('resume', () => {
  it('turns an approved task on again', async () => {
    const service = await added(task('a'));
    await service.pause('ACME', { id: 'a' });
    forget();
    expect(await service.resume('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: true });
    expect(actions()).toEqual(['get', 'update', 'get']);
    expect(calls()[1].body).toEqual({ enabled: true });
    expect(rowOf(service, 'a')).toMatchObject({ enabled: true });
    expect(recordText('a')).toContain('status: "on"');
    expect(done().get('a')).toBeUndefined();
  });

  it('never starts what was not approved, is over, or is past', async () => {
    const service = await added(task('a', { enabled: false }), once('p', '2027-03-02T08:00:00Z', { enabled: false }), once('e', '2027-03-02T08:00:00Z', { enabled: false }));
    change('a', said('New text'));
    change('e', { ended_reason: 'run_once_fired' });
    days(2);
    for (const [id, reason] of [['a', 'changed'], ['p', 'past'], ['e', 'ended']]) expect(await service.resume('ACME', { id }), id).toMatchObject({ ok: false, reason });
    expect(await closed().resume('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'closedOrg' });
    change('a', { job_config: {} });
    expect(await service.resume('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'notComparable' });
    expect(actions()).not.toContain('update');
  });
});

describe('a new time', () => {
  const move = (service: ScheduledTasks, schedule: ScheduleForm, seen: { cron?: string; once?: string } = { cron: '0 6 * * *' }) => service.setTime('ACME', { id: 'a', schedule, seen });
  const next = (at: string) => on({ update: { next: at } });

  it('writes the expression in the zone the next run shows, and takes it as approved', async () => {
    const service = await added(task('a'));
    next('2027-03-02T07:30:00Z');
    expect(await move(service, daily('08:30'))).toEqual({ ok: true, recordSaved: true, running: false });
    expect(calls()[1]).toEqual({ action: 'update', trigger_id: 'a', body: { cron_expression: '30 7 * * *' } });
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')).toMatchObject({ cron: '30 7 * * *', approvedOn: '2027-03-01' });
    expect(recordText('a')).toMatch(/when: Every day at 0?8:30/);
    expect(done().get('a')).toBeUndefined();
    expect(await detail(service, 'a')).toMatchObject({ matches: true });
    expect(rowOf(service, 'a')!.time).toEqual({ form: daily('08:30'), blocked: null });
  });

  it('still reports what was changed outside at the same moment', async () => {
    const service = await added(task('a'));
    change('a', said('New text'));
    next('2027-03-02T07:30:00Z');
    expect(await move(service, daily('08:30'))).toMatchObject({ ok: true });
    const d = await detail(service, 'a');
    expect(d).toMatchObject({ matches: false, change: { instructions: { now: 'New text' } } });
    expect(d.change).not.toHaveProperty('when');
  });

  it('keeps the saved time pending until a reading, and takes it when the task is at it', async () => {
    const service = await added(task('a'));
    on({ get: { failAfterUpdate: true }, update: { next: '2027-03-02T07:30:00Z' } });
    expect(await move(service, daily('08:30'))).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(done().get('a')?.time).toEqual({ cron: '30 7 * * *', zone: 'utc' });
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')?.cron).toBe('0 6 * * *');
    forget();
    on({});
    await again(make());
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')?.cron).toBe('30 7 * * *');
    expect(done().get('a')).toBeUndefined();
    expect((await detail(service, 'a')).change).toBeUndefined();
  });

  it('shows a time changed outside after an unconfirmed save', async () => {
    const service = await added(task('a'));
    on({ get: { failAfterUpdate: true } });
    await move(service, daily('08:30'));
    forget();
    on({});
    change('a', { cron_expression: '0 11 * * *', next_run_at: '2027-03-02T11:00:00Z' });
    const reader = make();
    await again(reader);
    expect(done().get('a')).toBeUndefined();
    expect(await detail(reader, 'a')).toMatchObject({ matches: false, change: { when: { now: { cron: '0 11 * * *' }, approved: { cron: '0 6 * * *' } } } });
  });

  it('works with a record the app never approved, and for a single run', async () => {
    const service = await added(once('a', '2027-03-02T08:00:00Z'));
    fs.rmSync(approvedFile(data, 'ACME'));
    expect(await move(service, { kind: 'once', date: '2027-03-04', at: '09:00' }, { once: '2027-03-02T08:00:00Z' })).toMatchObject({ ok: true, recordSaved: true });
    expect(calls()[1].body).toEqual({ run_once_at: '2027-03-04T08:00:00Z' });
    expect(recordText('a')).toContain('2027-03-04 09:00');
  });

  it('refuses without an update', async () => {
    const service = await added(task('a'));
    expect(await move(service, daily('08:30'), { cron: '0 5 * * *' })).toMatchObject({ reason: 'changed' });
    expect(await move(service, { kind: 'once', date: '2027-03-04', at: '09:00' })).toMatchObject({ reason: 'badTime' });
    expect(await move(service, { kind: 'hours', every: 6, from: 6, to: 18, days: 'daily' })).toMatchObject({ reason: 'moreRuns' });
    expect(await closed().setTime('ACME', { id: 'a', schedule: daily('08:30'), seen: {} })).toMatchObject({ reason: 'closedOrg' });
    expect(await service.setTime('ACME', { id: 'a', schedule: null, seen: {} })).toMatchObject({ reason: 'badTime' });
    expect(actions()).not.toContain('update');
  });

  it('refuses more runs than were approved, and a month day that moves out of the month', async () => {
    const service = await added(task('a', { cron_expression: '0 6 * * 1', next_run_at: '2027-03-08T06:00:00Z' }));
    change('a', { cron_expression: '0 6 * * *', next_run_at: '2027-03-02T06:00:00Z' });
    expect(await move(service, daily('08:30'))).toMatchObject({ reason: 'moreRuns' });
    expect(await move(service, { kind: 'monthly', day: 1, at: '00:30' })).toMatchObject({ reason: 'badTime' });
  });

  it('never guesses the zone', async () => {
    const service = await added(task('a', { next_run_at: undefined }));
    expect(await move(service, daily('08:30'))).toMatchObject({ reason: 'zoneUnknown' });
    expect(rowOf(service, 'a')!.time).toEqual({ form: null, blocked: 'zoneUnknown' });
    expect(actions()).not.toContain('update');
  });

  it('does not confirm a time whose next run means another', async () => {
    const service = await added(task('a'));
    next('2027-03-02T06:30:00Z');
    expect(await move(service, daily('08:30'))).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')?.cron).toBe('0 6 * * *');
  });
});

describe('paused on Claude', () => {
  it('is said for a task turned off outside, through restarts, until the app acts or it is on', async () => {
    const service = await added(task('a'));
    change('a', { enabled: false });
    await again(service);
    expect(rowOf(service, 'a')).toMatchObject({ pausedOnClaude: true });
    const reopened = make();
    await again(reopened);
    expect((await reopened.openSection('ACME')).own[0]).toMatchObject({ pausedOnClaude: true });
    expect(await reopened.pause('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(rowOf(reopened, 'a')).not.toHaveProperty('pausedOnClaude');
    change('a', { enabled: true });
    await again(reopened);
    change('a', { enabled: false });
    await again(reopened);
    expect(rowOf(reopened, 'a')).toMatchObject({ pausedOnClaude: true });
    change('a', { enabled: true });
    await again(reopened);
    expect(rowOf(reopened, 'a')).not.toHaveProperty('pausedOnClaude');
  });

  it('is said again after the app paused it and it was switched on on Claude', async () => {
    const service = await added(task('a'));
    await service.pause('ACME', { id: 'a' });
    change('a', { enabled: true });
    await again(service);
    expect(readRecords(hq()).tasks[0].status).toBe('on');
    change('a', { enabled: false });
    await again(service);
    expect(rowOf(service, 'a')).toMatchObject({ pausedOnClaude: true });
  });

  it('is not said when the record says paused, or for a one-time task that is over', async () => {
    const service = await added(task('a'), once('r', '2027-03-01T12:00:00Z'), once('p', '2027-03-01T12:00:00Z'), once('w', '2027-03-09T12:00:00Z'));
    fs.writeFileSync(record('a'), recordText('a').replace('status: "on"', 'status: paused'));
    change('a', { enabled: false });
    change('r', { enabled: false, last_run: { started_at: '2027-03-01T12:00:10Z', status: 'succeeded' } });
    change('p', { enabled: false });
    change('w', { enabled: false });
    later(120);
    await again(service);
    for (const id of ['a', 'r', 'p']) expect(rowOf(service, id), id).not.toHaveProperty('pausedOnClaude');
    expect(rowOf(service, 'w')).toMatchObject({ pausedOnClaude: true });
    days(10);
    await again(service);
    expect(rowOf(service, 'w')).toMatchObject({ enabled: false });
    expect(rowOf(service, 'w')).not.toHaveProperty('pausedOnClaude');
    expect(rowOf(service, 'w')).not.toHaveProperty('endedReason');
  });
});

describe('the problem cards beside the app’s own actions', () => {
  const cards = (s: ScheduledTasks) => s.problems('ACME');
  const kinds = (s: ScheduledTasks) => cards(s).map((p) => p.kind);

  it('the app’s own pause gives no card, also after a forced reading and a restart', async () => {
    const service = await added(task('a'));
    await service.pause('ACME', { id: 'a' });
    expect(cards(service)).toEqual([]);
    later(60);
    await service.openSection('ACME', { force: true });
    await again(service);
    expect(cards(service)).toEqual([]);
    const reopened = make();
    expect(cards(reopened)).toEqual([]);
    await again(reopened);
    expect(cards(reopened)).toEqual([]);
  });

  it('a pause made on Claude gives the card; the app’s resume or delete removes it for good', async () => {
    const service = await added(task('a'));
    change('a', { enabled: false });
    await again(service);
    expect(cards(service)).toMatchObject([{ taskId: 'a', kind: 'paused', action: 'resume' }]);
    expect(await service.resume('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(cards(service)).toEqual([]);
    await again(service);
    expect(cards(service)).toEqual([]);
    change('a', { enabled: false, last_run: { status: 'failed', started_at: '2027-03-01T06:00:00Z' } });
    await again(service);
    expect(kinds(service)).toEqual(['paused']);
    expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(cards(service)).toEqual([]);
    await again(service);
    expect(cards(service)).toEqual([]);
  });

  it('a pause made on Claude after the app paused and resumed gives a new card, also after a dismissal', async () => {
    const service = await added(task('a'));
    change('a', { enabled: false });
    await again(service);
    const [first] = cards(service);
    expect(service.dismiss('ACME', first)).toBe(true);
    expect(cards(service)).toEqual([]);
    await service.pause('ACME', { id: 'a' });
    await service.resume('ACME', { id: 'a' });
    expect(cards(service)).toEqual([]);
    later(60);
    change('a', { enabled: false });
    await again(service);
    expect(kinds(service)).toEqual(['paused']);
    expect(cards(service)[0].key).not.toBe(first.key);
  });

  it('the app’s new time gives no changed card; instructions changed on Claude at that moment still do', async () => {
    const service = await added(task('a'), task('b'));
    expect(await service.setTime('ACME', { id: 'a', schedule: daily('08:30'), seen: { cron: '0 6 * * *' } })).toMatchObject({ ok: true });
    await again(service);
    expect(cards(service)).toEqual([]);
    change('b', said('something else'));
    expect(await service.setTime('ACME', { id: 'b', schedule: daily('08:30'), seen: { cron: '0 6 * * *' } })).toMatchObject({ ok: true });
    expect(cards(service)).toMatchObject([{ taskId: 'b', kind: 'changed' }]);
  });

  it('a deleted task switched on again has its own card until it is deleted again', async () => {
    const service = await added(task('a'));
    await service.remove('ACME', { id: 'a' });
    later(60);
    change('a', { enabled: true });
    await again(service);
    expect(cards(service)).toMatchObject([{ taskId: 'a', kind: 'switchedOn', key: time.toISOString(), action: 'delete' }]);
    expect(cards(make())).toMatchObject([{ kind: 'switchedOn' }]);
    expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(cards(service)).toEqual([]);
  });
});

describe('delete', () => {
  it('turns off, reads back and takes the task off the list and the others', async () => {
    const service = await added(task('a'));
    expect(await service.remove('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: true, running: false });
    expect(actions()).toEqual(['get', 'update', 'get']);
    expect(recordText('a')).toContain('status: removed');
    const view = await service.openSection('ACME', { force: true });
    expect([view.own, view.others]).toEqual([[], []]);
    expect(service.stored('ACME').own).toEqual([]);
  });

  it('sends no update for a task already off, and takes one not found as deleted', async () => {
    const service = await added(task('a', { enabled: false }), task('b'));
    expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: true });
    set();
    expect(await service.remove('ACME', { id: 'b' })).toMatchObject({ ok: true });
    expect(actions().filter((a) => a === 'update')).toEqual([]);
  });

  it('keeps a task still on, or not read back', async () => {
    const service = await added(task('a'));
    on({ update: { fail: true } });
    expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'stillOn' });
    on({ get: { fail: true } });
    // Nothing to compare a change with: none is sent.
    expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'readFailed' });
    expect(rowOf(service, 'a')).toBeDefined();
    expect(readRecords(hq()).tasks[0].status).toBe('on');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('keeps it off the list when the record cannot be written, and writes it at the next reading', async () => {
    const service = await added(task('a'));
    fs.chmodSync(path.dirname(record('a')), 0o500);
    try {
      expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: false });
      expect(service.stored('ACME').own).toEqual([]);
    } finally {
      fs.chmodSync(path.dirname(record('a')), 0o700);
    }
    await again(service);
    expect(recordText('a')).toContain('status: removed');
  });

  it('brings back one switched on again within 30 days, until it is acted on', async () => {
    const service = await added(task('a'));
    await service.remove('ACME', { id: 'a' });
    forget();
    days(29);
    await again(service);
    expect(actions()).toEqual(['get']);
    expect(service.stored('ACME').own).toEqual([]);
    change('a', { enabled: true });
    await again(service);
    expect(rowOf(service, 'a')).toMatchObject({ switchedOn: true, enabled: true, owner: 'mkt' });
    expect(recordText('a')).toContain('status: "on"');
    expect(rowOf(make(), 'a')).toMatchObject({ switchedOn: true });
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(rowOf(service, 'a')).not.toHaveProperty('switchedOn');
  });

  it('reads it too at a reading of the section', async () => {
    const service = await added(task('a'));
    await service.remove('ACME', { id: 'a' });
    change('a', { enabled: true });
    later(60);
    expect((await service.openSection('ACME')).own).toMatchObject([{ id: 'a', switchedOn: true }]);
  });

  it('stops reading it after 30 days, or once it is not found', async () => {
    const service = await added(task('a'), task('b'));
    await service.remove('ACME', { id: 'a' });
    await service.remove('ACME', { id: 'b' });
    forget();
    change('a', { enabled: true });
    set(tasksNow().a as { id: string });
    days(31);
    await again(service);
    expect(actions()).toEqual([]);
    expect([...done().keys()]).toEqual([]);
    const other = await added(task('c'));
    await other.remove('ACME', { id: 'c' });
    set();
    forget();
    await again(other);
    await again(other);
    expect(actions()).toEqual(['get']);
    expect(done().has('c')).toBe(false);
  });
});

describe('ended tasks', () => {
  const ran = { enabled: false, last_run: { started_at: '2027-03-01T12:00:10Z', status: 'succeeded' } };

  it('stay until removed from the list, with no call, and are not read again once final', async () => {
    const service = await added(once('e', '2027-03-01T12:00:00Z'));
    change('e', ran);
    later(120);
    await again(service);
    forget();
    await again(service);
    expect(actions()).toEqual([]);
    expect(rowOf(service, 'e')).toMatchObject({ enabled: false, lastRun: { status: 'succeeded' } });
    expect(await service.dismissEnded('ACME', { id: 'e' })).toEqual({ ok: true, recordSaved: true, running: false });
    expect(recordText('e')).toContain('status: removed');
    await again(service);
    expect(actions()).toEqual([]);
    const view = await service.openSection('ACME');
    expect([view.own, view.others]).toEqual([[], []]);
  });

  it('are the only ones removed this way', async () => {
    const service = await added(task('a', { enabled: false }), once('p', '2027-03-02T08:00:00Z', { enabled: false }));
    days(3);
    await again(service);
    for (const id of ['a', 'p']) expect(await service.dismissEnded('ACME', { id })).toMatchObject({ reason: 'notEnded' });
  });
});

describe('the actions file', () => {
  it('is put aside when it cannot be read', async () => {
    const service = await added(task('a'));
    fs.writeFileSync(actionsFile(data, 'ACME'), '{broken');
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(fs.readFileSync(`${actionsFile(data, 'ACME')}.bad`, 'utf8')).toBe('{broken');
  });
});

describe('delete of a task of no org', () => {
  const OUT = 'trig_outside';
  const NAME = 'Outside report';
  const out = (more: object = {}) => task(OUT, { name: NAME, ...more });
  const BEA: ClaudeAccount = { signedOut: false, email: 'bea@example.com' };
  const press = (service: ScheduledTasks, id = OUT) => service.removeOther('ACME', { id });
  const no = (reason: string) => ({ ok: false, reason, running: false });
  const others = (service: ScheduledTasks) => service.stored('ACME').others?.map((t) => t.id);
  const ids = (service: ScheduledTasks) => service.stored('ACME').own.map((t) => t.id);
  const sent = () => actions().filter((a) => a === 'update');

  /** Every file the app and the hq hold, with its content. */
  function files(): Record<string, string> {
    const found: Record<string, string> = {};
    const walk = (dir: string): void => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const at = path.join(dir, e.name);
        if (e.isDirectory()) walk(at);
        else found[path.relative(tmp, at)] = fs.readFileSync(at, 'utf8');
      }
    };
    walk(data);
    walk(hq());
    return found;
  }

  /** A record of the org that names the task, as written outside the app. */
  const name = (id: string) => fs.writeFileSync(path.join(hq(), 'company', 'scheduled', 'late.md'), recordText('a').replaceAll('task_id: a', `task_id: ${id}`));

  /** The org with its task `a`, and the outside one shown in the list. */
  async function shown(more: object = {}, over: Partial<ScheduledDeps> = {}): Promise<ScheduledTasks> {
    await added(task('a'));
    set(task('a'), out(more));
    const service = make(over);
    await service.openSection('ACME');
    forget();
    return service;
  }

  it('turns it off with exactly this call, reads it back and writes nothing of it', async () => {
    const service = await shown();
    const before = files();
    expect(await press(service)).toEqual({ ok: true, recordSaved: true, running: false });
    expect(calls()).toEqual([{ action: 'get', trigger_id: OUT }, { action: 'update', trigger_id: OUT, body: { enabled: false } }, { action: 'get', trigger_id: OUT }]);
    expect(files()).toEqual(before);
    for (const content of Object.values(before)) for (const word of [OUT, NAME]) expect(content).not.toContain(word);
    expect([ids(service), others(service)]).toEqual([['a'], []]);
    // Off still: a forced reading keeps it out.
    expect((await service.openSection('ACME', { force: true })).others).toEqual([]);
    change(OUT, { enabled: true });
    const view = await service.openSection('ACME', { force: true });
    expect(view.others).toMatchObject([{ id: OUT, enabled: true }]);
    expect(view.own.map((t) => t.id)).toEqual(['a']);
    // Out of the removed ones: off again, it is listed as any other.
    change(OUT, { enabled: false });
    expect((await service.openSection('ACME', { force: true })).others).toMatchObject([{ id: OUT }]);
  });

  it('counts it for another org that names it afterwards', async () => {
    let claimed = false;
    const service = await shown({}, {
      orgs: () => ['ACME', 'OTHER'],
      orgTasks: (o) => (o === 'OTHER' ? { whole: true, refs: claimed ? [{ id: OUT, owner: 'mkt' }] : [] } : orgTasksOf(hq(), DEPTS)),
    });
    expect(await press(service)).toMatchObject({ ok: true });
    claimed = true;
    expect(service.stored('ACME').otherOrgs).toEqual([{ org: 'OTHER', count: 1 }]);
    expect(others(service)).toEqual([]);
  });

  it('sends no update for a task already off, or not found any more', async () => {
    const service = await shown({ enabled: false });
    expect(await press(service)).toMatchObject({ ok: true });
    expect(others(service)).toEqual([]);
    set(task('a'), out());
    await service.openSection('ACME', { force: true });
    set(task('a'));
    expect(await press(service)).toMatchObject({ ok: true });
    expect(others(service)).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it('works in a closed org', async () => {
    const service = await shown({}, { org: () => ({ hq: hq(), closed: true, departments: DEPTS }) });
    expect(await press(service)).toMatchObject({ ok: true });
  });

  it('says a task still on, or not read back', async () => {
    const service = await shown();
    on({ update: { fail: true } });
    expect(await press(service)).toEqual(no('stillOn'));
    expect(others(service)).toEqual([OUT]);
    on({ get: { failAfterUpdate: true } });
    forget();
    expect(await press(service)).toEqual(no('unconfirmed'));
  });

  it('sends no update when the task cannot be read first', async () => {
    const service = await shown();
    on({ get: { fail: true } });
    expect(await press(service)).toEqual(no('readFailed'));
    expect(sent()).toEqual([]);
  });

  it('refuses a task of an org, one of Claude’s own and one the list never showed', async () => {
    await added(task('a'));
    set(task('a'), task('trig_b'), task('trig_sys', { created_kind: 'built_in' }), out());
    const service = make({ orgs: () => ['ACME', 'OTHER'], orgTasks: (o) => (o === 'OTHER' ? { whole: true, refs: [{ id: 'trig_b', owner: 'mkt' }] } : orgTasksOf(hq(), DEPTS)) });
    await service.openSection('ACME');
    forget();
    for (const [id, reason] of [['a', 'inOrg'], ['trig_b', 'inOrg'], ['trig_sys', 'builtIn'], ['trig_unlisted', 'readFailed'], ['not an id', 'readFailed']]) expect(await press(service, id), id).toEqual(no(reason));
    expect(actions()).toEqual([]);
  });

  it('refuses one that only the fresh reading shows as Claude’s own', async () => {
    const service = await shown();
    change(OUT, { created_kind: 'built_in' });
    expect(await press(service)).toEqual(no('builtIn'));
    expect(actions()).toEqual(['get']);
  });

  it('refuses while the record of any org is not read whole', async () => {
    let whole = true;
    const service = await shown({}, { orgs: () => ['ACME', 'OTHER'], orgTasks: (o) => (o === 'OTHER' ? { whole, refs: [] } : orgTasksOf(hq(), DEPTS)) });
    whole = false;
    expect(await press(service)).toEqual(no('orgsUnread'));
    whole = true;
    fs.writeFileSync(path.join(hq(), 'company', 'scheduled', 'half.md'), '---\nschema: scheduled/1\n');
    expect(await press(service)).toEqual(no('orgsUnread'));
    expect(actions()).toEqual([]);
  });

  it('refuses with an account that is not known or changed', async () => {
    let switching = false;
    const service = await shown({}, { account: () => Promise.resolve(switching && actions().includes('get') ? BEA : account) });
    account = { signedOut: false, email: null };
    expect(await press(service)).toEqual(no('account'));
    expect(actions()).toEqual([]);
    account = { signedOut: false, email: 'ada@example.com' };
    await service.openSection('ACME', { force: true });
    forget();
    switching = true;
    expect(await press(service)).toEqual(no('account'));
    expect(actions()).toEqual(['get']);
  });

  it('does nothing with the section off', async () => {
    await shown();
    expect(await press(make({ enabled: false }))).toEqual(no('off'));
    expect(actions()).toEqual([]);
  });

  it('asks the records again right before the update', async () => {
    let written = false;
    const service = await shown({}, {
      account: () => {
        if (!written && actions().includes('get')) {
          written = true;
          name(OUT);
        }
        return Promise.resolve(account);
      },
    });
    expect(await press(service)).toEqual(no('inOrg'));
    expect(actions()).toEqual(['get']);
  });

  it.each(['id', 'enabled', 'name', 'connectors', 'time', 'string'])('denies a call with another %s, which changes nothing', async (alter) => {
    const service = await shown();
    const before = tasksNow();
    on({ update: { alter } });
    expect(await press(service)).toEqual(no('unasked'));
    expect(entries().filter((e) => e.hook === 'deny')).toHaveLength(1);
    expect(tasksNow()).toEqual(before);
  });

  it('denies a second call', async () => {
    const service = await shown();
    on({ update: { second: true } });
    expect(await press(service)).toMatchObject({ ok: true, reason: 'unasked' });
    expect(entries().filter((e) => e.hook === 'deny')).toHaveLength(1);
    expect(tasksNow()[OUT]).toMatchObject({ enabled: false, cron_expression: '0 6 * * *' });
  });
});

describe('withdrawing an approval', () => {
  const withdrawal = 'approval: withdrawn 2027-03-01';
  const front = (id = 'a') => recordText(id).split('---')[1];
  /** A withdrawn task, a day later. */
  async function withdrawn(more: object = {}): Promise<ScheduledTasks> {
    const service = await added(task('a', more));
    expect(await service.withdraw('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: true, running: false });
    days(1);
    forget();
    return service;
  }
  async function summary(service: ScheduledTasks) {
    const read = await service.reapproval('ACME', { id: 'a' });
    if (!read.ok) throw new Error(read.reason);
    forget();
    return read.card;
  }

  it('pauses the task, and only then writes paused and withdrawn, keeping the date of approval', async () => {
    const service = await added(task('a'));
    expect(await detail(service, 'a')).toMatchObject({ canWithdraw: true });
    forget();
    expect(await service.withdraw('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: true, running: false });
    expect(calls()).toEqual([{ action: 'get', trigger_id: 'a' }, { action: 'update', trigger_id: 'a', body: { enabled: false } }, { action: 'get', trigger_id: 'a' }]);
    expect(front()).toContain('status: paused');
    expect(front()).toContain(withdrawal);
    expect(front()).toContain('approved: 2027-03-01');
    expect(readRecords(hq()).tasks[0]).toMatchObject({ withdrawn: '2027-03-01' });
    expect(rowOf(service, 'a')).toMatchObject({ enabled: false, withdrawn: '2027-03-01' });
    expect(rowOf(service, 'a')).not.toHaveProperty('pausedOnClaude');
    const view = await detail(service, 'a');
    expect(view).not.toHaveProperty('canWithdraw');
    expect(view).not.toHaveProperty('edit');
  });

  it('only reads a task that is paused already', async () => {
    const service = await added(task('a', { enabled: false }));
    expect(await service.withdraw('ACME', { id: 'a' })).toMatchObject({ ok: true });
    expect(actions()).toEqual(['get']);
    expect(front()).toContain(withdrawal);
  });

  it('writes nothing when the task is not read back as paused', async () => {
    const service = await added(task('a'));
    const before = recordText('a');
    on({ update: { fail: true } });
    expect(await service.withdraw('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'notChanged' });
    expect(recordText('a')).toBe(before);
    on({ get: { failAfterUpdate: true } });
    forget();
    expect(await service.withdraw('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(recordText('a')).toBe(before);
    expect(rowOf(service, 'a')).not.toHaveProperty('withdrawn');
  });

  it('refuses resume, run, a new time and a change without a new approval, by the record as it is now', async () => {
    const service = await added(task('a', { enabled: false }));
    // Written by someone else, after the list was read.
    fs.writeFileSync(record('a'), recordText('a').replace('approval: added in the app', withdrawal));
    for (const result of [await service.resume('ACME', { id: 'a' }), await service.run('ACME', { id: 'a' }), await service.setTime('ACME', { id: 'a', schedule: daily('08:30'), seen: { cron: '0 6 * * *' } })]) {
      expect(result).toMatchObject({ ok: false, reason: 'withdrawn' });
    }
    expect(await service.saveEdit('ACME', { id: 'a', base: 'b', name: 'N', what: 'W' })).toMatchObject({ ok: false, reason: 'withdrawn' });
    expect(await service.planEdit('ACME', { id: 'a', base: 'b', name: 'N', what: 'W' })).toMatchObject({ ok: false, reason: 'withdrawn' });
    // Turned on outside the app: still not run.
    change('a', { enabled: true });
    expect(await service.run('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'withdrawn' });
    expect(calls()).toEqual([]);
  });

  it('approves again only from the summary: resumed, read back, then recorded', async () => {
    const service = await withdrawn();
    const card = await summary(service);
    expect(card).toMatchObject({ mode: 'resume', owner: 'mkt', what: SECRET, instructions: SECRET, account: 'ada@example.com' });
    expect(front()).toContain(withdrawal);
    expect(await service.reapprove('ACME', { id: 'a', token: card.token })).toEqual({ ok: true, recordSaved: true, running: false });
    expect(calls()).toEqual([{ action: 'get', trigger_id: 'a' }, { action: 'update', trigger_id: 'a', body: { enabled: true } }, { action: 'get', trigger_id: 'a' }]);
    expect(front()).toContain('status: "on"');
    expect(front()).toContain('approval: approved in the app');
    expect(front()).toContain('approved: 2027-03-02');
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')).toMatchObject({ approvedOn: '2027-03-02' });
    expect(rowOf(service, 'a')).toMatchObject({ enabled: true });
    expect(rowOf(service, 'a')).not.toHaveProperty('withdrawn');
  });

  it('keeps the withdrawal when the task is not read back as on', async () => {
    const service = await withdrawn();
    const card = await summary(service);
    const before = recordText('a');
    on({ update: { fail: true } });
    expect(await service.reapprove('ACME', { id: 'a', token: card.token })).toMatchObject({ ok: false, reason: 'notChanged' });
    on({ get: { failAfterUpdate: true } });
    forget();
    expect(await service.reapprove('ACME', { id: 'a', token: card.token })).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(recordText('a')).toBe(before);
  });

  it('sends nothing when the task is not what the summary showed', async () => {
    const service = await withdrawn();
    const card = await summary(service);
    fs.writeFileSync(record('a'), recordText('a').replace('reads: see the instructions', 'reads: Something else'));
    expect(await service.reapprove('ACME', { id: 'a', token: card.token })).toMatchObject({ ok: false, reason: 'changedSince' });
    change('a', said('New text'));
    expect(await service.reapprove('ACME', { id: 'a', token: card.token })).toMatchObject({ ok: false, reason: 'changed' });
    expect(actions()).not.toContain('update');
    expect(front()).toContain(withdrawal);
  });

  it('approves a task turned on outside, and runs it through "Run now"', async () => {
    const service = await withdrawn();
    change('a', { enabled: true });
    const card = await summary(service);
    expect(card.mode).toBe('run');
    // The fake's run starts on its own clock: the outcome is as for any "Run now".
    expect(await service.reapprove('ACME', { id: 'a', token: card.token })).toMatchObject({ reason: 'unconfirmed' });
    expect(actions().filter((x) => x === 'run')).toHaveLength(1);
    expect(actions()).not.toContain('update');
    expect(front()).toContain('approval: approved in the app');
  });

  it('keeps the withdrawal when a change made outside is kept, and turns nothing on', async () => {
    const service = await withdrawn();
    change('a', said('New text'));
    await again(service);
    forget();
    const token = (await detail(service, 'a')).change!.token!;
    expect(await service.keepChange('ACME', { id: 'a', token })).toEqual({ ok: true });
    expect(front()).toContain(withdrawal);
    expect(front()).toContain('approved: 2027-03-01');
    expect(recordText('a')).toContain('New text');
    expect(actions()).not.toContain('update');
    expect(await service.resume('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'withdrawn' });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('counts as withdrawn while the record cannot be written, and saves it later', async () => {
    const service = await added(task('a'));
    const before = recordText('a');
    fs.chmodSync(path.dirname(record('a')), 0o500);
    try {
      expect(await service.withdraw('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: false, running: false });
      expect(recordText('a')).toBe(before);
    } finally {
      fs.chmodSync(path.dirname(record('a')), 0o700);
    }
    // After a restart, and also once it was turned on outside.
    const restarted = make();
    expect(rowOf(restarted, 'a')).toMatchObject({ withdrawn: '2027-03-01', notSaved: true });
    expect(await restarted.resume('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'withdrawn' });
    expect(await restarted.saveTask('ACME', { id: 'a' })).toBe(true);
    expect(front()).toContain(withdrawal);
    expect(front()).toContain('status: paused');
    expect(done().get('a')?.unsaved).toBeUndefined();
  });
});
