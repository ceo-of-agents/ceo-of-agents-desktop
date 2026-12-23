// A fake `claude` that plays a written script on the first message (later ones get nothing, unless the script goes on
// after a `nextMessage` step): stdout lines, lifecycle events of that message, stderr text and an exit. For turns the
// recorded fixtures do not cover.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Spawner } from '../../src/main/system/exec';

const FAKE = `
const fs = require('node:fs');
const steps = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
const rl = require('node:readline').createInterface({ input: process.stdin });
const turns = [[]];
for (const s of steps) s.next ? turns.push([]) : turns[turns.length - 1].push(s);
rl.on('line', (line) => {
  const turn = turns.shift();
  if (!turn) return;
  const uuid = JSON.parse(line).uuid;
  for (const s of turn) {
    if (s.stderr !== undefined) fs.writeSync(2, s.stderr);
    else if (s.exit !== undefined) setTimeout(() => process.exit(s.exit), 50);
    else if (s.life) process.stdout.write(JSON.stringify({ type: 'command_lifecycle', command_uuid: uuid, state: s.life }) + '\\n');
    else process.stdout.write(JSON.stringify(s) + '\\n');
  }
});
rl.on('close', () => process.exit(0));
`;

export function scripted(dir: string, steps: unknown[]): Spawner {
  const script = path.join(dir, 'script.json');
  const fake = path.join(dir, 'fake.cjs');
  fs.writeFileSync(script, JSON.stringify(steps));
  fs.writeFileSync(fake, FAKE);
  return (_c, _a, opts) => spawn(process.execPath, [fake], { ...opts, env: { ...process.env, FAKE_SCRIPT: script } });
}

export const init = { type: 'system', subtype: 'init', session_id: 's1' };
export const life = (state: string) => ({ life: state });
/** What follows is played on the next message. */
export const nextMessage = { next: true };
const message = (content: unknown[], synthetic = false) => ({
  type: 'assistant',
  message: { role: 'assistant', model: synthetic ? '<synthetic>' : 'claude-haiku-5-5', content },
  parent_tool_use_id: null,
  ...(synthetic ? { is_api_error_message: true } : {}),
});
/** A block the model wrote, not streamed. */
export const said = (text: string) => message([{ type: 'text', text }]);
/** A message Claude Code wrote itself (an API error, a notice). */
export const synthetic = (text: string) => message([{ type: 'text', text }], true);
export const delta = (text: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent_tool_use_id: null });
export const ran = [
  message([{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }]),
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }, parent_tool_use_id: null },
];
export const result = (text: string, extra: Record<string, unknown> = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, session_id: 's1', ...extra });
/** A failed result as Claude Code sends an API error: `success`, marked, with the status when it has one. */
export const failure = (text: string, status?: number) => result(text, { is_error: true, terminal_reason: 'api_error', ...(status ? { api_error_status: status } : {}) });
