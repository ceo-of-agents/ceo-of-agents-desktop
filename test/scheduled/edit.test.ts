/* eslint-disable @typescript-eslint/no-explicit-any -- requests are bent on purpose here */
// Changing a task in main: what widens, the strict request, the hook and the gate. The fake is the only Claude. Invented data.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { callHash, callInput, isAskedCall, type ScheduledCall } from '../../src/main/scheduled/call';
import { isEditBody } from '../../src/main/scheduled/edit-body';
import { widens } from '../../src/main/scheduled/edit-rules';
import { createBody, NO_SCOPE } from '../../src/main/scheduled/plan';
import { runScheduledCall, type RunOptions } from '../../src/main/scheduled/run';
import { editInputOf } from '../../src/shared/scheduled-edit';
import { HOOK } from './hook-script';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-scheduled.mjs');
const version = createBody({ name: 'NAME-MARKER digest', time: { cron_expression: '0 8 * * *' }, environment: 'env_1', model: 'claude-x', instructions: 'Summarise the WHAT-MARKER notes.', uuid: '0b7a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', scope: NO_SCOPE });
const BODY = { name: version.name, job_config: version.job_config };
const CALL: Extract<ScheduledCall, { action: 'edit' }> = { action: 'edit', id: 'trig_a', body: BODY, version, scope: NO_SCOPE };

describe('what widens', () => {
  const old = { what: 'a', reads: 'x', updates: 'sheet', cron: '0 8 * * *', owner: 'mkt', connectors: ['u1', 'u2'], knows: 'instructions' as const };
  it.each<[string, object, boolean]>([
    ['nothing', {}, false],
    ['another text', { what: 'b' }, true],
    ['another thing read', { reads: 'y' }, true],
    ['reads not stated any more', { reads: undefined }, true],
    ['reads none', { reads: '' }, true],
    ['updates emptied', { updates: '' }, false],
    ['updates elsewhere', { updates: 'other' }, true],
    ['updates not stated any more', { updates: undefined }, true],
    ['fewer runs', { cron: '0 8 * * 1' }, false],
    ['as many runs at another time', { cron: '0 9 * * *' }, false],
    ['more runs', { cron: '0 8,9 * * *' }, true],
    ['narrower and wider at once', { updates: '', what: 'b' }, true],
    ['another in charge', { owner: 'cos' }, true],
    ['a connector added', { connectors: ['u1', 'u2', 'u3'] }, true],
    ['a connector swapped', { connectors: ['u1', 'u3'] }, true],
    ['connectors only removed', { connectors: ['u1'] }, false],
    ['every connector removed', { connectors: [] }, false],
    ['the same connectors, written otherwise', { connectors: ['U2', 'u1'] }, false],
    ['the org given', { knows: 'org' }, true],
    ['a connector removed and the org given', { connectors: ['u1'], knows: 'org' }, true],
  ])('%s', (_name, more, wider) => {
    expect(widens(old, { ...old, ...more })).toBe(wider);
  });

  it('takes the org away as narrowing', () => {
    expect(widens({ ...old, knows: 'org' }, { ...old, knows: 'instructions' })).toBe(false);
  });

  it('counts from not stated to anything, and runs beyond those approved', () => {
    expect(widens({ what: 'a' }, { what: 'a', updates: '' })).toBe(true);
    expect(widens({ what: 'a', cron: '0 8 * * *' }, { what: 'a', cron: '0 9 * * *' }, '0 8 * * 1')).toBe(true);
  });
});

describe('the input', () => {
  const input = { id: 'trig_a', base: 'b', name: ' N ', what: 'w\r\nx', schedule: { kind: 'daily', at: '09:00' } };
  it('is cleaned as that of a new task', () => {
    expect(editInputOf({ ...input, updates: '  ' })).toEqual({ ok: true, input: { ...input, name: 'N', what: 'w\nx', updates: '' } });
  });
  it('takes who is in charge, the connectors and what it knows, cleaned as those of a new task', () => {
    const uuid = '11111111-2222-3333-4444-555555555555';
    expect(editInputOf({ ...input, owner: ' mkt\n', connectors: [uuid, uuid.toUpperCase()], knows: 'org' })).toEqual({ ok: true, input: { ...input, name: 'N', what: 'w\nx', owner: 'mkt', connectors: [uuid], knows: 'org' } });
  });
  it.each<[string, unknown, object]>([
    ['enabled', true, { error: 'badInput' }],
    ['repository', 'https://github.com/example/x', { error: 'badInput' }],
    ['owner', ' ', { error: 'missing', field: 'owner' }],
    ['connectors', ['Drive'], { error: 'badInput', field: 'connectors' }],
    ['connectors', 'x', { error: 'badInput', field: 'connectors' }],
    ['knows', 'all', { error: 'badInput', field: 'knows' }],
  ])('refuses %s as %s', (key, value, why) => {
    expect(editInputOf({ ...input, [key]: value })).toEqual({ ok: false, ...why });
  });
});

describe('the body of a change', () => {
  it.each<[string, unknown]>([
    ['a name alone', { name: 'New name' }],
    ['a time alone', { cron_expression: '0 9 * * *' }],
    ['a single time alone', { run_once_at: '2027-03-09T08:00:00Z' }],
  ])('takes %s', (_name, body) => {
    expect(isEditBody(body)).toBe(true);
  });

  it('takes the parts of its version', () => {
    expect(isEditBody(BODY, version, NO_SCOPE)).toBe(true);
    expect(isEditBody({ job_config: version.job_config }, version, NO_SCOPE)).toBe(true);
  });

  const config = (change: (c: any) => void) => {
    const job = structuredClone(version.job_config) as any;
    change(job.ccr);
    return { job_config: job };
  };
  it.each<[string, unknown]>([
    ['nothing', {}],
    ['an array', []],
    ['enabled', { name: 'N', enabled: true }],
    ['the connectors with no job_config', { name: 'N', clear_mcp_connections: true }],
    ['another key', { name: 'N', prompt: 'x' }],
    ['an empty name', { name: '' }],
    ['a name not clean', { name: ' N' }],
    ['a long name', { name: 'n'.repeat(101) }],
    ['two times', { cron_expression: '0 9 * * *', run_once_at: '2027-03-09T08:00:00Z' }],
    ['a bad time', { cron_expression: 'often' }],
    ['a name that is not the version’s', { ...BODY, name: 'Other' }],
    ['a time that is not the version’s', { ...BODY, cron_expression: '0 9 * * *' }],
    ['one character of the text', config((c) => (c.events[0].data.message.content += '.'))],
    ['a tool missing', config((c) => c.session_context.disallowed_tools.pop())],
    ['another environment', config((c) => (c.environment_id = 'env_2'))],
    ['another model', config((c) => (c.session_context.model = 'claude-y'))],
    ['a repository', config((c) => (c.session_context.sources = [{ git_repository: { url: 'https://github.com/example/x' } }]))],
  ])('refuses %s', (_name, body) => {
    expect(isEditBody(body, version, NO_SCOPE)).toBe(false);
  });

  it('refuses a job_config with no version', () => {
    expect(isEditBody({ job_config: version.job_config })).toBe(false);
  });
});

const DRIVE = { uuid: '11111111-2222-3333-4444-555555555555', name: 'Drive', url: 'https://drive.example.com/mcp' };
const MAIL = { uuid: '99999999-2222-3333-4444-555555555555', name: 'Mail', url: 'https://mail.example.com/mcp' };
const REPO = 'https://github.com/example/notes';
const REACHING = { connectors: [DRIVE, MAIL], others: ['Chat'], repository: REPO };
const reaching = createBody({ name: 'NAME-MARKER digest', time: { cron_expression: '0 8 * * *' }, environment: 'env_1', instructions: 'Summarise the WHAT-MARKER notes.', uuid: '0b7a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', scope: REACHING });
const cleared = createBody({ name: 'N', time: { cron_expression: '0 8 * * *' }, environment: 'env_1', instructions: 'i', uuid: '0b7a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', scope: NO_SCOPE });
const LIST = reaching.mcp_connections!;
const SENT = { mcp_connections: LIST, job_config: reaching.job_config };

describe('the body of a change of the connectors and the repository', () => {
  const bent = (change: (b: any) => void) => {
    const body = structuredClone(SENT) as any;
    change(body);
    return body;
  };
  const sources = (b: any) => b.job_config.ccr.session_context;

  it('takes exactly those of its version, and "none" only when it has none', () => {
    expect(isEditBody(SENT, reaching, REACHING)).toBe(true);
    expect(isEditBody(bent((b) => (b.mcp_connections = b.mcp_connections.map((c: any) => ({ url: c.url, name: c.name, connector_uuid: c.connector_uuid })))), reaching, REACHING)).toBe(true);
    expect(isEditBody({ clear_mcp_connections: true, job_config: cleared.job_config }, cleared, NO_SCOPE)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['a connector altered', bent((b) => (b.mcp_connections[0].name = 'Drive2'))],
    ['a connector with one key more', bent((b) => (b.mcp_connections[0].extra = 1))],
    ['a connector added', bent((b) => b.mcp_connections.push({ connector_uuid: '88888888-2222-3333-4444-555555555555', name: 'Chat', url: 'https://chat.example.com/mcp' }))],
    ['a connector removed', bent((b) => b.mcp_connections.pop())],
    ['the connectors in another order', bent((b) => b.mcp_connections.reverse())],
    ['another address', bent((b) => (b.mcp_connections[0].url = 'https://drive.example.org/mcp'))],
    ['another uuid', bent((b) => (b.mcp_connections[0].connector_uuid = MAIL.uuid))],
    ['an empty list', bent((b) => (b.mcp_connections = []))],
    ['"none" with a list present', bent((b) => (b.clear_mcp_connections = true))],
    ['"none" in place of the list', bent((b) => (delete b.mcp_connections, (b.clear_mcp_connections = true)))],
    ['the connectors with no job_config', { mcp_connections: LIST }],
    ['another repository', bent((b) => (sources(b).sources = [{ git_repository: { url: 'https://github.com/example/other' } }]))],
    ['one repository more', bent((b) => sources(b).sources.push({ git_repository: { url: 'https://github.com/example/other' } }))],
    ['the repository taken out', bent((b) => delete sources(b).sources)],
  ])('refuses %s', (_name, body) => {
    expect(isEditBody(body, reaching, REACHING)).toBe(false);
    const call: ScheduledCall = { action: 'edit', id: 'trig_a', body: body as any, version: reaching, scope: REACHING };
    expect(callHash({ action: 'update', trigger_id: 'trig_a', body })).not.toBe(callHash(callInput({ ...call, body: SENT })));
  });

  it.each<[string, unknown]>([
    ['a list where it has none', { mcp_connections: LIST, job_config: cleared.job_config }],
    ['"none" as another value', { clear_mcp_connections: 1, job_config: cleared.job_config }],
  ])('refuses, of one with no connector, %s', (_name, body) => {
    expect(isEditBody(body, cleared, NO_SCOPE)).toBe(false);
  });
});

describe('the one call', () => {
  let tmp: string;
  let callLog: string;
  let cloud: string;
  let script: string;
  let broker: PermissionBroker;
  type Entry = { argv?: string[]; env?: object; decision?: string; hook?: string };
  const entries = (): Entry[] => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : []);
  const task = () => JSON.parse(fs.readFileSync(cloud, 'utf8')).tasks.trig_a;
  const on = (update: object) => fs.writeFileSync(script, JSON.stringify({ runs: [{}], on: { update } }));
  const spawned: { args: string[]; env: unknown }[] = [];

  vi.setConfig({ testTimeout: 40_000 });

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-edit-'));
    [callLog, cloud, script] = ['calls.jsonl', 'cloud.json', 'script.json'].map((n) => path.join(tmp, n));
    fs.writeFileSync(cloud, JSON.stringify({ tasks: { trig_a: { id: 'trig_a', name: 'Old', enabled: false } } }));
    on({});
    spawned.length = 0;
    broker = new PermissionBroker();
    await broker.start(defaultSocketPath());
  });
  afterEach(async () => {
    await broker.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const options = (): RunOptions => ({
    spawn: (cmd, args, opts) => {
      spawned.push({ args: [cmd, ...args], env: opts.env });
      return spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_SCRIPT: script, FAKE_DATA: cloud } });
    },
    claudePath: FAKE,
    model: 'sonnet',
    broker,
    serverScript: '/app/permission-server.js',
    hookScript: HOOK,
    nodePath: process.execPath,
    tmpRoot: tmp,
    hqPaths: [],
    timeoutMs: 15_000,
  });

  it.each(['as an object', 'as the same text'])('is allowed once, %s, with nothing of the task on a command line', async (how) => {
    on({ second: true, ...(how === 'as the same text' ? { alter: 'sameString' } : {}) });
    expect(await runScheduledCall(options(), CALL)).toMatchObject({ ok: false, reason: 'unexpectedCall' });
    expect(task()).toMatchObject({ name: 'NAME-MARKER digest', enabled: false });
    expect(entries().filter((e) => e.decision === 'allow')).toHaveLength(1);
    expect(JSON.stringify(spawned)).not.toMatch(/WHAT-MARKER|NAME-MARKER/);
  });

  it.each(['id', 'enabled', 'name', 'time', 'string', 'key', 'lock', 'create'])('is denied altered in %s', async (alter) => {
    on({ alter });
    expect(await runScheduledCall(options(), CALL)).toMatchObject({ ok: false, reason: 'unexpectedCall' });
    expect(task()).toEqual({ id: 'trig_a', name: 'Old', enabled: false });
  });

  it('is denied without the mark of the hook', async () => {
    on({ hook: 'ignored' });
    await runScheduledCall(options(), CALL);
    expect(entries().filter((e) => e.decision).map((e) => e.decision)).toEqual(['deny']);
    expect(task().name).toBe('Old');
  });

  it.each<[string, ScheduledCall]>([
    ['enabled added', { ...CALL, body: { ...BODY, enabled: true } as any }],
    ['no version', { action: 'edit', id: 'trig_a', body: BODY }],
    ['a text that is not the version’s', { ...CALL, body: { job_config: { ccr: { ...version.job_config.ccr, environment_id: 'env_2' } } } }],
    ['a bad id', { ...CALL, id: 'a b' }],
  ])('starts no process with %s', async (_name, call) => {
    expect(await runScheduledCall(options(), call)).toMatchObject({ ok: false });
    expect(spawned).toEqual([]);
  });

  const REACH: ScheduledCall = { action: 'edit', id: 'trig_a', body: SENT, version: reaching, scope: REACHING };

  it('with connectors and a repository is allowed once', async () => {
    on({ second: true });
    expect(await runScheduledCall(options(), REACH)).toMatchObject({ ok: false, reason: 'unexpectedCall' });
    expect(task().mcp_connections).toEqual(LIST);
    expect(entries().filter((e) => e.decision === 'allow')).toHaveLength(1);
    expect(JSON.stringify(spawned)).not.toMatch(/drive\.example|WHAT-MARKER/);
  });

  it('with connectors is denied altered', async () => {
    on({ alter: 'connectors' });
    expect(await runScheduledCall(options(), REACH)).toMatchObject({ ok: false, reason: 'unexpectedCall' });
    expect(task()).toEqual({ id: 'trig_a', name: 'Old', enabled: false });
  });

  it('is the only update that carries such a body', async () => {
    expect(await runScheduledCall(options(), { action: 'update', id: 'trig_a', body: { name: 'N' } as any })).toMatchObject({ ok: false });
    expect(spawned).toEqual([]);
    expect(isAskedCall({ action: 'create', body: BODY }, CALL)).toBe(false);
    expect(callHash(callInput(CALL))).not.toBe(callHash({ action: 'update', trigger_id: 'trig_b', body: BODY }));
  });
});
