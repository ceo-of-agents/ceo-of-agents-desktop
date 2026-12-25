// The locked process of a recording, against a fake `claude`: what it is started with, and every way it can fail to be locked.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recorderArgs, runRecorder, type RecorderRunOptions } from '../../src/main/scheduled/recorder-run';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-recorder.mjs');
const PROMPT = 'THE-PROMPT-TEXT';

let tmp: string;
let log: string;
let file: string;

const run = (script: object, more: Partial<RecorderRunOptions> = {}) => {
  fs.writeFileSync(file, JSON.stringify(script));
  return runRecorder(
    {
      spawn: (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: log, FAKE_SCRIPT: file } }),
      claudePath: FAKE,
      tmpRoot: path.join(tmp, 'base'),
      hqPaths: [path.join(tmp, 'hq')],
      timeoutMs: 15_000,
      ...more,
    },
    PROMPT,
  );
};
const entries = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) : []);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const use = (name: string, more: object = {}) => ({ type: 'assistant', ...more, message: { content: [{ type: 'tool_use', id: 't1', name, input: {} }] } });
const gave = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'No such tool available' }] } };

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-rec-run-'));
  log = path.join(tmp, 'log.jsonl');
  file = path.join(tmp, 'script.json');
  fs.mkdirSync(path.join(tmp, 'base'));
  fs.mkdirSync(path.join(tmp, 'hq'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('the locked process', () => {
  it('has exactly these arguments, the prompt on stdin, an empty temporary folder that goes after', async () => {
    expect(await run({ answer: 'the answer' })).toEqual({ ok: true, text: 'the answer' });
    const [start, sent] = entries();
    expect(start.argv).toEqual([
      '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', '',
      '--disallowedTools', 'Skill', 'Bash', 'Edit', 'Write', 'Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Agent', 'Task', 'RemoteTrigger', 'mcp__*',
      '--permission-mode', 'dontAsk', '--settings', '{"disableAllHooks":true}', '--model', 'sonnet',
    ]);
    expect(start.argv).toEqual(recorderArgs('sonnet'));
    expect((start.argv as string[]).join(' ')).not.toContain(PROMPT);
    expect(sent).toEqual({ prompt: PROMPT });
    expect(start.env).toEqual({ mds: '1', memory: '1' });
    expect(start.inside).toEqual([]);
    expect(fs.realpathSync(path.join(tmp, 'base'))).toBe(path.dirname(start.cwd as string));
    expect(fs.readdirSync(path.join(tmp, 'base'))).toEqual([]);
  });

  it.each([
    ['a tool listed', { init: { tools: ['Bash'] } }, 'notLocked'],
    ['an MCP server listed', { init: { mcp_servers: [{ name: 'x', status: 'connected' }] } }, 'notLocked'],
    ['no list of tools', { init: { tools: null } }, 'notLocked'],
    ['no init', { init: false }, 'notLocked'],
    ['a message before the init', { init: false, lines: [{ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } }, { type: 'system', subtype: 'init', tools: [], mcp_servers: [] }] }, 'notLocked'],
    ['a Bash call', { lines: [use('Bash'), gave] }, 'unexpectedCall'],
    ['a Write call', { lines: [use('Write')] }, 'unexpectedCall'],
    ['an MCP call', { lines: [use('mcp__x__send')] }, 'unexpectedCall'],
    ['a call of a sub-agent', { lines: [use('Read', { parent_tool_use_id: 'agent' })] }, 'unexpectedCall'],
    ['a tool result alone', { lines: [gave] }, 'unexpectedCall'],
    ['a call in a stream event', { lines: [{ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'server_tool_use', name: 'web_search' } } }] }, 'unexpectedCall'],
    ['a result that is an error', { answer: 'x', result: { is_error: true } }, 'commandFailed'],
    ['another subtype', { answer: 'x', result: { subtype: 'error_max_turns' } }, 'commandFailed'],
    ['too much output', { mode: 'huge' }, 'tooLarge'],
    ['a crash', { mode: 'crash' }, 'commandFailed'],
    ['signed out', { mode: 'signedOut' }, 'notSignedIn'],
  ])('gives no text for %s', async (_name, script, reason) => {
    expect(await run({ answer: 'SECRET-ANSWER', ...script })).toEqual({ ok: false, reason });
    expect(fs.readdirSync(path.join(tmp, 'base'))).toEqual([]);
  });

  it('is killed, with what it started, on a timeout and on an abort', async () => {
    expect(await run({ mode: 'hang', child: true }, { timeoutMs: 1_000 })).toEqual({ ok: false, reason: 'timeout' });
    const abort = new AbortController();
    const going = run({ mode: 'hang' }, { signal: abort.signal });
    await vi.waitFor(() => expect(entries().filter((e) => e.prompt)).toHaveLength(2), { timeout: 10_000 });
    abort.abort();
    expect(await going).toEqual({ ok: false, reason: 'aborted' });
    for (const e of entries()) for (const pid of [e.pid, e.child]) if (typeof pid === 'number') await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000 });
  });

  it('starts no process aborted already or with a temporary folder inside an hq', async () => {
    const abort = new AbortController();
    abort.abort();
    expect(await run({}, { signal: abort.signal })).toEqual({ ok: false, reason: 'aborted' });
    expect(await run({}, { tmpRoot: path.join(tmp, 'hq') })).toEqual({ ok: false, reason: 'unsafeFolder' });
    expect(entries()).toEqual([]);
  });
});
