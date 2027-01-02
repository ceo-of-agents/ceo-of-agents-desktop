// A `result` marked `is_error` is not always a failure. The two fixtures come from live runs (Claude Code 2.1.354):
// result-api-error.jsonl as recorded; result-marked-answer.jsonl is a recorded answer with `is_error` and one
// `permission_denials` entry added. The other turns are written here in the same shape.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeSession } from '../../src/main/claude/session';
import { Thread, type TurnResult } from '../../src/main/org/thread';
import { waitFor } from './helpers';

const FIX = path.join(__dirname, '..', 'fixtures', 'claude');
const FAKE = path.join(FIX, 'fake-claude.mjs');

let dir: string;
let th: Thread | null = null;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-result-'));
});
afterEach(async () => {
  await th?.stop();
  th = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function turn(fixture: string, env: Record<string, string> = {}) {
  th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner: (_c, _a, opts) => spawn(process.execPath, [FAKE], { ...opts, env: { ...process.env, FAKE_FIXTURE: fixture, ...env } }) }),
    sessions: { get: () => null, set: () => undefined, clear: () => undefined },
    emit: () => undefined,
  });
  const results: TurnResult[] = [];
  th.onTurnEnd((r) => results.push(r));
  th.enqueue('hi', 'user', { kind: 'user', author: 'You', text: 'hi' });
  await waitFor(() => results.length > 0);
  const entries = th.info().entries;
  const of = (kind: string) => entries.filter((e) => e.kind === kind).map((e) => e.text);
  return { result: results[0], errors: of('error'), details: entries.filter((e) => e.kind === 'error').map((e) => e.detail), answers: of('assistant'), system: of('system'), steps: entries.flatMap((e) => e.steps ?? []).flatMap((s) => (typeof s === 'string' ? [] : [s])) };
}

const said = (text: string, synthetic = false) => ({
  type: 'assistant',
  message: { role: 'assistant', model: synthetic ? '<synthetic>' : 'claude-haiku-5-5', content: [{ type: 'text', text }] },
  parent_tool_use_id: null,
  ...(synthetic ? { is_api_error_message: true } : {}),
});
const ran = [
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] }, parent_tool_use_id: null },
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }, parent_tool_use_id: null },
];

function written(result: Record<string, unknown>, ...before: unknown[]): string {
  const file = path.join(dir, 'turn.jsonl');
  const lines = [{ type: 'system', subtype: 'init', session_id: 's1' }, ...before, { type: 'result', subtype: 'success', is_error: true, num_turns: 2, session_id: 's1', ...result }];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

describe('a turn marked as an error that ended with its answer', () => {
  it('shows the answer, no error bar and no failed step, and says that something did not run', async () => {
    const t = await turn(path.join(FIX, 'result-marked-answer.jsonl'));
    expect(t.errors).toEqual([]);
    expect(t.result.isError).toBe(false);
    expect(t.answers).toHaveLength(1);
    expect(t.steps.some((s) => s.failed)).toBe(false);
    expect(t.system).toEqual(['Some actions in this turn did not run.']);
  });

  it('says nothing more when no call was refused', async () => {
    const t = await turn(written({ result: 'All done.', terminal_reason: 'completed' }, said('All done.')));
    expect(t.errors).toEqual([]);
    expect(t.system).toEqual([]);
  });
});

describe('real failures keep their bar', () => {
  const api = (text: string, status?: number) => written({ result: text, terminal_reason: 'api_error', ...(status ? { api_error_status: status } : {}) }, said(text, true));

  it('an API error (recorded)', async () => {
    const t = await turn(path.join(FIX, 'result-api-error.jsonl'));
    expect(t.result.isError).toBe(true);
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]).toContain("There's an issue with the selected model");
  });

  it.each([
    ['an "API Error" text', 'API Error: 529 Overloaded', 529],
  ])('%s', async (_name, text, status) => {
    expect((await turn(api(text, status))).errors).toEqual([text]);
  });

  it('not signed in: said in plain words, not with Claude Code\'s command', async () => {
    const t = await turn(api('Not logged in · Please run /login'));
    expect(t.errors).toEqual(['You are not signed in to Claude.']);
    expect(t.details).toEqual(['Not logged in · Please run /login']);
  });

  it('an "API Error" text streamed as the model\'s own', async () => {
    const t = await turn(written({ result: 'API Error: Connection error.' }, said('API Error: Connection error.')));
    expect(t.errors).toEqual(['API Error: Connection error.']);
  });

  it('a usage limit', async () => {
    const t = await turn(path.join(FIX, 'rate-limit-rejected.jsonl'));
    expect(t.errors[0]).toMatch(/^Usage limit reached/);
  });

  it('a failure after partial text', async () => {
    const t = await turn(written({ result: 'API Error: 500', api_error_status: 500 }, said('First I look.'), ...ran, said('API Error: 500', true)));
    expect(t.errors).toEqual(['API Error: 500']);
    expect(t.steps.at(-1)?.failed).toBe(true);
  });

  it.each([
    ['error_during_execution', 'Claude Code could not finish this reply.'],
    ['error_max_turns', 'Claude Code reached its step limit before it finished.'],
  ])('%s, in plain words', async (subtype, message) => {
    const t = await turn(written({ subtype, errors: ['internal detail'] }, said('Here is the start.'), ...ran));
    expect(t.errors).toEqual([message]);
    expect(t.answers).toEqual(['Here is the start.']);
  });

  it('a marked turn that did not complete never repeats the text as the error', async () => {
    const t = await turn(written({ result: 'Half of it.', terminal_reason: 'aborted_streaming' }, said('Half of it.')));
    expect(t.errors).toEqual(['Claude Code could not finish this reply.']);
  });

  it('the process exiting mid turn', async () => {
    const t = await turn(path.join(FIX, 'result-marked-answer.jsonl'), { FAKE_EXIT_MID_TURN: '1' });
    expect(t.result.isError).toBe(true);
    expect(t.errors).toHaveLength(1);
  });
});
