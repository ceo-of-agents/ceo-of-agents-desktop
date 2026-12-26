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
  const old = { what: 'a', reads: 'x', updates: 'sheet', cron: '0 8 * * *' };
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
  ])('%s', (_name, more, wider) => {
    expect(widens(old, { ...old, ...more })).toBe(wider);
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
  it.each(['owner', 'connectors', 'knows', 'enabled'])('refuses one that carries %s', (key) => {
    expect(editInputOf({ ...input, [key]: 'x' })).toEqual({ ok: false, error: 'badInput' });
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
    ['the connectors', { name: 'N', clear_mcp_connections: true }],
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

  it('is the only update that carries such a body', async () => {
    expect(await runScheduledCall(options(), { action: 'update', id: 'trig_a', body: { name: 'N' } as any })).toMatchObject({ ok: false });
    expect(spawned).toEqual([]);
    expect(isAskedCall({ action: 'create', body: BODY }, CALL)).toBe(false);
    expect(callHash(callInput(CALL))).not.toBe(callHash({ action: 'update', trigger_id: 'trig_b', body: BODY }));
  });
});
