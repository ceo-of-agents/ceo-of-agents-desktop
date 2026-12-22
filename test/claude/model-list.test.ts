import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { modelListArgs, parseModels, runModelList, type ModelListRunOptions } from '../../src/main/claude/model-list';

// A stand-in for Claude Code: it records what it got and answers as the test script says. No real binary is run.
const FAKE = `
const fs = require('fs');
const [script, log] = [process.env.FAKE_SCRIPT, process.env.FAKE_LOG];
let buf = '';
process.stdin.on('data', (c) => {
  buf += c;
  if (!buf.includes('\\n')) return;
  const req = JSON.parse(buf.slice(0, buf.indexOf('\\n')));
  fs.writeFileSync(log, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), req, stdin: buf }));
  const s = JSON.parse(fs.readFileSync(script, 'utf8'));
  // One write: the reader stops this process at the response, so a line written after it could be lost.
  process.stdout.write(s.lines.map((line) => line.replaceAll('$ID', req.request_id) + '\\n').join(''));
  if (s.exit !== undefined) process.exit(s.exit);
});
setInterval(() => {}, 1000);
`;

const MODELS = [
  { value: 'default', displayName: 'Default', resolvedModel: 'claude-large-9' },
  { value: 'large', displayName: 'Large 9', description: 'For hard work', resolvedModel: 'claude-large-9', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
  { value: 'small', displayName: 'Small 9', overflow: true },
];
// Each run starts a real Node process (some tests several), which takes seconds on a loaded computer. These are only the
// limits of a hang: no passing test waits for them.
const RUN_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 120_000;

const answer = (response: unknown, subtype = 'success', id = '$ID') => JSON.stringify({ type: 'control_response', response: { subtype, request_id: id, response } });

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-models-'));
  fs.writeFileSync(path.join(tmp, 'fake.js'), FAKE);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function run(lines: string[], extra: { exit?: number } = {}, over: Partial<ModelListRunOptions> = {}) {
  fs.writeFileSync(path.join(tmp, 'script.json'), JSON.stringify({ lines, ...extra }));
  return runModelList({
    spawn: (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_SCRIPT: path.join(tmp, 'script.json'), FAKE_LOG: path.join(tmp, 'log.json') } }),
    claudePath: path.join(tmp, 'fake.js'),
    cwd: tmp,
    timeoutMs: RUN_TIMEOUT_MS,
    ...over,
  });
}

describe('runModelList', { timeout: TEST_TIMEOUT_MS }, () => {
  it('sends only initialize, takes the matching response and stops the process', async () => {
    const system = JSON.stringify({ type: 'system', subtype: 'status' });
    const r = await run([system, 'not json', answer({ models: [] }, 'success', 'other'), answer({ models: MODELS, account: { email: 'x@example.com' } })]);
    expect(r).toEqual({ ok: true, models: MODELS });
    const log = JSON.parse(fs.readFileSync(path.join(tmp, 'log.json'), 'utf8'));
    expect(log.req).toMatchObject({ type: 'control_request', request: { subtype: 'initialize' } });
    expect(log.stdin.trim().split('\n')).toHaveLength(1);
    expect(log.cwd).toBe(fs.realpathSync(tmp));
    expect(log.argv).toEqual(modelListArgs());
  });

  it('keeps hooks, MCP servers, tools and saving off', () => {
    const a = modelListArgs();
    const after = (f: string) => a[a.indexOf(f) + 1];
    expect(after('--setting-sources')).toBe('project,local');
    expect(JSON.parse(after('--settings'))).toEqual({ disableAllHooks: true });
    expect(JSON.parse(after('--mcp-config'))).toEqual({ mcpServers: {} });
    expect(after('--tools')).toBe('');
    expect(a).toContain('--strict-mcp-config');
    expect(a).toContain('--no-session-persistence');
  });

  it.each(['user', 'assistant', 'result'])('fails when a %s message appears, even next to the response', async (type) => {
    const turn = JSON.stringify({ type });
    expect(await run([turn, answer({ models: MODELS })])).toEqual({ ok: false, reason: 'unexpectedMessage' });
    expect(await run([answer({ models: MODELS }), turn])).toEqual({ ok: false, reason: 'unexpectedMessage' });
  });

  // The case above gets both lines in one write. Here the turn is output after the process was told to stop, in a chunk of
  // its own: a scripted child, so that no timing or platform signal decides the order.
  it.each(['user', 'assistant', 'result'])('reads a %s message that arrives after the stop, before the process closes', async (type) => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const signals: string[] = [];
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr: new PassThrough(),
      kill: (signal: string) => {
        signals.push(signal);
        stdout.once('end', () => child.emit('close', null));
        stdout.end(JSON.stringify({ type }) + '\n');
        return true;
      },
    });
    stdin.once('data', (line) => {
      const { request_id } = JSON.parse(String(line)) as { request_id: string };
      stdout.write(answer({ models: MODELS }, 'success', request_id) + '\n');
    });
    const r = await runModelList({ spawn: () => child as unknown as ChildProcess, claudePath: 'claude', cwd: tmp });
    expect(r).toEqual({ ok: false, reason: 'unexpectedMessage' });
    expect(signals).toEqual(['SIGTERM']);
  });

  it('gives a reason code for every failure', async () => {
    expect(await run([answer({}, 'error')])).toEqual({ ok: false, reason: 'refused' });
    expect(await run([answer({ models: [] })])).toEqual({ ok: false, reason: 'noModels' });
    expect(await run([answer({ models: [{ value: 'x' }] })])).toEqual({ ok: false, reason: 'noModels' });
    expect(await run([], { exit: 0 })).toEqual({ ok: false, reason: 'badOutput' });
    expect(await run([], { exit: 2 })).toEqual({ ok: false, reason: 'commandFailed' });
    expect(await run([], {}, { timeoutMs: 100 })).toEqual({ ok: false, reason: 'timeout' });
    expect(await run(['x'.repeat(2 * 1024 * 1024)])).toEqual({ ok: false, reason: 'tooLarge' });
  });

  it('never throws', async () => {
    const boom = () => {
      throw new Error('no');
    };
    expect(await runModelList({ spawn: boom, claudePath: 'claude', cwd: tmp })).toEqual({ ok: false, reason: 'commandFailed' });
    expect(await run([], {}, { cwd: path.join(tmp, 'missing') })).toEqual({ ok: false, reason: 'commandFailed' });
  });
});

describe('parseModels', () => {
  it('cleans and caps the texts and ignores unknown fields', () => {
    const [m] = parseModels([{ value: 'a', displayName: '  Big\n\u202Eone\u0007 ', description: 'd'.repeat(999), extra: 1 }]);
    expect(m.displayName).toBe('Big one');
    expect(m.description).toHaveLength(300);
    expect(Object.keys(m).sort()).toEqual(['description', 'displayName', 'value']);
  });

  it('leaves out a field that is missing or of the wrong type', () => {
    expect(parseModels([{ value: 'a', displayName: 'A', description: 3, resolvedModel: 'no spaces allowed', supportsEffort: 'yes', supportedEffortLevels: 'high', overflow: 1 }])).toEqual([{ value: 'a', displayName: 'A' }]);
    expect(parseModels([{ value: 'a', displayName: 'A', supportedEffortLevels: [1, 'high'], supportsEffort: false }])).toEqual([{ value: 'a', displayName: 'A', supportsEffort: false, supportedEffortLevels: ['high'] }]);
  });

  it('skips an entry with no usable value or name', () => {
    expect(parseModels([null, 'x', { displayName: 'A' }, { value: 'b' }, { value: '-flag', displayName: 'C' }, { value: 'with space', displayName: 'D' }, { value: 'e', displayName: '\u200B ' }])).toEqual([]);
    expect(parseModels('nope')).toEqual([]);
  });
});
