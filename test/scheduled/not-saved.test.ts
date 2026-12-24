// What Claude confirmed and the org could not be told: saved later without repeating anything on Claude. Also what the
// problem cards and the detail say after an action. Writes into a locked folder fail at their final rename, which works on
// every system (a folder's mode does not stop writes on Windows, nor for root). All data is invented.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { actionsFile, readActions } from '../../src/main/scheduled/actions-store';
import { approvedFile, readApprovals } from '../../src/main/scheduled/approved';
import { orgTasksOf } from '../../src/main/scheduled/record';
import { ScheduledTasks, type ScheduledDeps } from '../../src/main/scheduled/service';
import type { ScheduleForm } from '../../src/shared/scheduled-form';
import { HOOK } from './hook-script';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-scheduled.mjs');
const DEPTS = [{ id: 'mkt', agent: 'mia' }];
const said = (content: string) => ({ job_config: { ccr: { events: [{ data: { message: { content } } }] } } });
const task = (more: object = {}) => ({ id: 'a', name: 'Task a', enabled: true, cron_expression: '0 6 * * *', next_run_at: '2027-03-02T06:00:00Z', mcp_connections: [], ...said('Do it'), ...more });
const failedRun = (day: number) => ({ started_at: `2027-03-0${day}T06:00:00Z`, status: 'failed', url: 'https://claude.ai/code/session_1' });

let tmp: string;
let data: string;
let callLog: string;
let cloud: string;
let broker: PermissionBroker;
let time: Date;
let locked: string[];
const zone = process.env.TZ;

const hq = () => path.join(tmp, 'hq');
const later = (minutes: number) => void (time = new Date(time.getTime() + minutes * 60_000));
const entries = () => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { argv?: string[]; prompt?: string }) : []);
const actions = () => entries().filter((e) => e.argv).map((e) => (JSON.parse(e.prompt!.split('\n').find((l) => l.startsWith('{'))!) as { action: string }).action);
const tasksNow = () => (JSON.parse(fs.readFileSync(cloud, 'utf8')) as { tasks: Record<string, object> }).tasks;
const change = (more: object) => fs.writeFileSync(cloud, JSON.stringify({ tasks: { a: { ...tasksNow().a, ...more } } }));
const recordFolder = () => path.join(hq(), 'company', 'scheduled');
const recordText = () => fs.readFileSync(path.join(recordFolder(), 'task-a.md'), 'utf8');
/** The app's own files of the org. */
const appFolder = () => path.dirname(actionsFile(data, 'ACME'));
const lock = (folder: string) => void locked.push(folder);
const unlock = () => void locked.splice(0);
const rename = fs.renameSync;
/** The app and the record both write a temporary file and rename it over. */
const refuseLocked = () =>
  vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    const dir = fs.realpathSync(path.dirname(String(to)));
    if (locked.some((f) => fs.realpathSync(f) === dir)) throw Object.assign(new Error('locked'), { code: 'EACCES' });
    rename(from, to);
  });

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
    account: () => Promise.resolve({ signedOut: false, email: 'ada@example.com' }),
    claudePath: () => FAKE,
    model: () => null,
    broker,
    serverScript: '/app/permission-server.js',
    hookScript: HOOK,
    nodePath: process.execPath,
    spawn: () => (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: path.join(tmp, 'script.json'), FAKE_DATA: cloud, FAKE_NOW: time.toISOString() } }),
    tmpRoot: path.join(tmp, 'tmpbase'),
    timeoutMs: 15_000,
    now: () => time,
    ...over,
  });
}
/** A service whose `folder` stops being writable once the update has gone out. */
const lockingAfterUpdate = (folder: () => string) => {
  let done = false;
  return make({ now: () => (!done && actions().includes('update') && ((done = true), lock(folder())), time) });
};

async function added(first: object = task()): Promise<void> {
  fs.writeFileSync(cloud, JSON.stringify({ tasks: { a: first } }));
  const service = make();
  const read = await service.readForAdd('ACME', { id: 'a' });
  if (read.kind !== 'card') throw new Error(read.kind);
  expect(await service.add('ACME', { id: 'a', token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
  fs.rmSync(callLog, { force: true });
}
const row = (s: ScheduledTasks) => s.stored('ACME').own[0];
const cards = (s: ScheduledTasks) => s.problems('ACME');
const save = (s: ScheduledTasks) => s.saveTask('ACME', { id: 'a' });
const again = async (s: ScheduledTasks) => {
  later(60);
  await s.openOrg('ACME');
};
async function detail(s: ScheduledTasks) {
  const r = await s.detail('ACME', 'a');
  if (!r.ok) throw new Error(r.reason);
  return r.detail;
}

// Every change starts several processes (the fake and the hook): slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
  process.env.TZ = 'Europe/Rome';
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-save-'));
  [data, callLog, cloud] = ['data', 'calls.jsonl', 'cloud.json'].map((n) => path.join(tmp, n));
  fs.mkdirSync(hq());
  fs.mkdirSync(path.join(tmp, 'tmpbase'));
  fs.writeFileSync(path.join(tmp, 'script.json'), JSON.stringify({ runs: [{}], on: {} }));
  broker = new PermissionBroker();
  await broker.start(defaultSocketPath());
  time = new Date('2027-03-01T10:00:00Z');
  locked = [];
  refuseLocked();
});
afterEach(async () => {
  vi.restoreAllMocks();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  await broker.stop();
  // Started processes may run with their cwd in tmp: Windows frees the folder a moment after they exit (EBUSY), so retry.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('a change Claude confirmed and the org could not save', () => {
  it('is told, and “Try again” only saves', async () => {
    await added();
    const service = make();
    lock(recordFolder());
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: false });
    expect(row(service)).toMatchObject({ enabled: false, notSaved: true });
    expect(await save(service)).toBe(false);
    unlock();
    const before = actions();
    expect(await save(service)).toBe(true);
    expect(actions()).toEqual(before);
    expect(recordText()).toContain('status: paused');
    expect(row(service).notSaved).toBeUndefined();
  });

  it.each(['openOrg', 'openSection'] as const)('is tried again by itself, after a restart too (%s)', async (how) => {
    await added();
    lock(recordFolder());
    await make().pause('ACME', { id: 'a' });
    unlock();
    const restarted = make();
    expect(row(restarted).notSaved).toBe(true);
    await restarted[how]('ACME');
    expect(recordText()).toContain('status: paused');
    expect(row(restarted).notSaved).toBeUndefined();
    expect(actions().filter((a) => a === 'update')).toHaveLength(1);
  });

  it('is dropped when a later reading no longer shows it', async () => {
    await added();
    const service = make();
    lock(recordFolder());
    await service.pause('ACME', { id: 'a' });
    change({ enabled: true });
    await again(service);
    unlock();
    await again(service);
    expect(row(service).notSaved).toBeUndefined();
    expect(recordText()).toContain('status: "on"');
  });

  it('is kept in memory when the app’s own file cannot be written', async () => {
    await added();
    const service = lockingAfterUpdate(appFolder);
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: false });
    expect(recordText()).toContain('status: paused');
    expect(row(service).notSaved).toBe(true);
    expect(readActions(actionsFile(data, 'ACME')).get('a')?.unsaved).toBeUndefined();
    expect(await save(service)).toBe(false);
    unlock();
    expect(await save(service)).toBe(true);
    expect(row(service).notSaved).toBeUndefined();
  });

  it('of a delete says nothing: it is written at a later reading', async () => {
    await added();
    const service = make();
    lock(recordFolder());
    expect(await service.remove('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: false });
    expect(cards(service)).toEqual([]);
    expect(readActions(actionsFile(data, 'ACME')).get('a')?.unsaved).toBeUndefined();
    unlock();
    await again(service);
    expect(recordText()).toContain('status: removed');
  });
});

describe('case A: the approval of a new time is not written', () => {
  const nine: ScheduleForm = { kind: 'daily', at: '09:00' };
  const saveNine = (s: ScheduledTasks) => s.setTime('ACME', { id: 'a', schedule: nine, seen: { cron: '0 6 * * *' } });
  const approved = () => readApprovals(approvedFile(data, 'ACME')).get('a')?.cron;

  it('never shows as changed on Claude, also after a restart; a change made outside still does', async () => {
    await added();
    const service = lockingAfterUpdate(appFolder);
    expect(await saveNine(service)).toMatchObject({ ok: true, recordSaved: false });
    expect(approved()).toBe('0 6 * * *');
    for (const s of [service, make()]) {
      expect(await detail(s)).toMatchObject({ matches: true });
      expect(cards(s)).toEqual([]);
      expect(row(s).canRun).toBe(true);
    }
    // Resume is not refused as changed.
    change({ enabled: false });
    expect(await make().resume('ACME', { id: 'a' })).toMatchObject({ ok: true });
    // Readings can be kept again: instructions changed outside are reported, the app's own time is not.
    change(said('Something else'));
    unlock();
    const restarted = make();
    await again(restarted);
    expect(cards(restarted)).toMatchObject([{ kind: 'changed' }]);
    expect((await detail(restarted)).change).toMatchObject({ instructions: {} });
    expect((await detail(restarted)).change?.when).toBeUndefined();
    expect(approved()).toBe((tasksNow().a as { cron_expression: string }).cron_expression);
    expect(row(restarted).notSaved).toBeUndefined();
  });

  it('is told when only the org’s record cannot take the words of the time', async () => {
    await added();
    const service = make();
    lock(recordFolder());
    expect(await saveNine(service)).toMatchObject({ ok: true, recordSaved: false });
    expect(row(service).notSaved).toBe(true);
    unlock();
    expect(await save(service)).toBe(true);
    expect(recordText()).toContain('09:00');
  });
});

describe('a pause and a new time, neither saved', () => {
  const nine: ScheduleForm = { kind: 'daily', at: '09:00' };
  const saveNine = (s: ScheduledTasks) => s.setTime('ACME', { id: 'a', schedule: nine, seen: { cron: '0 6 * * *' } });
  const approved = () => readApprovals(approvedFile(data, 'ACME')).get('a')?.cron;
  const onClaude = () => (tasksNow().a as { cron_expression: string }).cron_expression;
  /** A paused task says no next run: another one of the account, on, tells the zone of the times. */
  const zoneKnown = async (s: ScheduledTasks) => {
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { ...tasksNow(), b: task({ id: 'b', name: 'Task b' }) } }));
    await s.openSection('ACME');
  };
  const bothSaved = async (service: ScheduledTasks) => {
    unlock();
    const before = actions();
    expect(await save(service)).toBe(true);
    expect(actions()).toEqual(before);
    expect(recordText()).toContain('status: paused');
    expect(recordText()).toContain('09:00');
    expect(approved()).toBe(onClaude());
    expect(row(service).notSaved).toBeUndefined();
  };

  it('pause, then the time: “Try again” writes both, and the approval', async () => {
    await added();
    lock(recordFolder());
    await make().pause('ACME', { id: 'a' });
    fs.rmSync(callLog, { force: true });
    later(1);
    const service = lockingAfterUpdate(appFolder);
    await zoneKnown(service);
    expect(await saveNine(service)).toMatchObject({ ok: true, recordSaved: false });
    expect(approved()).toBe('0 6 * * *');
    await bothSaved(service);
  });

  it('the time, then pause: “Try again” writes both', async () => {
    await added();
    const service = make();
    lock(recordFolder());
    expect(await saveNine(service)).toMatchObject({ ok: true, recordSaved: false });
    later(1);
    expect(await service.pause('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: false });
    await bothSaved(service);
  });

  it('a later reading that shows it on drops the pause and keeps the time', async () => {
    await added();
    const service = make();
    lock(recordFolder());
    await service.pause('ACME', { id: 'a' });
    later(1);
    await zoneKnown(service);
    expect(await saveNine(service)).toMatchObject({ ok: true, recordSaved: false });
    change({ enabled: true });
    await again(service);
    const left = readActions(actionsFile(data, 'ACME')).get('a')?.unsaved;
    expect(left?.status).toBeUndefined();
    expect(left?.time).toEqual({ cron: onClaude() });
    unlock();
    expect(await save(service)).toBe(true);
    expect(recordText()).toContain('status: "on"');
    expect(recordText()).toContain('09:00');
  });
});

describe('a task added again', () => {
  it('forgets what was held in memory of it', async () => {
    await added();
    const service = lockingAfterUpdate(appFolder);
    await service.pause('ACME', { id: 'a' });
    expect(row(service).notSaved).toBe(true);
    unlock();
    fs.rmSync(path.join(recordFolder(), 'task-a.md'));
    const read = await service.readForAdd('ACME', { id: 'a' });
    if (read.kind !== 'card') throw new Error(read.kind);
    expect(await service.add('ACME', { id: 'a', token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
    expect(row(service).notSaved).toBeUndefined();
    expect(readActions(actionsFile(data, 'ACME')).get('a')).toBeUndefined();
  });
});

describe('case B: a resume whose saving fails', () => {
  async function pausedByApp() {
    await added();
    await make().pause('ACME', { id: 'a' });
    fs.rmSync(callLog, { force: true });
  }

  it.each([
    ['the org’s record', recordFolder],
    ['the app’s own files', appFolder],
  ])('still gives a card for a later pause made on Claude (%s)', async (_what, folder) => {
    await pausedByApp();
    const service = lockingAfterUpdate(folder);
    expect(await service.resume('ACME', { id: 'a' })).toMatchObject({ ok: true, recordSaved: false });
    // The app's own folder also holds the readings: with it locked, no card can be kept at all.
    if (folder === appFolder) unlock();
    later(60);
    change({ enabled: false });
    await service.openOrg('ACME');
    expect(cards(service)).toMatchObject([{ kind: 'paused' }]);
    expect(row(service).notSaved).toBeUndefined();
  });
});

describe('the card of a task while what was done from it is not saved', () => {
  async function paused(): Promise<ScheduledTasks> {
    await added();
    change({ enabled: false });
    const service = make();
    await again(service);
    expect(cards(service)).toMatchObject([{ kind: 'paused', action: 'resume' }]);
    lock(recordFolder());
    await service.resume('ACME', { id: 'a' });
    return service;
  }

  it('stays, offering only to save, and goes once saved', async () => {
    const service = await paused();
    expect(cards(service)).toMatchObject([{ kind: 'paused', notSaved: true }]);
    expect(cards(service)[0].action).toBeUndefined();
    unlock();
    await save(service);
    expect(cards(service)).toEqual([]);
  });

  it('can be dismissed, and the save is still tried', async () => {
    const service = await paused();
    expect(service.dismiss('ACME', cards(service)[0])).toBe(true);
    expect(cards(service)).toEqual([]);
    expect(row(service).notSaved).toBe(true);
  });
});

describe('a deleted task switched on again, then found off', () => {
  it('loses the note and the card, and is paused in the list and in its record', async () => {
    await added();
    const service = make();
    await service.remove('ACME', { id: 'a' });
    change({ enabled: true });
    await again(service);
    expect(row(service).switchedOn).toBe(true);
    expect(cards(service)).toMatchObject([{ kind: 'switchedOn' }]);
    change({ enabled: false });
    await again(service);
    expect(row(service)).toMatchObject({ id: 'a', enabled: false });
    expect(row(service).switchedOn).toBeUndefined();
    expect(row(service).pausedOnClaude).toBeUndefined();
    expect(cards(service)).toEqual([]);
    expect(recordText()).toContain('status: paused');
    await again(make());
    expect(make().stored('ACME').own).toHaveLength(1);
  });
});

describe('a failure settled by a pause from the app', () => {
  it('does not come back after Resume; only a new failed run makes a card', async () => {
    await added(task({ last_run: failedRun(1) }));
    const service = make();
    await again(service);
    expect(cards(service)).toMatchObject([{ kind: 'failed' }]);
    await service.pause('ACME', { id: 'a' });
    await service.resume('ACME', { id: 'a' });
    expect(cards(service)).toEqual([]);
    await again(make());
    expect(cards(make())).toEqual([]);
    expect(row(service).lastRun?.status).toBe('failed');
    change({ last_run: failedRun(3) });
    later(3 * 24 * 60);
    await service.openOrg('ACME');
    expect(cards(service)).toMatchObject([{ kind: 'failed' }]);
  });
});

describe('the problem the detail warns of', () => {
  it('is the card’s, also when the card was dismissed', async () => {
    await added(task({ last_run: failedRun(1) }));
    const service = make();
    await again(service);
    const [card] = cards(service);
    expect(service.dismiss('ACME', card)).toBe(true);
    expect(cards(service)).toEqual([]);
    expect((await detail(service)).problem).toEqual(card);
  });
});
