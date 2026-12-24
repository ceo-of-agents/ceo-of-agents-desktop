// "Run now" in main: the exact call, who it is offered for, at most one run per press, and that only a reading says it
// started. The runs really started are counted by the fake. All data is invented.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { RUN_PENDING_MS, RUN_READS, RUN_READ_WAIT_MS } from '../../src/main/scheduled/act';
import { actionsFile, putAction, readActions } from '../../src/main/scheduled/actions-store';
import { orgTasksOf } from '../../src/main/scheduled/record';
import { fingerprint } from '../../src/main/scheduled/store';
import { callInput, isAskedCall, type ScheduledCall } from '../../src/main/scheduled/run';
import { ScheduledTasks, type ScheduledDeps } from '../../src/main/scheduled/service';
import type { ClaudeAccount } from '../../src/main/skills/account';
import { laterRunsMissing } from '../../src/renderer/scheduled-logic';
import { HOOK } from './hook-script';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-scheduled.mjs');
const DEPTS = [{ id: 'mkt', agent: 'mia' }];
const said = (content: string) => ({ job_config: { ccr: { events: [{ data: { message: { content } } }] } } });
const ran = (day: number, status: string) => ({ started_at: `2027-03-0${day}T06:00:00Z`, status, url: 'https://claude.ai/code/session_1' });
const task = (more: object = {}) => ({ id: 'a', name: 'Task a', enabled: true, cron_expression: '0 6 * * *', next_run_at: '2027-03-02T06:00:00Z', mcp_connections: [], ...said('Do it'), ...more });
const once = (more: object = {}) => task({ cron_expression: undefined, run_once_at: '2027-03-09T08:00:00Z', next_run_at: '2027-03-09T08:00:00Z', ...more });

let tmp: string;
let data: string;
let callLog: string;
let script: string;
let cloud: string;
let broker: PermissionBroker;
let time: Date;
let account: ClaudeAccount;
let waits: number[];

const hq = () => path.join(tmp, 'hq');
const later = (ms: number) => void (time = new Date(time.getTime() + ms));
type Entry = { argv?: string[]; prompt?: string; hook?: string; decision?: string };
const entries = (): Entry[] => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : []);
const calls = () => entries().filter((e) => e.argv).map((e) => JSON.parse(e.prompt!.split('\n').find((l) => l.startsWith('{'))!) as Record<string, unknown>);
const actions = () => calls().map((c) => c.action);
const cloudNow = () => JSON.parse(fs.readFileSync(cloud, 'utf8')) as { tasks: Record<string, object>; runs?: unknown[] };
const change = (more: object) => fs.writeFileSync(cloud, JSON.stringify({ ...cloudNow(), tasks: { a: { ...cloudNow().tasks.a, ...more } } }));
/** The runs really started. */
const started = () => cloudNow().runs?.length ?? 0;
const on = (behaviour: object) => fs.writeFileSync(script, JSON.stringify({ runs: [{}], on: behaviour }));
const ATTEMPT = { id: 'a', slug: 'task-a', owner: 'mkt', account: fingerprint('ada@example.com') };
const did = () => readActions(actionsFile(data, 'ACME')).get('a');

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
    spawn: () => (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: script, FAKE_DATA: cloud, FAKE_NOW: time.toISOString() } }),
    tmpRoot: path.join(tmp, 'tmpbase'),
    timeoutMs: 15_000,
    now: () => time,
    wait: (ms) => Promise.resolve(void waits.push(ms)),
    ...over,
  });
}

/** The task added through the app: a record and an approval. */
async function added(first: object = task()): Promise<ScheduledTasks> {
  fs.writeFileSync(cloud, JSON.stringify({ tasks: { a: first } }));
  const service = make();
  const read = await service.readForAdd('ACME', { id: 'a' });
  if (read.kind !== 'card') throw new Error(read.kind);
  expect(await service.add('ACME', { id: 'a', token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
  fs.rmSync(callLog, { force: true });
  return service;
}
const run = (service: ScheduledTasks, seenRunning?: string) => service.run('ACME', { id: 'a', ...(seenRunning === undefined ? {} : { seenRunning }) });
const row = (service: ScheduledTasks) => service.stored('ACME').own[0];
/** A short process time: the fake never answers. */
const quick = (over: Partial<ScheduledDeps> = {}) => make({ timeoutMs: 1_500, ...over });

// Every change starts several processes (the fake and the hook): slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-run-'));
  [data, callLog, script, cloud] = ['data', 'calls.jsonl', 'script.json', 'cloud.json'].map((n) => path.join(tmp, n));
  fs.mkdirSync(hq());
  fs.mkdirSync(path.join(tmp, 'tmpbase'));
  broker = new PermissionBroker();
  await broker.start(defaultSocketPath());
  account = { signedOut: false, email: 'ada@example.com' };
  time = new Date('2027-03-01T10:00:00Z');
  waits = [];
  on({});
});
afterEach(async () => {
  await broker.stop();
  // Started processes may run with their cwd in tmp: Windows frees the folder a moment after they exit (EBUSY), so retry.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('rule 1: the exact call', () => {
  const call: ScheduledCall = { action: 'run', id: 'a' };

  it('is the action and the id, with no body and no other key', () => {
    expect(callInput(call)).toStrictEqual({ action: 'run', trigger_id: 'a' });
    expect(isAskedCall({ action: 'run', trigger_id: 'a' }, call)).toBe(true);
    for (const bad of [{ body: {} }, { body: '{}' }, { body: null }, { body: undefined }, { body: { enabled: true } }, { name: 'x' }, { trigger_id: 'b' }, { action: 'update' }])
      expect(isAskedCall({ action: 'run', trigger_id: 'a', ...bad }, call), JSON.stringify(bad)).toBe(false);
  });

  it('is sent as that, once', async () => {
    const service = await added();
    expect(await run(service)).toEqual({ ok: true, recordSaved: true, running: true });
    expect(calls()).toStrictEqual([{ action: 'get', trigger_id: 'a' }, { action: 'run', trigger_id: 'a' }, { action: 'get', trigger_id: 'a' }]);
    expect(started()).toBe(1);
  });

  it.each(['id', 'body', 'key'])('denies a call with another %s: nothing starts', async (alter) => {
    const service = await added();
    on({ run: { alter } });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unasked' });
    expect(entries().filter((e) => e.hook === 'deny')).toHaveLength(1);
    expect(started()).toBe(0);
  });

  it('allows one run only, and a second call stops the process', async () => {
    const service = await added();
    on({ run: { second: true } });
    expect(await run(service)).toMatchObject({ ok: true, reason: 'unasked' });
    expect(entries().filter((e) => e.decision).map((e) => e.decision)).toEqual(['allow', 'allow', 'allow']);
    expect(entries().filter((e) => e.hook === 'deny')).toHaveLength(1);
    expect(started()).toBe(1);
  });
});

describe('an old attempt that a reading explains', () => {
  it('answers started and sends nothing; the press after it may send', async () => {
    await added();
    const service = quick();
    on({ run: { silent: true } });
    putAction(actionsFile(data, 'ACME'), 'a', { ...ATTEMPT, run: { at: time.toISOString() } });
    later(RUN_PENDING_MS + 60_000);
    change({ last_run: { started_at: new Date(time.getTime() - 60_000).toISOString(), status: 'succeeded' } });
    expect(await run(service)).toMatchObject({ ok: true });
    expect(actions()).toEqual(['get']);
    on({});
    expect(await run(service)).toMatchObject({ ok: true });
    expect(actions().filter((a) => a === 'run')).toHaveLength(1);
  });
});

describe('rule 2: who it is for', () => {
  it('is offered for a repeating task that is on and as approved', async () => {
    const service = await added();
    expect(row(service).canRun).toBe(true);
  });

  const cases: [string, string, () => Promise<ScheduledTasks>][] = [
    ['a one-time task', 'oneTime', () => added(once())],
    ['an ended one', 'ended', async () => (await added(once()), change({ last_run: ran(1, 'succeeded') }), make())],
    ['a paused one', 'paused', async () => (await added(), change({ enabled: false }), make())],
    ['a changed one', 'changed', async () => (await added(), change(said('Do something else')), make())],
    ['one that cannot be compared', 'notComparable', async () => (await added(), change({ job_config: {} }), make())],
    ['one of Claude’s own', 'builtIn', async () => (await added(), change({ created_kind: 'built_in' }), make())],
    ['one deleted and on again', 'switchedOn', async () => (await added(), putAction(actionsFile(data, 'ACME'), 'a', { ...did(), id: 'a', slug: 'task-a', owner: 'mkt', account: 'f'.repeat(64), switchedOn: time.toISOString() }), make())],
    ['a closed org', 'closedOrg', async () => (await added(), make({ org: () => ({ hq: hq(), closed: true, departments: DEPTS }) }))],
    ['another account', 'otherAccount', async () => (await added(), (account = { signedOut: false, email: 'bob@example.com' }), make())],
    ['nobody signed in', 'account', async () => (await added(), (account = { signedOut: true, email: null }), make())],
  ];
  it.each(cases)('refuses %s from the fresh reading, sending nothing', async (_name, reason, prepare) => {
    const service = await prepare();
    expect(await run(service)).toMatchObject({ ok: false, reason });
    expect(actions()).not.toContain('run');
    expect(row(service)?.canRun).toBeUndefined();
    expect(did()?.run).toBeUndefined();
  });
});

describe('rule 3: at most one run per press', () => {
  it('writes the attempt down before the call, with the newest run known', async () => {
    await added(task({ last_run: ran(1, 'succeeded') }));
    const atSpawn: unknown[] = [];
    const service = make({
      spawn: () => (cmd, args, opts) => {
        atSpawn.push(did()?.run);
        return spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: script, FAKE_DATA: cloud, FAKE_NOW: time.toISOString() } });
      },
    });
    on({ run: { never: true } });
    await run(service);
    const attempt = { at: '2027-03-01T10:00:00.000Z', before: '2027-03-01T06:00:00Z' };
    // The first process is the reading; the second is the run.
    expect(atSpawn.slice(0, 2)).toEqual([undefined, attempt]);
    expect(did()?.run).toEqual(attempt);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('sends nothing when the attempt cannot be written', async () => {
    await added();
    const folder = path.dirname(actionsFile(data, 'ACME'));
    // The kept rows are written first, in the same folder, so it closes only after the reading.
    const locked = make({ now: () => (actions().includes('get') && fs.chmodSync(folder, 0o500), time) });
    try {
      expect(await run(locked)).toMatchObject({ ok: false, reason: 'writeFailed' });
    } finally {
      fs.chmodSync(folder, 0o700);
    }
    expect(actions()).toEqual(['get']);
    expect(started()).toBe(0);
  });

  it('two presses at once make one call', async () => {
    const service = await added();
    const [first, second] = await Promise.all([run(service), run(service)]);
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(actions().filter((a) => a === 'run')).toHaveLength(1);
    expect(started()).toBe(1);
  });

  it.each([
    ['a timeout after the gate allowed it', { thenHang: true, never: true }],
    ['a run that never shows', { never: true }],
    ['an error that may have started it', { fail: true }],
  ])('after %s a new press within 10 minutes only reads, also after a restart', async (_name, behaviour) => {
    await added();
    on({ run: behaviour });
    const service = quick();
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(actions().filter((a) => a === 'run')).toHaveLength(1);
    const count = started();
    fs.rmSync(callLog);
    on({});
    later(RUN_PENDING_MS - 1_000);
    for (const press of [service, make()]) expect(await run(press)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(actions()).toEqual(['get', 'get']);
    expect(started()).toBe(count);
    later(1_000);
    expect(await run(make())).toMatchObject({ ok: true });
    expect(started()).toBe(count + 1);
  });

  it('answers started when the new press finds the earlier run', async () => {
    const service = await added();
    on({ run: { afterReads: RUN_READS + 1 } });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(await run(make())).toMatchObject({ ok: true });
    expect(started()).toBe(1);
    expect(did()).toMatchObject({ ran: '2027-03-01T10:00:00.000Z' });
    expect(did()?.run).toBeUndefined();
  });
});

describe('rule 4: only a reading says it started', () => {
  it('goes by the reading, whatever the run answered', async () => {
    const service = await added();
    on({ run: { applyThenFail: true } });
    expect(await run(service)).toMatchObject({ ok: true });
  });

  it('a run that started and then hung is found', async () => {
    await added();
    on({ run: { thenHang: true } });
    expect(await run(quick())).toMatchObject({ ok: true });
    expect(started()).toBe(1);
  });

  it('reads up to three times with a wait between, and stops at the first that shows it', async () => {
    const service = await added();
    on({ run: { afterReads: 2 } });
    expect(await run(service)).toMatchObject({ ok: true });
    expect(actions()).toEqual(['get', 'run', 'get', 'get']);
    expect(waits).toEqual([RUN_READ_WAIT_MS]);
  });

  it('gives up after the last read', async () => {
    const service = await added();
    on({ run: { never: true } });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(actions()).toEqual(['get', 'run', ...Array<string>(RUN_READS).fill('get')]);
  });

  it('does not take an older run, or one from before the clock allowance, for its own', async () => {
    const service = await added(task({ last_run: ran(1, 'succeeded') }));
    on({ run: { at: '2027-03-01T09:57:59Z', status: 'succeeded' } });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    later(RUN_PENDING_MS);
    on({ run: { at: new Date(time.getTime() - 2 * 60_000).toISOString() } });
    expect(await run(service)).toMatchObject({ ok: true });
  });

  it.each([
    ['the process never starts', { spawn: () => () => { throw new Error('no'); } }],
    ['there is no claude', { claudePath: () => null }],
  ] as [string, Partial<Pick<ScheduledDeps, 'spawn' | 'claudePath'>>][])('says it did not start when %s, and keeps no attempt', async (_name, over) => {
    await added();
    // The reading before the run works; the run itself cannot.
    const { deps } = make() as unknown as { deps: ScheduledDeps };
    const service = make({
      spawn: (org) => (did()?.run && over.spawn ? over.spawn(org) : deps.spawn(org)),
      claudePath: () => (did()?.run && over.claudePath ? over.claudePath() : deps.claudePath()),
    });
    expect(await run(service)).toEqual({ ok: false, reason: 'notStarted', running: false });
    expect(did()).toBeUndefined();
    expect(started()).toBe(0);
  });

  it.each(['hang', 'crash', 'noCall', 'signedOut'])('says it did not start on a %s before any call', async (mode) => {
    await added();
    on({ run: { mode } });
    expect(await run(quick())).toMatchObject({ ok: false, reason: 'notStarted' });
    expect(did()).toBeUndefined();
    expect(started()).toBe(0);
  });

  it('concludes nothing when the account changes meanwhile', async () => {
    await added();
    const service = make({ account: () => Promise.resolve(did()?.run ? { signedOut: false, email: 'bob@example.com' } : account) });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'account' });
    expect(did()?.run).toBeDefined();
    expect(did()?.ran).toBeUndefined();
  });
});

describe('rule 5: a later reading', () => {
  const pending = async () => {
    const service = await added();
    on({ run: { never: true } });
    await run(service);
    on({});
    return service;
  };

  it('settles the attempt it explains', async () => {
    const service = await pending();
    change({ last_run: { started_at: '2027-03-01T10:00:05Z', status: 'succeeded' } });
    later(60_000);
    await service.openOrg('ACME');
    expect(did()).toMatchObject({ ran: '2027-03-01T10:00:05Z' });
    expect(did()?.run).toBeUndefined();
  });

  it('keeps a young one and drops one older than 10 minutes', async () => {
    const service = await pending();
    later(RUN_PENDING_MS - 1_000);
    await service.openOrg('ACME');
    expect(did()?.run).toBeDefined();
    later(1_000);
    await service.openOrg('ACME');
    expect(did()).toBeUndefined();
  });
});

describe('a press made while the screen says that pressing only checks', () => {
  const onlyCheck = (service: ScheduledTasks) => service.run('ACME', { id: 'a', onlyCheck: true });
  /** A run that was not confirmed. */
  const unconfirmed = async () => {
    const service = await added();
    on({ run: { never: true } });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    on({});
    fs.rmSync(callLog);
    return service;
  };
  const shows = () => change({ last_run: { started_at: '2027-03-01T10:00:05Z', status: 'succeeded' } });
  const sent = () => actions().filter((a) => a === 'run').length;

  it('sends nothing once another reading has found the run; the task says it was found', async () => {
    const service = await unconfirmed();
    expect(row(service).runAttempt).toBe('open');
    shows();
    later(60_000);
    await service.openOrg('ACME');
    expect(row(service).runAttempt).toBe('found');
    for (const press of [service, make()]) expect(await onlyCheck(press)).toMatchObject({ ok: true });
    later(RUN_PENDING_MS);
    expect(await onlyCheck(service)).toMatchObject({ ok: true });
    expect(sent()).toBe(0);
  });

  it('without that the next press is a normal one, and it forgets the found run', async () => {
    const service = await unconfirmed();
    shows();
    await service.openOrg('ACME');
    on({ run: { never: true } });
    expect(await run(service)).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(sent()).toBe(1);
    expect(row(service).runAttempt).toBe('open');
  });

  it('does not block a new request for ever: 10 minutes on with nothing found, it sends', async () => {
    const service = await unconfirmed();
    later(RUN_PENDING_MS);
    expect(row(service).runAttempt).toBeUndefined();
    await service.openOrg('ACME');
    expect(row(service).runAttempt).toBeUndefined();
    fs.rmSync(callLog);
    expect(await onlyCheck(service)).toMatchObject({ ok: true });
    expect(sent()).toBe(1);
  });
});

describe('rule 6: a run in progress', () => {
  const inProgress = () => added(task({ last_run: ran(1, 'running') }));

  it('sends nothing until the request says it was seen', async () => {
    const service = await inProgress();
    const refused = { ok: false, reason: 'running', running: true, inProgress: { startedAt: '2027-03-01T06:00:00Z', readAt: '2027-03-01T10:00:00.000Z' } };
    expect(await run(service)).toEqual(refused);
    expect(await run(service, '2027-02-28T06:00:00Z')).toEqual(refused);
    expect(actions()).not.toContain('run');
    expect(await run(service, '2027-03-01T06:00:00Z')).toMatchObject({ ok: true });
    expect(started()).toBe(1);
  });

  it('is always refused when the running one has no start', async () => {
    const service = await added(task({ last_run: { status: 'running' } }));
    for (const seen of [undefined, '2027-03-01T06:00:00Z']) expect(await run(service, seen)).toMatchObject({ reason: 'running' });
    expect(actions()).not.toContain('run');
  });
});

describe('the problem cards around a run by hand', () => {
  const failing = () => added(task({ last_run: ran(1, 'failed') }));
  const cards = (s: ScheduledTasks) => s.problems('ACME');
  const settle = async (s: ScheduledTasks, last_run: object) => {
    change({ last_run });
    later(60_000);
    await s.openOrg('ACME');
  };

  it('offers "Run again" on a failure, and hides the card only while the app’s run is under way', async () => {
    const service = await failing();
    await service.openOrg('ACME');
    expect(cards(service)).toMatchObject([{ kind: 'failed', key: '2027-03-01T06:00:00Z', action: 'run' }]);
    expect(await run(service)).toMatchObject({ ok: true });
    expect(cards(service)).toEqual([]);
    // Stopped, or not understood: the earlier failure is back.
    for (const status of ['cancelled', 'odd']) {
      await settle(service, { started_at: did()!.ran, status });
      expect(cards(service)).toMatchObject([{ key: '2027-03-01T06:00:00Z' }]);
    }
    await settle(service, { started_at: did()!.ran, status: 'failed' });
    expect(cards(service)).toMatchObject([{ kind: 'failed', key: did()!.ran }]);
    await settle(service, { started_at: did()!.ran, status: 'succeeded' });
    expect(cards(service)).toEqual([]);
  });

  it('a run by hand is no change, no pause and no missing later run', async () => {
    const service = await added(task({ last_run: ran(1, 'succeeded') }));
    expect(await run(service)).toMatchObject({ ok: true });
    await settle(service, { started_at: did()!.ran, status: 'succeeded' });
    expect(cards(service)).toEqual([]);
    expect(row(service)).not.toHaveProperty('pausedOnClaude');
    expect(row(service)).toMatchObject({ enabled: true, nextRun: '2027-03-02T06:00:00Z', canRun: true });
    expect(laterRunsMissing(row(service), time)).toBe(false);
  });

  it('offers nothing while an attempt is unresolved', async () => {
    const service = await failing();
    on({ run: { never: true } });
    await run(service);
    expect(cards(service)).toMatchObject([{ kind: 'failed' }]);
    expect(cards(service)[0]).not.toHaveProperty('action');
    later(RUN_PENDING_MS);
    expect(cards(service)).toMatchObject([{ action: 'run' }]);
  });
});
