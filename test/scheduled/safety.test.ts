// Before release without a live test: what the app does when what it assumes of Claude is false. All data is invented.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { actionsFile, readActions } from '../../src/main/scheduled/actions-store';
import { approvedFile, readApprovals } from '../../src/main/scheduled/approved';
import { changedMore, compare } from '../../src/main/scheduled/compare';
import { orgTasksOf, readRecords } from '../../src/main/scheduled/record';
import { ScheduledTasks, type ScheduledDeps } from '../../src/main/scheduled/service';
import type { ClaudeAccount } from '../../src/main/skills/account';
import type { ScheduledOwnTask } from '../../src/shared/scheduled';
import type { ScheduleForm } from '../../src/shared/scheduled-form';
import { HOOK } from './hook-script';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-scheduled.mjs');
const SECRET = 'INSTRUCTION-TEXT-ONLY-IN-THE-TASK';
const DEPTS = [{ id: 'mkt', agent: 'mia' }];
const said = (content: string) => ({ job_config: { ccr: { events: [{ data: { message: { content } } }] } } });
/** 07:00 in Rome, written in UTC. */
const task = (id: string, more: object = {}) => ({ id, name: `Task ${id}`, enabled: true, cron_expression: '0 6 * * *', next_run_at: '2027-03-02T06:00:00Z', mcp_connections: [], ...said(SECRET), ...more });
const daily = (at: string): ScheduleForm => ({ kind: 'daily', at });

let tmp: string;
let data: string;
let callLog: string;
let script: string;
let cloud: string;
let broker: PermissionBroker;
let time: Date;
let account: ClaudeAccount;
const zone = process.env.TZ;

const hq = () => path.join(tmp, 'hq');
const later = (minutes: number) => void (time = new Date(time.getTime() + minutes * 60_000));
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
  return new ScheduledTasks({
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
      return spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: script, FAKE_DATA: cloud } });
    },
    tmpRoot: path.join(tmp, 'tmpbase'),
    timeoutMs: 15_000,
    now: () => time,
    ...over,
  });
}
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
  account = { signedOut: false, email: 'ada@example.com' };
  time = new Date('2027-03-01T10:00:00Z');
  on({});
});
afterEach(async () => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  await broker.stop();
  // Started processes may run with their cwd in tmp: Windows frees the folder a moment after they exit (EBUSY), so retry.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const service = () => added(task('a'));
const hooksDenied = () => entries().filter((e) => e.hook === 'deny');
const paused = () => added(task('a', { enabled: false }));
const kept = () => ({ record: recordText('a'), approval: readApprovals(approvedFile(data, 'ACME')).get('a') });

describe('the hook, when no permission is asked', () => {
  it.each(['id', 'enabled', 'name', 'key', 'create'])('never applies a call altered in %s', async (alter) => {
    const s = await service();
    set(task('a'), task('other'));
    const before = tasksNow();
    on({ update: { noAsk: true, alter } });
    expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'unasked' });
    expect(tasksNow()).toEqual(before);
    expect(hooksDenied()).toHaveLength(1);
  });

  it('applies the right call, and a second one never', async () => {
    const s = await service();
    on({ update: { noAsk: true } });
    expect(await s.pause('ACME', { id: 'a' })).toEqual({ ok: true, recordSaved: true, running: false });
    expect(tasksNow().a.enabled).toBe(false);
    expect(hooksDenied()).toHaveLength(0);
    on({ update: { noAsk: true, second: true } });
    expect(await s.resume('ACME', { id: 'a' })).toMatchObject({ ok: true, reason: 'unasked' });
    expect(tasksNow().a).toMatchObject({ enabled: true, cron_expression: '0 6 * * *' });
    expect(hooksDenied()).toHaveLength(1);
  });

  it('starts one run, never another id', async () => {
    await service();
    const s = make({ wait: () => Promise.resolve() });
    on({ run: { noAsk: true, alter: 'id' } });
    set(task('a'), task('other'));
    expect(await s.run('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'unasked' });
    expect(JSON.parse(fs.readFileSync(cloud, 'utf8')).runs).toBeUndefined();
  });

  it.each(['missing', 'crash'])('lets nothing out with a %s hook, asked or not', async (hook) => {
    const s = await service();
    for (const noAsk of [true, false]) {
      forget();
      on({ update: { noAsk, hook } });
      expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'notChanged' });
      expect(tasksNow().a.enabled).toBe(true);
      expect(readRecords(hq()).tasks[0].status).toBe('on');
    }
  });

  it('refuses at the permission gate when no hook ran at all', async () => {
    const s = await service();
    on({ update: { hook: 'ignored' } });
    expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'notChanged' });
    expect(tasksNow().a.enabled).toBe(true);
  });

  it('cannot stop a wrong call with no hook and no question, and says so', async () => {
    const s = await service();
    set(task('a'), task('other'));
    on({ update: { hook: 'ignored', noAsk: true, alter: 'id' } });
    expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'unasked' });
    expect(tasksNow().other.enabled).toBe(false);
  });
});

describe('the built hook, run by node', () => {
  const run = (input: unknown, call: object, marker: string) =>
    spawnSync(process.execPath, [HOOK, JSON.stringify(call), marker], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  const call = { action: 'update', id: 'a', body: { enabled: false } };
  const asked = { tool_name: 'RemoteTrigger', tool_input: { action: 'update', trigger_id: 'a', body: { enabled: false } } };

  it('says nothing for the asked call, once, and never says allow', () => {
    const marker = path.join(tmp, 'marker');
    expect(run({ tool_name: 'ToolSearch', tool_input: {} }, call, marker)).toMatchObject({ status: 0, stdout: '' });
    expect(fs.existsSync(marker)).toBe(false);
    expect(run(asked, call, marker)).toMatchObject({ status: 0, stdout: '' });
    expect(fs.existsSync(marker)).toBe(true);
    expect(JSON.parse(run(asked, call, marker).stdout).hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
  });

  it('lets the permission prompt tool through, saying nothing and leaving no marker', () => {
    const marker = path.join(tmp, 'marker');
    expect(run({ tool_name: 'mcp__coa__permission_prompt', tool_input: {} }, call, marker)).toMatchObject({ status: 0, stdout: '' });
    expect(fs.existsSync(marker)).toBe(false);
    expect(run({ tool_name: 'mcp__coa__other', tool_input: {} }, call, marker).stdout).toContain('"permissionDecision":"deny"');
  });

  it('denies everything else', () => {
    for (const input of [{ ...asked, tool_name: 'Bash' }, { ...asked, tool_input: { ...asked.tool_input, name: 'x' } }, 'not json', '']) {
      const r = run(input, call, path.join(tmp, 'none'));
      expect(r.status, JSON.stringify(input)).toBe(0);
      expect(r.stdout).toContain('"permissionDecision":"deny"');
    }
    expect(fs.existsSync(path.join(tmp, 'none'))).toBe(false);
  });
});

describe('an update that changes more than asked', () => {
  const lost = { job_config: said('Other text').job_config };
  it.each([
    ['instructions', lost],
    ['name', { name: 'Renamed' }],
    ['connectors', { mcp_connections: [{ name: 'mail' }] }],
    ['the time', { cron_expression: '0 8 * * *' }],
  ])('says so when a pause also changes %s, keeps the record true and sends no other update', async (_what, also) => {
    const s = await service();
    on({ update: { also } });
    expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: true, reason: 'altered' });
    expect(readRecords(hq()).tasks[0].status).toBe('paused');
    expect(actions().filter((x) => x === 'update')).toHaveLength(1);
  });

  const source = (url: string) => ({ git_repository: { url } });
  const full = () => task('a', { mcp_connections: [{ name: 'mail', url: 'https://mail.example.com/mcp' }], job_config: { ccr: { ...said(SECRET).job_config.ccr, session_context: { sources: [source('https://github.com/acme/site')] } } } });
  const updates = () => actions().filter((x) => x === 'update');

  it.each([
    ['instructions', ['job_config']],
    ['connectors', ['mcp_connections']],
    ['name', ['name']],
    ['the time', ['cron_expression']],
  ])('says so when a pause loses %s and sends no other update', async (_what, drop) => {
    const s = await added(full());
    on({ update: { drop } });
    expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: true, reason: 'altered' });
    expect(readRecords(hq()).tasks[0].status).toBe('paused');
    expect(updates()).toHaveLength(1);
  });

  // The update taken as the whole task: only the id and the asked field stay.
  const all = ['name', 'mcp_connections', 'job_config', 'next_run_at'];
  it.each<[string, string[], (s: ScheduledTasks) => Promise<unknown>]>([
    ['pause', [...all, 'cron_expression'], (s) => s.pause('ACME', { id: 'a' })],
    ['new time', [...all, 'enabled'], (s) => s.setTime('ACME', { id: 'a', schedule: daily('07:30'), seen: { cron: '0 6 * * *' } })],
    ['delete', [...all, 'cron_expression'], (s) => s.remove('ACME', { id: 'a' })],
  ])('says so when a %s replaces the whole task and sends no other update', async (_what, drop, act) => {
    const s = await added(full());
    on({ update: { drop, next: '2027-03-02T06:30:00Z' } });
    expect(await act(s)).toMatchObject({ reason: 'altered' });
    expect(Object.keys(tasksNow().a).filter((k) => k !== 'next_run_at')).toHaveLength(2);
    await again(s);
    expect(updates()).toHaveLength(1);
  });

  it('counts a fact that appears or vanishes, and not a time that cannot be parsed both times', () => {
    const facts = { id: 'a', name: 'n', instructionsHash: 'h', connectors: [], repositories: ['r'], enabled: true, cron: '0 6 * * *' };
    const body = { enabled: false };
    for (const key of ['name', 'instructionsHash', 'connectors', 'repositories', 'cron'] as const) {
      const { [key]: _gone, ...less } = facts;
      expect(changedMore(facts, less, body), key).toBe(true);
      expect(changedMore(less, facts, body), key).toBe(true);
    }
    const { enabled: _enabled, ...unsaid } = facts;
    expect(changedMore(facts, unsaid, { cron_expression: '0 7 * * *' })).toBe(true);
    expect(changedMore({ ...facts, once: 'soon' }, { ...facts, once: 'soon' }, body)).toBe(false);
    expect(changedMore(facts, { ...facts, enabled: false }, body)).toBe(false);
  });

  it('does not count next run and last run', async () => {
    const s = await service();
    on({ update: { also: { next_run_at: '2027-03-09T06:00:00Z', last_run: { started_at: '2027-03-01T06:00:00Z', status: 'succeeded' } } } });
    expect(await s.pause('ACME', { id: 'a' })).not.toHaveProperty('reason');
  });

  it('says so when a resume also changes the time', async () => {
    const s = await paused();
    on({ update: { also: { cron_expression: '0 8 * * *' } } });
    expect(await s.resume('ACME', { id: 'a' })).toMatchObject({ ok: true, reason: 'altered' });
  });

  it('says so when a new time switches a paused task on, and records it as on', async () => {
    const s = await paused();
    await s.openSection('ACME');
    set(task('a', { enabled: false }), task('z'));
    await s.openSection('ACME', { force: true });
    on({ update: { also: { enabled: true }, next: '2027-03-02T06:30:00Z' } });
    expect(await s.setTime('ACME', { id: 'a', schedule: daily('07:30'), seen: { cron: '0 6 * * *' } })).toMatchObject({ ok: true, reason: 'altered' });
    expect(readRecords(hq()).tasks[0].status).toBe('on');
  });

  it('takes a deleted task off the list and still says it', async () => {
    const s = await service();
    on({ update: { also: { name: 'Renamed' } } });
    expect(await s.remove('ACME', { id: 'a' })).toMatchObject({ ok: true, reason: 'altered' });
    expect(rowOf(s, 'a')).toBeUndefined();
  });
});

describe('the zone of a saved time', () => {
  const move = async () => {
    const s = await service();
    on({ get: { failAfterUpdate: true }, update: { next: '2027-03-02T07:30:00Z' } });
    expect(await s.setTime('ACME', { id: 'a', schedule: daily('08:30'), seen: { cron: '0 6 * * *' } })).toMatchObject({ ok: false, reason: 'unconfirmed' });
    on({});
    return s;
  };

  it('is kept with the pending time, and a next run at another hour is never approved', async () => {
    const s = await move();
    expect(done().get('a')?.time).toEqual({ cron: '30 7 * * *', zone: 'utc' });
    // 07:30 local, not UTC: an hour earlier than was asked.
    change('a', { next_run_at: '2027-03-02T06:30:00Z' });
    await again(s);
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')?.cron).toBe('0 6 * * *');
    expect(done().get('a')?.time).toBeUndefined();
    expect(await detail(s, 'a')).toMatchObject({ matches: false, change: { when: {} } });
  });

  it('is approved when the next run is the one meant', async () => {
    const s = await move();
    await again(s);
    expect(readApprovals(approvedFile(data, 'ACME')).get('a')?.cron).toBe('30 7 * * *');
  });

  it('is read the stricter way for an entry with no zone, also by compare', () => {
    const approval = { cron: '0 6 * * *', instructionsHash: 'h' } as never;
    const at = (nextRun: string) => ({ id: 'a', instructionsHash: 'h', cron: '30 7 * * *', enabled: true, nextRun });
    const texts = { now: null, approved: null };
    for (const next of ['2027-03-02T07:30:00Z', '2027-03-02T06:30:00Z']) expect(compare(approval, undefined, at(next), texts, { cron: '30 7 * * *' }).matches).toBe(false);
    expect(compare(approval, undefined, at('2027-03-02T07:30:00Z'), texts, { cron: '30 7 * * *', zone: 'utc' }).matches).toBe(true);
    expect(compare(approval, undefined, at('2027-03-02T06:30:00Z'), texts, { cron: '30 7 * * *', zone: 'utc' }).matches).toBe(false);
  });
});

describe('repositories in compare', () => {
  const now = { id: 'a', instructionsHash: 'h' };
  const texts = { now: null, approved: null };
  const approval = { instructionsHash: 'h' } as never;

  it('takes one given now as a change when the approval has no list', () => {
    expect(compare(approval, undefined, { ...now, repositories: ['example/notes'] }, texts)).toEqual({ matches: false, change: { repositories: { now: ['example/notes'], approved: [] } } });
    for (const repositories of [[], undefined]) expect(compare(approval, undefined, { ...now, repositories }, texts)).toEqual({ matches: true });
  });
});

describe('connector addresses in compare', () => {
  const approval = { instructionsHash: 'h', connectors: ['mail'], connectorsHash: 'a' } as never;
  const now = { id: 'a', instructionsHash: 'h', connectors: ['mail'] };
  const texts = { now: null, approved: null };

  it('cannot compare a reading with no fingerprint against an approval with one', () => {
    expect(compare(approval, undefined, now, texts)).toEqual({ matches: null });
    expect(compare(approval, undefined, { ...now, connectorsHash: 'a' }, texts).matches).toBe(true);
    expect(compare({ instructionsHash: 'h', connectors: ['mail'] } as never, undefined, now, texts).matches).toBe(true);
  });
});

describe('an update that answers OK and changes nothing', () => {
  const cases: [string, () => Promise<ScheduledTasks>, (s: ScheduledTasks) => Promise<unknown>, string][] = [
    ['pause', service, (s) => s.pause('ACME', { id: 'a' }), 'notChanged'],
    ['resume', paused, (s) => s.resume('ACME', { id: 'a' }), 'notChanged'],
    ['new time', service, (s) => s.setTime('ACME', { id: 'a', schedule: daily('08:30'), seen: { cron: '0 6 * * *' } }), 'notChanged'],
    ['delete', service, (s) => s.remove('ACME', { id: 'a' }), 'stillOn'],
  ];
  it.each(cases)('%s: not done, and record and approval as they were', async (_name, start, act, reason) => {
    const s = await start();
    const before = kept();
    on({ update: { ignore: true } });
    expect(await act(s)).toMatchObject({ ok: false, reason });
    expect(kept()).toEqual(before);
    expect(rowOf(s, 'a')).toBeDefined();
  });
});

const ok = (value: unknown) => `HTTP 200\n${JSON.stringify(value)}`;
const SHAPES: [string, string][] = [
  ['another wrapper', ok({ result: { items: [task('a', { enabled: false })] } })],
  ['renamed fields', ok({ data: [{ task_id: 'a', is_enabled: false }] })],
  ['HTML', '<html><body>404 Not Found</body></html>'],
  ['an empty body', ''],
  ['an error object', ok({ error: { type: 'overloaded_error', message: 'try later' } })],
  ['an error object beside an empty list', ok({ type: 'error', data: [] })],
];

describe('an answer of another shape', () => {
  it.each(SHAPES)('%s for the list: no empty list, nothing gone, the record as it was', async (_name, result) => {
    const s = await service();
    const before = recordText('a');
    on({ list: { result }, get: { result } });
    const view = await s.openSection('ACME', { force: true });
    expect(view.reason).not.toBeNull();
    expect(view.others).toBeNull();
    expect(view.gone).toEqual([]);
    expect(view.own).toHaveLength(1);
    expect(recordText('a')).toBe(before);
  });

  it.each(SHAPES)('%s for the reading before: no change is sent', async (_name, result) => {
    const s = await service();
    const before = kept();
    on({ get: { result } });
    expect(await s.pause('ACME', { id: 'a' })).toMatchObject({ ok: false, reason: 'readFailed' });
    expect(await s.remove('ACME', { id: 'a' })).toMatchObject({ ok: false });
    expect(actions()).not.toContain('update');
    expect(kept()).toEqual(before);
  });

  const shapes: [string, object][] = [
    ['enabled missing', { enabled: undefined }],
    ['enabled as a string', { enabled: 'false' }],
  ];
  it.each([...SHAPES.map(([n, r]) => [n, r] as const), ...shapes.map(([n, more]) => [n, ok(task('a', more))] as const)])(
    '%s for the reading back: a pause, resume or delete is not said done',
    async (_name, afterUpdate) => {
      for (const [start, act] of [
        [service, (s: ScheduledTasks) => s.pause('ACME', { id: 'a' })],
        [paused, (s: ScheduledTasks) => s.resume('ACME', { id: 'a' })],
        [service, (s: ScheduledTasks) => s.remove('ACME', { id: 'a' })],
      ] as const) {
        fs.rmSync(hq(), { recursive: true, force: true });
        fs.rmSync(data, { recursive: true, force: true });
        fs.mkdirSync(hq());
        forget();
        on({});
        const s = await start();
        const before = recordText('a');
        on({ get: { afterUpdate } });
        expect(await act(s)).toMatchObject({ ok: false });
        expect(recordText('a')).toBe(before);
      }
    },
  );

  it('a task that does not say whether it is on is not added', async () => {
    set(task('a', { enabled: undefined }));
    expect(await make().readForAdd('ACME', { id: 'a' })).toEqual({ kind: 'refused', error: 'readFailed' });
  });

  it.each([
    ['no last_run', undefined],
    ['an unknown run word', { started_at: '2027-03-01T12:00:00Z', status: 'rejected_by_quota' }],
    ['a run date with no zone', { started_at: '2027-03-01T12:00:00', status: 'running' }],
  ])('%s after "Run now": not said started', async (_name, last_run) => {
    await service();
    const s = make({ wait: () => Promise.resolve() });
    // The reading before has no run; the ones after the `run` show `last_run`.
    on({ run: { never: true, shows: last_run } });
    expect(await s.run('ACME', { id: 'a' })).not.toMatchObject({ ok: true });
    expect(actions()).toContain('run');
  });
});

describe('a list that goes on and cannot be followed', () => {
  const page = (more: object) => ok({ data: [task('z')], ...more });
  it.each([
    ['a cursor that repeats', page({ next_cursor: 'c1' })],
    ['a cursor with a space', page({ next_cursor: 'a b' })],
    ['a cursor that is a number', page({ next_cursor: 12 })],
    ['more with no cursor', page({ has_more: true })],
    ['more with nothing on the page', ok({ data: [], has_more: true })],
  ])('%s: said incomplete, own tasks read by id, nothing gone', async (_name, result) => {
    const s = await service();
    on({ list: { result } });
    const view = await s.openSection('ACME', { force: true });
    expect(view.reason).toBe('morePages');
    expect(view.gone).toEqual([]);
    expect(view.own).toMatchObject([{ id: 'a', enabled: true }]);
    expect(calls()).toContainEqual({ action: 'get', trigger_id: 'a' });
  });
});
