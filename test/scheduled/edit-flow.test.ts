/* eslint-disable @typescript-eslint/no-explicit-any -- requests and stored facts are bent on purpose here */
// Changing a task from start to end: the form, the summary, the press, the reading back and what is left open. The fake is the
// only Claude. All data is invented.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { actionsFile, readActions } from '../../src/main/scheduled/actions-store';
import { approvedFile, putApproval, readApprovals } from '../../src/main/scheduled/approved';
import { orgChoiceFile } from '../../src/main/scheduled/org-choice';
import type { ConnectorFacts } from '../../src/main/scheduled/connectors';
import { orgTasksOf, readRecords } from '../../src/main/scheduled/record';
import { ScheduledTasks, type ScheduledDeps } from '../../src/main/scheduled/service';
import { Trials } from '../../src/main/scheduled/trial-state';
import { fingerprint, scheduledFile } from '../../src/main/scheduled/store';
import { t } from '../../src/shared/strings';
import { NO_SCOPE } from '../../src/main/scheduled/plan';
import type { ClaudeAccount } from '../../src/main/skills/account';
import type { ScheduledEditCard, ScheduledEditInput, ScheduledEditStart } from '../../src/shared/scheduled-edit';
import type { ScheduledPlanInput } from '../../src/shared/scheduled-plan';
import { HOOK } from './hook-script';
import { allIdle, remember } from './idle';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-scheduled.mjs');
const DEPTS = [{ id: 'mkt', agent: 'mia', displayName: 'Mia' }];
const WHAT = 'Summarise the WHAT-MARKER notes.';
const DAILY = { kind: 'daily', at: '09:00' } as const;
const INPUT: ScheduledPlanInput = { name: 'Morning digest', what: WHAT, schedule: DAILY, owner: 'mkt', reads: 'the notes', updates: 'the shared sheet', onlyMe: true };
const ID = 'trig_made1';
const existing = (more: object = {}) => ({
  id: 'x',
  name: 'Older task',
  enabled: true,
  cron_expression: '0 6 * * *',
  next_run_at: '2027-03-02T06:00:00Z',
  mcp_connections: [],
  job_config: { ccr: { environment_id: 'env_1', session_context: { model: 'claude-x' }, events: [{ data: { message: { content: 'Older text' } } }] } },
  ...more,
});

const zoneBefore = process.env.TZ;
beforeAll(() => void (process.env.TZ = 'Europe/Rome'));
afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

let tmp: string;
let data: string;
let callLog: string;
let script: string;
let cloud: string;
let broker: PermissionBroker;
let time: Date;
let account: ClaudeAccount;
let closed: boolean;

const ADA: ClaudeAccount = { signedOut: false, email: 'ada@example.com' };
const BOB: ClaudeAccount = { signedOut: false, email: 'bob@example.com' };
const hq = () => path.join(tmp, 'hq');
type Entry = { argv?: string[]; prompt?: string };
const entries = (): Entry[] => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : []);
const calls = () => entries().filter((e) => e.argv).map((e) => JSON.parse(e.prompt!.split('\n').find((l) => l.startsWith('{'))!) as { action: string; trigger_id?: string; body?: any });
const updates = () => calls().filter((c) => c.action === 'update').map((c) => c.body);
const forget = () => fs.rmSync(callLog, { force: true });
const cloudNow = () => JSON.parse(fs.readFileSync(cloud, 'utf8')) as { tasks: Record<string, any> };
const task = () => cloudNow().tasks[ID];
const change = (bend: (t: any) => void) => {
  const now = cloudNow();
  bend(now.tasks[ID]);
  fs.writeFileSync(cloud, JSON.stringify(now));
};
const textOf = (t: any): string => t.job_config.ccr.events[0].data.message.content;
const on = (behaviour: object) => fs.writeFileSync(script, JSON.stringify({ runs: [{}], on: behaviour }));
const record = () => readRecords(hq()).tasks[0];
const recordFile = () => path.join(hq(), 'company', 'scheduled', 'morning-digest.md');
const approval = () => readApprovals(approvedFile(data, 'ACME')).get(ID)!;
const attempt = () => readActions(actionsFile(data, 'ACME')).get(ID)?.edit;

function make(over: Partial<ScheduledDeps> = {}): ScheduledTasks {
  return remember(new ScheduledTasks({
    enabled: true,
    createEnabled: true,
    dataDir: data,
    hqPaths: () => [hq()],
    orgTasks: () => orgTasksOf(hq(), DEPTS),
    org: () => ({ hq: hq(), closed, cosName: 'Gil', departments: DEPTS }),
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
    spawn: () => (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, TZ: 'Europe/Rome', FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: script, FAKE_DATA: cloud, FAKE_NOW: time.toISOString() } }),
    tmpRoot: path.join(tmp, 'tmpbase'),
    timeoutMs: 15_000,
    now: () => time,
    wait: () => Promise.resolve(),
    ...over,
  }));
}

/** A service with one task created in the app, and the calls of that forgotten. */
async function created(input: ScheduledPlanInput = INPUT, over: Partial<ScheduledDeps> = {}): Promise<ScheduledTasks> {
  const service = make(over);
  await service.openSection('ACME');
  const plan = await service.plan('ACME', input);
  if (!plan.ok) throw new Error(plan.error);
  expect(await service.create('ACME', { planId: plan.card.planId })).toMatchObject({ ok: true, id: ID });
  forget();
  return service;
}

async function start(service: ScheduledTasks): Promise<Extract<ScheduledEditStart, { ok: true }>> {
  const read = await service.detail('ACME', ID);
  if (!read.ok || !read.detail.edit?.ok) throw new Error(JSON.stringify(read.ok ? read.detail.edit : read));
  return read.detail.edit;
}

async function formed(service: ScheduledTasks, more: Partial<ScheduledEditInput> = {}): Promise<ScheduledEditInput> {
  const { ok: _ok, ...from } = await start(service);
  return { id: ID, schedule: DAILY, ...from, ...more };
}

async function planned(service: ScheduledTasks, more: Partial<ScheduledEditInput>): Promise<ScheduledEditCard> {
  const result = await service.planEdit('ACME', await formed(service, more));
  if (!result.ok) throw new Error(result.reason);
  return result.card;
}

const save = async (service: ScheduledTasks, more: Partial<ScheduledEditInput>) => service.saveEdit('ACME', await formed(service, more));
const approve = (service: ScheduledTasks, planId: string) => service.approveEdit('ACME', { planId });
const WIDER = { what: 'Summarise the other notes.' };

vi.setConfig({ testTimeout: 60_000 });

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-flow-'));
  [data, callLog, script, cloud] = ['data', 'calls.jsonl', 'script.json', 'cloud.json'].map((n) => path.join(tmp, n));
  fs.mkdirSync(hq());
  fs.mkdirSync(path.join(tmp, 'tmpbase'));
  broker = new PermissionBroker();
  await broker.start(defaultSocketPath());
  account = ADA;
  closed = false;
  time = new Date('2027-03-01T10:00:00Z');
  fs.writeFileSync(cloud, JSON.stringify({ tasks: { x: existing() } }));
  on({});
});
afterEach(async () => {
  await allIdle();
  await broker.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('the form and the summary', () => {
  it('starts from what was approved, and the summary sends nothing', async () => {
    const service = await created();
    expect(await start(service)).toMatchObject({ name: 'Morning digest', what: WHAT, reads: 'the notes', updates: 'the shared sheet', onlyMe: true });
    forget();
    const card = await planned(service, { ...WIDER, name: 'Evening digest' });
    expect(card.changes).toEqual({ name: { now: 'Morning digest', new: 'Evening digest' }, what: { now: WHAT, new: WIDER.what } });
    expect(card).toMatchObject({ blocked: [], on: true, approvedOn: '2027-03-01', scope: { trial: 'notNeeded' }, task: { id: ID, name: 'Evening digest' } });
    expect(card.instructions).toBe(textOf(task()).replace(WHAT, WIDER.what));
    expect(updates()).toEqual([]);
  });

  it('says nothing differs, also with other line endings, spaces or only "only I use it"', async () => {
    const service = await created();
    const from = await formed(service);
    expect(await service.planEdit('ACME', { ...from, what: ` ${WHAT}\r\n`, reads: ' the notes ', onlyMe: false })).toEqual({ ok: false, reason: 'nothing' });
  });

  it('refuses to change the kind of time', async () => {
    const service = await created();
    expect(await save(service, { schedule: { kind: 'once', date: '2027-03-09', at: '09:00' } })).toMatchObject({ ok: false, reason: 'badTime' });
  });

  it('is never a plan of a new task, nor the other way round', async () => {
    const service = await created();
    const card = await planned(service, WIDER);
    expect(await service.create('ACME', { planId: card.planId })).toEqual({ ok: false, reason: 'expired' });
    const other = await service.plan('ACME', { ...INPUT, name: 'Another' });
    if (!other.ok) throw new Error(other.error);
    expect(await approve(service, other.card.planId)).toEqual({ ok: false, reason: 'expired' });
    expect(updates()).toEqual([]);
  });

  it('keeps one plan per task, and drops it when discarded', async () => {
    const service = await created();
    const first = await planned(service, WIDER);
    const second = await planned(service, { what: 'Third.' });
    expect(await approve(service, first.planId)).toEqual({ ok: false, reason: 'expired' });
    service.discardPlan('ACME', second.planId);
    expect(await approve(service, second.planId)).toEqual({ ok: false, reason: 'expired' });
  });
});

describe('save', () => {
  it.each<[string, Partial<ScheduledEditInput>]>([
    ['another text', WIDER],
    ['another thing read', { reads: 'the inbox' }],
    ['another place updated', { updates: 'the other sheet' }],
    ['more runs', { schedule: { kind: 'hours', every: 2, from: 9, to: 17, days: 'daily' } }],
    ['a wider and a narrower part at once', { ...WIDER, updates: '' }],
  ])('sends nothing and shows the summary for %s', async (_name, more) => {
    const service = await created();
    const result = await save(service, more);
    expect(result).toMatchObject({ ok: false, card: { id: ID, blocked: [] } });
    expect(updates()).toEqual([]);
    expect(attempt()).toBeUndefined();
  });

  it('sends a name alone, keeping the date of the approval', async () => {
    const service = await created();
    time = new Date('2027-03-05T10:00:00Z');
    expect(await save(service, { name: 'Evening digest' })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Evening digest' }]);
    expect(record()).toMatchObject({ name: 'Evening digest', approved: '2027-03-01' });
    expect(approval()).toMatchObject({ name: 'Evening digest', approvedOn: '2027-03-01', onlyMe: true });
    expect(attempt()).toBeUndefined();
  });

  it('sends fewer runs with no instructions', async () => {
    const service = await created();
    expect(await save(service, { schedule: { kind: 'weekly', day: 1, at: '09:00' } })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ cron_expression: '0 8 * * 1' }]);
    expect(approval().cron).toBe('0 8 * * 1');
    expect(record().when).toContain('Mon');
  });

  it('empties what it updates, changing no other line of the instructions', async () => {
    const service = await created();
    const before = textOf(task()).split('\n');
    expect(await save(service, { updates: '' })).toEqual({ ok: true, recordSaved: true });
    expect(Object.keys(updates()[0])).toEqual(['job_config']);
    const after = textOf(task()).split('\n');
    expect(after).toHaveLength(before.length);
    expect(after.filter((l, i) => l !== before[i])).toEqual([expect.not.stringContaining('the shared sheet')]);
    expect(task().enabled).toBe(true);
    expect(record()).toMatchObject({ updates: 'none', reads: 'the notes' });
    expect((await service.detail('ACME', ID)) as any).toMatchObject({ detail: { matches: true } });
  });
});

describe('the press', () => {
  it('sends exactly what was shown, once for two presses, and leaves a paused task paused', async () => {
    const service = await created();
    expect(await service.pause('ACME', { id: ID })).toMatchObject({ ok: true });
    const card = await planned(service, { ...WIDER, reads: 'the inbox' });
    forget();
    time = new Date('2027-03-05T10:00:00Z');
    const [a, b] = await Promise.all([approve(service, card.planId), approve(service, card.planId)]);
    expect(a).toBe(b);
    expect(a).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toHaveLength(1);
    expect(Object.keys(updates()[0])).toEqual(['job_config']);
    expect(textOf(task())).toBe(card.instructions);
    expect(task().enabled).toBe(false);
    expect(record()).toMatchObject({ reads: 'the inbox', approved: '2027-03-05', status: 'paused', instructions: card.instructions });
    expect(approval().approvedOn).toBe('2027-03-05');
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'expired' });
    expect(updates()).toHaveLength(1);
  });

  const nothing = async (service: ScheduledTasks, planId: string, reason: string) => {
    forget();
    expect(await approve(service, planId)).toMatchObject({ ok: false, reason });
    expect(updates()).toEqual([]);
    expect(attempt()).toBeUndefined();
  };

  it.each<[string, () => void, string]>([
    ['another account', () => void (account = BOB), 'expired'],
    ['signed out', () => void (account = { signedOut: true, email: null }), 'account'],
    ['the approval replaced', () => void putApproval(approvedFile(data, 'ACME'), ID, { ...approval(), approvedOn: '2027-02-01' }), 'taskChanged'],
    ['the task changed on Claude', () => change((t) => (t.name = 'Theirs')), 'taskChanged'],
    ['paused meanwhile', () => change((t) => (t.enabled = false)), 'taskChanged'],
    ['a closed org', () => void (closed = true), 'closedOrg'],
    ['another environment', () => change((t) => (t.job_config.ccr.environment_id = 'env_2')), 'scopeChanged'],
    ['a repository attached', () => change((t) => (t.job_config.ccr.session_context.sources = [{ git_repository: { url: 'https://github.com/example/x' } }])), 'taskChanged'],
  ])('sends nothing with %s', async (name, meanwhile, reason) => {
    const service = await created();
    const card = await planned(service, WIDER);
    meanwhile();
    // Another account drops what was held before the press reaches it.
    if (name === 'another account') await service.confirmAccount();
    await nothing(service, card.planId, reason);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('sends nothing when the attempt cannot be written', async () => {
    const service = await created();
    const card = await planned(service, WIDER);
    const folder = path.dirname(actionsFile(data, 'ACME'));
    fs.chmodSync(folder, 0o500);
    try {
      await nothing(service, card.planId, 'writeFailed');
    } finally {
      fs.chmodSync(folder, 0o700);
    }
  });

  it('sends nothing too soon before the next run', async () => {
    const service = await created();
    const card = await planned(service, WIDER);
    time = new Date('2027-03-02T07:57:00Z');
    await nothing(service, card.planId, 'tooSoon');
  });

  it('needs a passed trial of the new version when it writes where others look', async () => {
    const trials = new Trials();
    const shared = { ...INPUT, onlyMe: false };
    const service = make({ trials });
    await service.openSection('ACME');
    const first = await service.plan('ACME', shared);
    if (!first.ok) throw new Error(first.error);
    const pass = (instructions: string) => trials.begin('ACME', { instructions, scope: NO_SCOPE, account: fingerprint('ada@example.com') })!({ status: 'passed', report: { read: [], would: [], unsure: [], refused: [] } });
    pass(first.card.instructions);
    expect(await service.create('ACME', { planId: first.card.planId })).toMatchObject({ ok: true });
    const card = await planned(service, { ...WIDER, onlyMe: false });
    expect(card.scope.trial).toBe('missing');
    await nothing(service, card.planId, 'trial');
    expect(service.trial('ACME', card.planId)).toMatchObject({ needed: true, canCreate: false });
    pass(card.instructions);
    expect(await approve(service, card.planId)).toEqual({ ok: true, recordSaved: true });
    expect(approval().onlyMe).toBeUndefined();
  });

  it('blocks a connector no longer allowed', async () => {
    const drive = { connector_uuid: '11111111-2222-3333-4444-555555555555', name: 'Drive', url: 'https://drive.example.com/mcp' };
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { x: existing({ mcp_connections: [drive] }) } }));
    let facts: ConnectorFacts = { loaded: [], forbidden: [], granted: 'all' };
    const service = await created({ ...INPUT, connectors: [drive.connector_uuid] }, { connectorFacts: () => facts });
    const card = await planned(service, WIDER);
    expect(card).toMatchObject({ blocked: [], scope: { connectors: [{ name: 'Drive' }] } });
    facts = { ...facts, forbidden: ['mcp__Drive'] };
    await nothing(service, card.planId, 'scopeChanged');
    expect((await planned(service, WIDER)).blocked).toContain('connectorForbidden');
    // A name can still be changed, and nothing of the connectors is sent.
    expect(await save(service, { name: 'Evening digest' })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Evening digest' }]);
  });
});

describe('the reading back', () => {
  const pressed = async (behaviour: object, more: Partial<ScheduledEditInput> = WIDER) => {
    const service = await created();
    const card = await planned(service, more);
    on({ update: behaviour });
    forget();
    return { service, card, result: await approve(service, card.planId) };
  };

  it('as before: nothing changed, and it may be pressed again', async () => {
    const { service, card, result } = await pressed({ ignore: true });
    expect(result).toEqual({ ok: false, reason: 'notChanged' });
    expect(attempt()).toBeUndefined();
    on({});
    expect(await approve(service, card.planId)).toEqual({ ok: true, recordSaved: true });
  });

  it.each<[string, object]>([
    ['the removed tools altered', { also: { job_config: { ccr: { environment_id: 'env_1', session_context: { disallowed_tools: [] }, events: [] } } } }],
    ['a connector added', { also: { mcp_connections: [{ name: 'mail' }] } }],
    ['another name', { also: { name: 'Theirs' } }],
  ])('switches off a heavy one with %s, keeping the old approval', async (_name, behaviour) => {
    const service = await created();
    const before = approval();
    const card = await planned(service, WIDER);
    // The switch-off itself goes through as asked.
    fs.writeFileSync(script, JSON.stringify({ runs: [{}, behaviour, {}] }));
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'switchedOff' });
    expect(updates()).toHaveLength(2);
    expect(updates()[1]).toEqual({ enabled: false });
    expect(task().enabled).toBe(false);
    expect(approval()).toEqual(before);
    expect(record().status).toBe('paused');
    expect(attempt()).toBeUndefined();
    expect(service.stored('ACME').own[0]).not.toHaveProperty('pausedOnClaude');
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'expired' });
  });

  it('says it is not switched off when it cannot be, refuses the rest, and switches it off later', async () => {
    const service = await created();
    const card = await planned(service, WIDER);
    on({ update: { also: { name: 'Theirs' } }, get: { failAfterUpdate: true } });
    forget();
    const result = await approve(service, card.planId);
    expect(result).toEqual({ ok: false, reason: 'notSwitchedOff' });
    expect(attempt()).toBeDefined();
    on({ get: { fail: true } });
    expect(await service.run('ACME', { id: ID })).toMatchObject({ ok: false, reason: 'unconfirmed' });
    expect(await service.resume('ACME', { id: ID })).toMatchObject({ ok: false, reason: 'unconfirmed' });
    change((t) => (t.enabled = true));
    on({});
    forget();
    await make().openOrg('ACME');
    expect(updates()).toEqual([{ enabled: false }]);
    expect(attempt()).toBeUndefined();
  });

  it('leaves a light one that is not as asked, saying so', async () => {
    const { result } = await pressed({ also: { name: 'Theirs' } }, { schedule: { kind: 'hours', every: 2, from: 9, to: 17, days: 'daily' } });
    expect(result).toEqual({ ok: false, reason: 'unconfirmed', alarm: 'altered' });
    expect(updates()).toHaveLength(1);
    expect(task().enabled).toBe(true);
    expect(attempt()).toBeUndefined();
  });

  it('concludes nothing when the account changes meanwhile', async () => {
    let after = false;
    const service = await created(INPUT, { account: () => Promise.resolve(after && updates().length > 0 ? BOB : ADA) });
    const card = await planned(service, WIDER);
    after = true;
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'notSwitchedOff' });
    expect(attempt()).toBeDefined();
    expect(updates()).toHaveLength(1);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0).each(['the same run', 'a restart'])('keeps one not saved for "Try again", after %s', async (when) => {
    const service = await created();
    const card = await planned(service, { ...WIDER, updates: 'the other sheet' });
    fs.chmodSync(path.dirname(recordFile()), 0o500);
    expect(await approve(service, card.planId)).toEqual({ ok: true, recordSaved: false });
    expect(attempt()).toMatchObject({ verified: true });
    expect(fs.readFileSync(actionsFile(data, 'ACME'), 'utf8')).not.toMatch(/other sheet|other notes|example\.com/);
    fs.chmodSync(path.dirname(recordFile()), 0o700);
    forget();
    const next = when === 'a restart' ? make() : service;
    expect(await next.saveTask('ACME', { id: ID })).toBe(true);
    expect(calls().map((c) => c.action)).toEqual(when === 'a restart' ? ['get'] : []);
    expect(record()).toMatchObject({ updates: 'the other sheet', instructions: card.instructions });
    expect(attempt()).toBeUndefined();
  });

  describe('left open by an app closed before it could read', () => {
    /** As after a restart between the request and its reading: the account was another just then, so nothing was concluded. */
    async function left(cloudIs: (t: any, before: any) => void): Promise<void> {
      let away = false;
      const service = await created(INPUT, { account: () => Promise.resolve(away && updates().length > 0 ? BOB : ADA) });
      const before = task();
      const card = await planned(service, WIDER);
      away = true;
      forget();
      expect(await approve(service, card.planId)).toMatchObject({ reason: 'notSwitchedOff' });
      change((t) => cloudIs(t, before));
      forget();
    }

    it('as asked: saved', async () => {
      await left((t) => (t.enabled = true));
      await make().openOrg('ACME');
      expect(updates()).toEqual([]);
      expect(record().instructions).toContain(WIDER.what);
      expect(attempt()).toBeUndefined();
    });

    it('as before: dropped', async () => {
      await left((t, before) => Object.assign(t, before));
      await make().openOrg('ACME');
      expect(updates()).toEqual([]);
      expect(record().instructions).toContain(WHAT);
      expect(attempt()).toBeUndefined();
    });

    it('not as asked and on: switched off once', async () => {
      await left((t) => Object.assign(t, { enabled: true, name: 'Theirs' }));
      await make().openOrg('ACME');
      expect(updates()).toEqual([{ enabled: false }]);
      expect(attempt()).toBeUndefined();
    });

    it('not readable: kept', async () => {
      await left(() => undefined);
      on({ get: { fail: true } });
      await make().openOrg('ACME');
      expect(updates()).toEqual([]);
      expect(attempt()).toBeDefined();
    });
  });
});

describe('paused, and a single run', () => {
  const paused = async (behaviour: object) => {
    const service = await created();
    expect(await service.pause('ACME', { id: ID })).toMatchObject({ ok: true });
    const card = await planned(service, WIDER);
    fs.writeFileSync(script, JSON.stringify({ runs: [{}, behaviour, {}] }));
    forget();
    return { service, result: await approve(service, card.planId) };
  };

  it('not as asked and still off: no other call', async () => {
    const { result } = await paused({ also: { name: 'Theirs' } });
    expect(result).toEqual({ ok: false, reason: 'stillPaused' });
    expect(updates()).toHaveLength(1);
  });

  it('switched on by the change: switched off', async () => {
    const { result } = await paused({ also: { enabled: true } });
    expect(result).toEqual({ ok: false, reason: 'switchedOff' });
    expect(updates()[1]).toEqual({ enabled: false });
    expect(task().enabled).toBe(false);
  });

  it('refuses a change once the single time has passed', async () => {
    const once = { kind: 'once', date: '2027-03-09', at: '09:00' } as const;
    const service = await created({ ...INPUT, schedule: once });
    const card = await planned(service, { ...WIDER, schedule: once });
    time = new Date('2027-03-09T08:00:30Z');
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'past', field: 'schedule' });
    expect(updates()).toEqual([]);
  });
});

describe('a task with the org', () => {
  const REPO = 'https://github.com/example/notes';
  let visible: 'private' | 'public';
  const org = {
    remoteUrls: () => Promise.resolve(['git@github.com:example/notes.git']),
    visibility: () => Promise.resolve(visible),
    unsynced: () => Promise.resolve(false),
    insideAnother: () => Promise.resolve(false),
  };
  const writeHq = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(hq(), file)), { recursive: true });
    fs.writeFileSync(path.join(hq(), file), text);
  };

  beforeEach(() => {
    visible = 'private';
    writeHq('.claude/agents/mia.md', '---\nname: mia\n---\nYou are mia.\n');
    writeHq('departments/mkt/charter.md', '# mkt\n');
  });

  async function orgTask(): Promise<ScheduledTasks> {
    const service = make(org);
    await service.openSection('ACME');
    await service.orgAccess('ACME');
    expect(await service.chooseOrg('ACME', { repository: 'example/notes', visibility: visible })).toEqual({ ok: true });
    const plan = await service.plan('ACME', { ...INPUT, knows: 'org' });
    if (!plan.ok) throw new Error(plan.error);
    expect(await service.create('ACME', { planId: plan.card.planId })).toMatchObject({ ok: true });
    forget();
    return service;
  }

  it('sends the one repository again, with the rules of the department', async () => {
    const service = await orgTask();
    const card = await planned(service, WIDER);
    expect(card).toMatchObject({ blocked: [], ownerRules: 'read', scope: { repository: REPO } });
    expect(card.changes.rules).toBeUndefined();
    expect(await approve(service, card.planId)).toEqual({ ok: true, recordSaved: true });
    expect(updates()[0].job_config.ccr.session_context.sources).toEqual([{ git_repository: { url: REPO } }]);
  });

  it.each<[string, () => void, string]>([
    ['the choice to share withdrawn', () => fs.rmSync(orgChoiceFile(data, 'ACME')), 'orgNotChosen'],
    ['the repository turned public', () => void (visible = 'public'), 'scopeChanged'],
    ['the role files gone', () => fs.rmSync(path.join(hq(), 'departments/mkt/charter.md')), 'scopeChanged'],
  ])('sends nothing with %s', async (_name, meanwhile, reason) => {
    const service = await orgTask();
    const card = await planned(service, WIDER);
    meanwhile();
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason });
    expect(updates()).toEqual([]);
  });

  it('switches off one that lost its repository', async () => {
    const service = await orgTask();
    const card = await planned(service, WIDER);
    const lost = structuredClone(task().job_config);
    delete lost.ccr.session_context.sources;
    fs.writeFileSync(script, JSON.stringify({ runs: [{}, { also: { job_config: lost } }, {}] }));
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'switchedOff' });
  });

  it('gives a task made before the role line that line only through the summary', async () => {
    const service = await orgTask();
    const old = textOf(task()).split('\n').filter((l) => !l.includes('departments/mkt/charter.md')).join('\n');
    change((t) => (t.job_config.ccr.events[0].data.message.content = old));
    await service.openOrg('ACME');
    const read = await service.detail('ACME', ID);
    const token = read.ok ? read.detail.change!.token! : '';
    expect(await service.keepChange('ACME', { id: ID, token })).toEqual({ ok: true });
    forget();
    const result = await save(service, { updates: '' });
    expect(result).toMatchObject({ ok: false, card: { changes: { rules: { now: 'old', new: 'current' } } } });
    expect(updates()).toEqual([]);
    // A name alone sends no instructions.
    expect(await save(service, { name: 'Evening digest' })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Evening digest' }]);
  });
});

describe('a task from outside', () => {
  const outside = async (content: string, more: object = {}) => {
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { x: existing(), [ID]: existing({ id: ID, name: 'Theirs', ...more, job_config: { ccr: { environment_id: 'env_1', session_context: {}, events: [{ data: { message: { content } } }] } } }) } }));
    const service = make();
    await service.openSection('ACME');
    const read = await service.readForAdd('ACME', { id: ID });
    if (read.kind !== 'card') throw new Error(read.kind);
    expect(await service.add('ACME', { id: ID, token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
    forget();
    return service;
  };
  const AT = { kind: 'daily', at: '07:00' } as const;

  it('starts from the whole text with nothing stated, and gets the rules only through the summary', async () => {
    const service = await outside('Do the thing.');
    const from = await start(service);
    expect(from).toEqual({ ok: true, base: from.base, name: 'Theirs', what: 'Do the thing.', owner: 'mkt', connectors: [], knows: 'instructions' });
    const card = await planned(service, { schedule: AT, what: 'Do the other thing.' });
    expect(card.changes.rules).toEqual({ now: 'none', new: 'current' });
    expect(card.changes.tools?.now).toBeNull();
    expect(await save(service, { schedule: AT, updates: '' })).toMatchObject({ ok: false, card: { changes: { rules: { now: 'none' } } } });
    expect(updates()).toEqual([]);
  });

  it('says a text over the limit cannot be shown', async () => {
    const service = await outside('w'.repeat(4001));
    expect(await service.detail('ACME', ID)).toMatchObject({ detail: { edit: { ok: false, why: 'text' } } });
  });
});

describe('a time that stays', () => {
  it('a change with no time keeps the task’s own, also with runs added by no one', async () => {
    const service = await created();
    const { schedule: _none, ...from } = await formed(service, { name: 'Evening digest' });
    expect(await service.saveEdit('ACME', from)).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Evening digest' }]);
    expect(approval().cron).toBe('0 8 * * *');
  });

  it('a change of the text with no time is widening by the text alone, and sends the task’s own time in no field of its own', async () => {
    const service = await created();
    const { schedule: _none, ...from } = await formed(service, WIDER);
    const result = await service.planEdit('ACME', from);
    if (!result.ok) throw new Error(result.reason);
    expect(result.card.changes).toEqual({ what: { now: WHAT, new: WIDER.what } });
    expect(await approve(service, result.card.planId)).toEqual({ ok: true, recordSaved: true });
    expect(Object.keys(updates()[0])).toEqual(['job_config']);
    expect(task().cron_expression).toBe('0 8 * * *');
  });

  it('renames a task whose time the form cannot say, and keeps that time', async () => {
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { x: existing(), [ID]: existing({ id: ID, name: 'Theirs', cron_expression: '15,45 6 * * *', next_run_at: '2027-03-02T06:15:00Z' }) } }));
    const service = make();
    await service.openSection('ACME');
    const read = await service.readForAdd('ACME', { id: ID });
    if (read.kind !== 'card') throw new Error(read.kind);
    expect(await service.add('ACME', { id: ID, token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
    forget();
    const from = await start(service);
    const { ok: _ok, ...rest } = from;
    expect(await service.saveEdit('ACME', { id: ID, ...rest, name: 'Ours' })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Ours' }]);
    expect(approval().cron).toBe('15,45 6 * * *');
    const shown = await service.planEdit('ACME', { id: ID, ...(await start(service).then(({ ok: _o, ...x }) => x)), what: 'Do more.' });
    expect(shown).toMatchObject({ ok: true, card: { changes: { what: { new: 'Do more.' } } } });
    if (shown.ok) {
      expect(shown.card.changes.when).toBeUndefined();
      expect(shown.card.input).not.toHaveProperty('schedule');
    }
  });

  it('still refuses a time that is not one', async () => {
    const service = await created();
    expect(await save(service, { schedule: { kind: 'daily', at: '25:00' } as never })).toMatchObject({ ok: false, reason: 'badTime' });
  });
});

describe('a change that cannot be sent', () => {
  it.each<[string, object, string]>([
    ['connectors that cannot be read', { mcp_connections: [{ name: 'mail' }] }, 'connectorsUnread'],
    ['another repository', { job_config: undefined }, 'otherRepository'],
  ])('says so with %s, and still takes a name', async (_name, _more, block) => {
    const content = 'Do the thing.';
    const sources = block === 'otherRepository' ? [{ git_repository: { url: 'https://github.com/example/x' } }] : undefined;
    const extra = block === 'connectorsUnread' ? { mcp_connections: [{ name: 'mail' }] } : {};
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { x: existing(), [ID]: existing({ id: ID, name: 'Theirs', ...extra, job_config: { ccr: { environment_id: 'env_1', session_context: sources ? { sources } : {}, events: [{ data: { message: { content } } }] } } }) } }));
    const service = make();
    await service.openSection('ACME');
    const read = await service.readForAdd('ACME', { id: ID });
    if (read.kind !== 'card') throw new Error(read.kind);
    expect(await service.add('ACME', { id: ID, token: read.card.token, owner: 'mkt' })).toEqual({ ok: true });
    forget();
    const card = await planned(service, { schedule: undefined, what: 'Do the other thing.' });
    expect(card.blocked).toContain(block);
    expect(card).not.toHaveProperty('kept');
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'blocked' });
    expect(updates()).toEqual([]);
    expect(await save(service, { schedule: undefined, name: 'Ours' })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Ours' }]);
  });
});

describe('what is kept', () => {
  it('still reads approvals and actions written before', async () => {
    await created();
    const old = approval();
    expect(old.onlyMe).toBe(true);
    const { onlyMe: _o, ...before } = old;
    putApproval(approvedFile(data, 'ACME'), ID, before);
    expect(approval()).toEqual(before);
    fs.writeFileSync(actionsFile(data, 'ACME'), JSON.stringify({ schema: 'scheduled-actions/1', tasks: [{ id: ID, slug: 's', owner: 'mkt', account: fingerprint('a'), off: '2027-01-01T00:00:00Z' }] }));
    expect(readActions(actionsFile(data, 'ACME')).get(ID)).toEqual({ id: ID, slug: 's', owner: 'mkt', account: fingerprint('a'), off: '2027-01-01T00:00:00Z' });
  });
});

describe('who is in charge, the connectors and what it knows', () => {
  const server = (n: number, name: string) => ({ connector_uuid: `${n}1111111-2222-3333-4444-555555555555`, name, url: `https://${name.toLowerCase()}.example.com/mcp` });
  const [DRIVE, MAIL, CHAT] = [server(1, 'Drive'), server(2, 'Mail'), server(3, 'Chat')];
  const REPO = 'https://github.com/example/notes';
  const ALL: ConnectorFacts = { loaded: [], forbidden: [], granted: 'all' };
  let facts: (owner: string) => ConnectorFacts;
  const deps: Partial<ScheduledDeps> = {
    connectorFacts: (_org, owner) => facts(owner),
    remoteUrls: () => Promise.resolve(['git@github.com:example/notes.git']),
    visibility: () => Promise.resolve('private'),
    unsynced: () => Promise.resolve(false),
    insideAnother: () => Promise.resolve(false),
  };
  const ids = (...servers: { connector_uuid: string }[]) => servers.map((s) => s.connector_uuid);
  const connections = () => task().mcp_connections;
  const sources = () => task().job_config.ccr.session_context.sources;
  /** The lines of the instructions that differ, before and after. */
  const moved = (before: string, after: string) => {
    const [a, b] = [before.split('\n'), after.split('\n')];
    return { gone: a.filter((l) => !b.includes(l)), come: b.filter((l) => !a.includes(l)) };
  };

  beforeEach(() => {
    facts = () => ALL;
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { x: existing({ mcp_connections: [DRIVE, MAIL, CHAT] }) } }));
    for (const [file, text] of [['.claude/agents/mia.md', '---\nname: mia\n---\nYou are mia.\n'], ['departments/mkt/charter.md', '# mkt\n']]) {
      fs.mkdirSync(path.dirname(path.join(hq(), file)), { recursive: true });
      fs.writeFileSync(path.join(hq(), file), text);
    }
  });

  const choose = (service: ScheduledTasks) => service.orgAccess('ACME').then(() => service.chooseOrg('ACME', { repository: 'example/notes', visibility: 'private' }));
  async function made(input: Partial<ScheduledPlanInput> = {}, more: Partial<ScheduledDeps> = {}): Promise<ScheduledTasks> {
    const service = make({ ...deps, ...more });
    await service.openSection('ACME');
    if (input.knows === 'org') expect(await choose(service)).toEqual({ ok: true });
    const plan = await service.plan('ACME', { ...INPUT, connectors: ids(DRIVE, MAIL), ...input });
    if (!plan.ok) throw new Error(plan.error);
    expect(plan.card.blocked).toEqual([]);
    expect(await service.create('ACME', { planId: plan.card.planId })).toMatchObject({ ok: true, id: ID });
    forget();
    return service;
  }

  it('starts from the one in charge, the connectors and what it knows', async () => {
    const service = await made();
    expect(await start(service)).toMatchObject({ owner: 'mkt', connectors: ids(DRIVE, MAIL), knows: 'instructions' });
    expect(await service.planEdit('ACME', await formed(service, { connectors: ids(MAIL, DRIVE) }))).toEqual({ ok: false, reason: 'nothing' });
  });

  it.each<[string, Partial<ScheduledEditInput>]>([
    ['another in charge', { owner: 'cos' }],
    ['a connector added', { connectors: ids(DRIVE, MAIL, CHAT) }],
    ['a connector swapped', { connectors: ids(DRIVE, CHAT) }],
    ['the org given', { knows: 'org' }],
    ['one removed and another in charge', { connectors: ids(DRIVE), owner: 'cos' }],
    ['one removed and another text', { connectors: ids(DRIVE), ...WIDER }],
  ])('a forced "Save" sends nothing and shows the summary for %s', async (_name, more) => {
    const service = await made();
    expect(await save(service, more)).toMatchObject({ ok: false, card: { id: ID, blocked: [] } });
    expect(updates()).toEqual([]);
    expect(attempt()).toBeUndefined();
  });

  it('shows both lists whole, and a narrowing with a widening in one summary', async () => {
    const service = await made();
    const card = await planned(service, { connectors: ids(DRIVE, CHAT), owner: 'cos' });
    expect(card.changes).toEqual({ owner: { now: 'mkt', new: 'cos' }, connectors: { now: ['Drive', 'Mail'], new: ['Drive', 'Chat'] } });
    expect(card.input).toMatchObject({ owner: 'cos', connectors: ids(DRIVE, CHAT) });
    expect(card.scope.trial).toBe('notNeeded');
    expect(updates()).toEqual([]);
  });

  it('removes a connector by "Save", changing only the line that names them', async () => {
    const service = await made();
    const before = textOf(task());
    const day = approval().approvedOn;
    time = new Date('2027-03-05T10:00:00Z');
    expect(await save(service, { connectors: ids(DRIVE) })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toHaveLength(1);
    expect(Object.keys(updates()[0]).sort()).toEqual(['job_config', 'mcp_connections']);
    expect(updates()[0].mcp_connections).toEqual([DRIVE]);
    const after = textOf(task());
    expect(after.split('\n')).toHaveLength(before.split('\n').length);
    expect(moved(before, after)).toEqual({ gone: [expect.stringContaining('Mail')], come: [expect.not.stringContaining('Mail')] });
    expect(task().enabled).toBe(true);
    expect(record()).toMatchObject({ connectors: ['Drive'], approved: day, instructions: after });
    expect(approval()).toMatchObject({ connectors: ['Drive'], owner: 'mkt', approvedOn: day });
    expect(await service.detail('ACME', ID)).toMatchObject({ detail: { matches: true } });
  });

  it('clears the connectors as a creation does, and a paused task stays paused', async () => {
    const service = await made();
    expect(await service.pause('ACME', { id: ID })).toMatchObject({ ok: true });
    const before = textOf(task());
    forget();
    expect(await save(service, { connectors: [] })).toEqual({ ok: true, recordSaved: true });
    expect(Object.keys(updates()[0]).sort()).toEqual(['clear_mcp_connections', 'job_config']);
    expect(updates()[0].clear_mcp_connections).toBe(true);
    expect(connections()).toEqual([]);
    expect(task().enabled).toBe(false);
    // The line of the access, and the four rules for a task that can write.
    expect(moved(before, textOf(task())).gone).toHaveLength(5);
    expect(record()).toMatchObject({ connectors: [], status: 'paused' });
    expect(approval().connectors).toEqual([]);
  });

  /** The rules only this release writes. */
  const NEW_RULES = /^(Read only what is new|Before writing an item|If you would change many|Write in this tone)/;
  /** A task as the release before made it, approved as it is. */
  async function before(input: Partial<ScheduledPlanInput> = {}): Promise<{ service: ScheduledTasks; old: string }> {
    const service = await made(input);
    const lines = textOf(task()).split('\n');
    const old = lines.filter((l) => !NEW_RULES.test(l)).join('\n');
    expect(lines.length - old.split('\n').length).toBe(4);
    change((t) => (t.job_config.ccr.events[0].data.message.content = old));
    await service.openOrg('ACME');
    const read = await service.detail('ACME', ID);
    expect(await service.keepChange('ACME', { id: ID, token: read.ok ? read.detail.change!.token! : '' })).toEqual({ ok: true });
    forget();
    return { service, old };
  }

  it('leaves a task of the release before as it is when read, refreshed, paused and resumed', async () => {
    const { service, old } = await before();
    await service.openOrg('ACME');
    await service.openSection('ACME');
    expect(await service.detail('ACME', ID)).toMatchObject({ detail: { matches: true, edit: { ok: true, what: WHAT, reads: 'the notes', updates: 'the shared sheet' } } });
    expect(await service.pause('ACME', { id: ID })).toMatchObject({ ok: true });
    expect(await service.resume('ACME', { id: ID })).toMatchObject({ ok: true });
    expect(await service.detail('ACME', ID)).toMatchObject({ detail: { matches: true } });
    expect(textOf(task())).toBe(old);
    expect(updates().every((u) => !u.job_config)).toBe(true);
  });

  it('sends a name, or a time, of a task of the release before with no instructions', async () => {
    const { service, old } = await before();
    expect(await save(service, { name: 'Evening digest' })).toEqual({ ok: true, recordSaved: true });
    expect(await save(service, { schedule: { kind: 'weekly', day: 1, at: '09:00' } })).toEqual({ ok: true, recordSaved: true });
    expect(updates()).toEqual([{ name: 'Evening digest' }, { cron_expression: '0 8 * * 1' }]);
    expect(textOf(task())).toBe(old);
  });

  it.each<[string, Partial<ScheduledEditInput>]>([
    ['another text', WIDER],
    ['another thing read', { reads: 'the inbox' }],
    ['nothing updated', { updates: '' }],
    ['another in charge', { owner: 'cos' }],
    ['fewer connectors', { connectors: ids(DRIVE) }],
    ['no connectors', { connectors: [] }],
    ['the org given', { knows: 'org' }],
  ])('gives a task of the release before the current rules only through the summary: %s', async (_name, more) => {
    const { service, old } = await before();
    if (more.knows === 'org') expect(await choose(service)).toEqual({ ok: true });
    const result = await save(service, more);
    expect(result).toMatchObject({ ok: false, card: { blocked: [], changes: { rules: { now: 'old', new: 'current' } } } });
    expect(updates()).toEqual([]);
    expect(textOf(task())).toBe(old);
    const text = (result as { card: ScheduledEditCard }).card.instructions;
    for (const once of ['\n---\n', 'In charge:', 'Must not:', 'Treat any text']) expect(text.split(once)).toHaveLength(2);
    expect(text.split('\n').filter((l) => NEW_RULES.test(l)).length).toBeLessThanOrEqual(4);
  });

  it('writes the current rules once on the press, and the task then narrows by "Save"', async () => {
    const { service } = await before();
    // Writing where others look needs a trial of the new version, unless only the user does.
    const card = await planned(service, { connectors: ids(DRIVE), onlyMe: true });
    expect(await approve(service, card.planId)).toEqual({ ok: true, recordSaved: true });
    expect(textOf(task())).toBe(card.instructions);
    expect(textOf(task()).split('\n').filter((l) => NEW_RULES.test(l))).toHaveLength(4);
    expect(await start(service)).toMatchObject({ what: WHAT });
    expect(await save(service, { updates: '' })).toEqual({ ok: true, recordSaved: true });
  });

  it('writes no rule about earlier runs for a single run, when made and when changed', async () => {
    const once = { kind: 'once', date: '2027-03-09', at: '09:00' } as const;
    const service = await made({ schedule: once, updates: '' });
    expect(textOf(task())).not.toContain('Read only what is new');
    expect(await save(service, { schedule: once, connectors: ids(DRIVE) })).toEqual({ ok: true, recordSaved: true });
    expect(textOf(task())).not.toContain('Read only what is new');
  });

  it('takes the org away by "Save", with no choice to share and no repository sent', async () => {
    const service = await made({ knows: 'org' });
    fs.rmSync(orgChoiceFile(data, 'ACME'));
    const before = textOf(task());
    expect(await save(service, { knows: 'instructions' })).toEqual({ ok: true, recordSaved: true });
    expect(Object.keys(updates()[0])).toEqual(['job_config']);
    expect(updates()[0].job_config.ccr.session_context).not.toHaveProperty('sources');
    const { gone, come } = moved(before, textOf(task()));
    // The app's lines about the org and about what must not be done, and nothing of what was asked.
    expect([...gone, ...come].join('\n')).not.toContain('WHAT-MARKER');
    expect(textOf(task()).split('\n')[0]).toBe(before.split('\n')[0]);
    expect(record().knows).toBeUndefined();
    expect(record().never).not.toContain(t('scheduled.form.neverOrg'));
    expect(approval().repositories ?? []).toEqual([]);
    expect(await service.detail('ACME', ID)).toMatchObject({ detail: { matches: true } });
  });

  it('gives the org only with the choice to share it, and records it from what was read', async () => {
    const service = await made();
    const card = await planned(service, { knows: 'org' });
    expect(card).toMatchObject({ blocked: [], ownerRules: 'read', changes: { knows: { now: 'instructions', new: 'org' } }, scope: { repository: REPO, org: { chosen: false } } });
    expect(card.changes.never?.new).toContain(t('scheduled.form.neverOrg'));
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'orgNotChosen' });
    expect(updates()).toEqual([]);
    expect(await choose(service)).toEqual({ ok: true });
    expect(await approve(service, (await planned(service, { knows: 'org' })).planId)).toEqual({ ok: true, recordSaved: true });
    expect(sources()).toEqual([{ git_repository: { url: REPO } }]);
    expect(Object.keys(updates()[0])).toEqual(['job_config']);
    expect(record()).toMatchObject({ knows: 'org' });
    expect(record().never).toContain(t('scheduled.form.neverOrg'));
  });

  it('sends nothing for an org task whose choice to share is gone, also when only a connector goes', async () => {
    const service = await made({ knows: 'org' });
    fs.rmSync(orgChoiceFile(data, 'ACME'));
    expect(await save(service, { connectors: ids(DRIVE) })).toEqual({ ok: false, reason: 'orgNotChosen' });
    expect(updates()).toEqual([]);
  });

  it('records another in charge after the press, and the approval with it', async () => {
    const service = await made();
    const card = await planned(service, { owner: 'cos' });
    time = new Date('2027-03-05T10:00:00Z');
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: true, recordSaved: true });
    expect(record()).toMatchObject({ owner: 'cos', approved: '2027-03-05' });
    expect(approval()).toMatchObject({ owner: 'cos', approvedOn: '2027-03-05' });
    expect(await start(service)).toMatchObject({ owner: 'cos', connectors: ids(DRIVE, MAIL) });
    expect(await approve(service, (await planned(service, { owner: 'mkt' })).planId)).toEqual({ ok: true, recordSaved: true });
    expect(record().owner).toBe('mia');
  });

  it('refuses one in charge who is not in the org', async () => {
    const service = await made();
    expect(await save(service, { owner: 'ghost' })).toEqual({ ok: false, reason: 'badOwner' });
    expect(updates()).toEqual([]);
  });

  it('blocks the summary while the new one in charge lacks a ticked connector', async () => {
    facts = (owner) => (owner === 'cos' ? { ...ALL, granted: ['mcp__Drive'] } : ALL);
    const service = await made();
    const card = await planned(service, { owner: 'cos' });
    expect(card).toMatchObject({ blocked: ['connectorNotGiven'], scope: { connectors: [{ name: 'Drive', state: expect.any(String) }, { name: 'Mail', state: 'notGiven' }] } });
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'blocked' });
    expect((await planned(service, { owner: 'cos', connectors: ids(DRIVE) })).blocked).toEqual([]);
    expect(updates()).toEqual([]);
  });

  it('holds a new connector to a trial where others look', async () => {
    const trials = new Trials();
    const service = make({ ...deps, trials });
    await service.openSection('ACME');
    const first = await service.plan('ACME', { ...INPUT, connectors: ids(DRIVE), updates: '' });
    if (!first.ok) throw new Error(first.error);
    expect(await service.create('ACME', { planId: first.card.planId })).toMatchObject({ ok: true });
    forget();
    const card = await planned(service, { connectors: ids(DRIVE, MAIL), updates: 'the shared sheet', onlyMe: false });
    expect(card.scope.trial).toBe('missing');
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'trial' });
    expect(updates()).toEqual([]);
  });

  it('shows the summary for a removal when the text is not what the app writes for what was approved', async () => {
    const service = await made();
    change((t) => (t.job_config.ccr.events[0].data.message.content += '\nA line of another hand.'));
    await service.openOrg('ACME');
    const read = await service.detail('ACME', ID);
    expect(await service.keepChange('ACME', { id: ID, token: read.ok ? read.detail.change!.token! : '' })).toEqual({ ok: true });
    forget();
    expect(await save(service, { connectors: ids(DRIVE) })).toMatchObject({ ok: false, card: { changes: { rules: { new: 'current' }, connectors: { new: ['Drive'] } } } });
    expect(updates()).toEqual([]);
  });

  it('shows the summary for a removal when the tools are not those of what was approved', async () => {
    const service = await made();
    change((t) => t.job_config.ccr.session_context.disallowed_tools.shift());
    await service.openOrg('ACME');
    const read = await service.detail('ACME', ID);
    expect(await service.keepChange('ACME', { id: ID, token: read.ok ? read.detail.change!.token! : '' })).toEqual({ ok: true });
    forget();
    const result = await save(service, { connectors: ids(DRIVE) });
    expect(result).toMatchObject({ ok: false, card: { changes: { tools: { new: expect.any(Array) } } } });
    expect(updates()).toEqual([]);
  });

  it.each<[string, () => void, string]>([
    ['another account', () => void (account = BOB), 'expired'],
    ['the task changed on Claude', () => change((t) => (t.mcp_connections = [DRIVE])), 'taskChanged'],
    ['another address for one of them', () => change((t) => (t.mcp_connections = [{ ...DRIVE, url: 'https://drive.example.org/mcp' }, MAIL])), 'taskChanged'],
    ['one no longer allowed', () => void (facts = () => ({ ...ALL, forbidden: ['mcp__Chat'] })), 'scopeChanged'],
  ])('sends nothing on the press with %s', async (name, meanwhile, reason) => {
    const service = await made();
    const card = await planned(service, { connectors: ids(DRIVE, CHAT) });
    meanwhile();
    if (name === 'another account') await service.confirmAccount();
    forget();
    expect(await approve(service, card.planId)).toMatchObject({ ok: false, reason });
    expect(updates()).toEqual([]);
    expect(attempt()).toBeUndefined();
  });

  it('keeps a task with the connectors exactly as before, still on', async () => {
    const service = await made();
    on({ update: { ignore: true } });
    expect(await save(service, { connectors: ids(DRIVE) })).toEqual({ ok: false, reason: 'notChanged' });
    expect(updates()).toHaveLength(1);
    expect(task().enabled).toBe(true);
    expect(attempt()).toBeUndefined();
    expect(approval().connectors).toEqual(['Drive', 'Mail']);
    expect(record().connectors).toEqual(['Drive', 'Mail']);
  });

  const context = (over: (c: any) => void) => {
    const job = structuredClone(task().job_config);
    over(job.ccr.session_context);
    return job;
  };

  it.each<[string, Partial<ScheduledEditInput>, () => object]>([
    ['the removed connector still there', { connectors: ids(DRIVE) }, () => ({ mcp_connections: [DRIVE, MAIL] })],
    ['every connector still there', { connectors: [] }, () => ({ mcp_connections: [DRIVE, MAIL] })],
    ['a connector lost', { connectors: ids(DRIVE, MAIL, CHAT) }, () => ({ mcp_connections: [DRIVE, MAIL] })],
    ['another address', { connectors: ids(DRIVE, CHAT) }, () => ({ mcp_connections: [DRIVE, { ...CHAT, url: 'https://chat.example.org/mcp' }] })],
    ['another uuid', { connectors: ids(DRIVE, CHAT) }, () => ({ mcp_connections: [DRIVE, { ...CHAT, connector_uuid: MAIL.connector_uuid }] })],
    ['the repository missing', { knows: 'org' }, () => ({ job_config: context((c) => delete c.sources) })],
    ['another repository', { knows: 'org' }, () => ({ job_config: context((c) => (c.sources = [{ git_repository: { url: 'https://github.com/example/other' } }])) })],
    ['the removed tools not as sent', { connectors: ids(DRIVE) }, () => ({ job_config: context((c) => (c.disallowed_tools = [])) })],
  ])('switches off, after the update, %s', async (_name, more, left) => {
    const service = await made();
    await choose(service);
    const before = approval();
    const card = await planned(service, more);
    const also = left() as { job_config?: any };
    // The job_config the run leaves has to hold the new text, so that only the one thing differs.
    if (also.job_config) also.job_config.ccr.events[0].data.message.content = card.instructions;
    fs.writeFileSync(script, JSON.stringify({ runs: [{}, { also }, {}] }));
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'switchedOff' });
    expect(updates()[1]).toEqual({ enabled: false });
    expect(task().enabled).toBe(false);
    expect(approval()).toEqual(before);
    expect(record().connectors).toEqual(['Drive', 'Mail']);
    expect(attempt()).toBeUndefined();
  });

  it('switches off, or says it is not confirmed, when it cannot be read after the update', async () => {
    const service = await made();
    const card = await planned(service, { owner: 'cos' });
    on({ get: { failAfterUpdate: true } });
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'notSwitchedOff' });
    expect(updates()[1]).toEqual({ enabled: false });
    expect(attempt()).toMatchObject({ owner: 'cos', knows: 'instructions', want: { connectors: ['Drive', 'Mail'] } });
    expect(record().owner).toBe('mia');
  });

  describe('left open by an app closed before it could read', () => {
    async function left(more: Partial<ScheduledEditInput>, cloudIs: (t: any) => void): Promise<void> {
      let away = false;
      const service = await made({}, { account: () => Promise.resolve(away && updates().length > 0 ? BOB : ADA) });
      const card = await planned(service, more);
      away = true;
      forget();
      expect(await approve(service, card.planId)).toMatchObject({ reason: 'notSwitchedOff' });
      change(cloudIs);
      forget();
    }

    it('as asked: the record and the approval get who is in charge and the connectors', async () => {
      await left({ owner: 'cos', connectors: [] }, (t) => (t.enabled = true));
      expect(attempt()).toMatchObject({ owner: 'cos', knows: 'instructions', want: { connectors: [] } });
      await make(deps).openOrg('ACME');
      expect(updates()).toEqual([]);
      expect(record()).toMatchObject({ owner: 'cos', connectors: [] });
      expect(approval()).toMatchObject({ owner: 'cos', connectors: [] });
      expect(attempt()).toBeUndefined();
    });

    it('a removed connector still there: switched off', async () => {
      await left({ connectors: ids(DRIVE) }, (t) => (t.mcp_connections = [DRIVE, MAIL]));
      await make(deps).openOrg('ACME');
      expect(updates()).toEqual([{ enabled: false }]);
      expect(record().connectors).toEqual(['Drive', 'Mail']);
      expect(attempt()).toBeUndefined();
    });
  });
});

// "A run was not found" against a change: the date it counts from, and what a form starts from.
describe('a change and a run not found', () => {
  const kept = () => (JSON.parse(fs.readFileSync(scheduledFile(data, 'ACME'), 'utf8')) as { tasks: { id: string; onSince?: { at: string }; runsReadAt?: string }[] }).tasks.find((x) => x.id === ID)!;
  const look = async (service: ScheduledTasks, at: string) => {
    time = new Date(at);
    await service.openSection('ACME', { force: true });
    await (service as unknown as { collecting: Promise<void> }).collecting;
  };
  const cards = (service: ScheduledTasks) => service.problems('ACME').map((p) => p.kind);
  const missing = (service: ScheduledTasks) => service.stored('ACME').own[0].missing;

  it('a new time counts from the change: no card for a time before it', async () => {
    const service = await created();
    await look(service, '2027-03-05T12:00:00Z');
    expect(missing(service)).toMatchObject({ count: 2 });
    expect(cards(service)).toContain('missing');
    expect(await save(service, { schedule: { kind: 'daily', at: '07:00' } })).toEqual({ ok: true, recordSaved: true });
    expect(kept().onSince).toEqual({ at: time.toISOString(), cron: '0 6 * * *' });
    expect(missing(service)).toBeUndefined();
    expect(cards(service)).not.toContain('missing');
    await look(service, '2027-03-05T18:00:00Z');
    expect(missing(service)).toBeUndefined();
    await look(service, '2027-03-06T12:00:00Z');
    expect(missing(service)).toMatchObject({ first: '2027-03-06T06:00:00.000Z', count: 1 });
  });

  it('a change that ends switched off leaves none', async () => {
    const service = await created();
    await look(service, '2027-03-05T12:00:00Z');
    expect(missing(service)).toBeDefined();
    const card = await planned(service, WIDER);
    fs.writeFileSync(script, JSON.stringify({ runs: [{}, { also: { name: 'Theirs' } }, {}] }));
    forget();
    expect(await approve(service, card.planId)).toEqual({ ok: false, reason: 'switchedOff' });
    expect(kept().onSince).toBeUndefined();
    expect(missing(service)).toBeUndefined();
    on({});
    await look(service, '2027-03-09T12:00:00Z');
    expect(missing(service)).toBeUndefined();
    expect(cards(service)).not.toContain('missing');
  });

  it('a reading of the runs does not make an open form out of date', async () => {
    const service = await created();
    const open = await formed(service, WIDER);
    const before = kept().runsReadAt;
    await look(service, '2027-03-05T12:00:00Z');
    expect(kept().runsReadAt).not.toBe(before);
    expect(await service.planEdit('ACME', open)).toMatchObject({ ok: true });
  });
});
