#!/usr/bin/env node
// A fake `claude -p` for the locked recording of scheduled runs (no model call). It reads the prompt on stdin and prints a
// stream-json stream. What happened goes to FAKE_CLAUDE_LOG, one JSON per line: {argv, cwd, pid, env, inside}, {prompt}.
// FAKE_SCRIPT is a JSON file:
//   init: fields over the init message ({tools, mcp_servers}); false: no init
//   lines: messages printed after the init, as they are
//   answer: the final text; result: fields of the result message
//   mode: "hang" | "crash" | "signedOut" | "huge"; child: true (it starts a process of its own, which stays)
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const script = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
const note = (o) => fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(o)}\n`);
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

note({ argv: process.argv.slice(2), cwd: process.cwd(), pid: process.pid, env: { mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, memory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY }, inside: fs.readdirSync(process.cwd()) });
if (script.child) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  note({ child: child.pid });
}

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (prompt += c));
process.stdin.on('end', () => {
  note({ prompt });
  if (script.init !== false) emit({ type: 'system', subtype: 'init', session_id: 's', tools: [], mcp_servers: [], ...script.init });
  if (script.mode === 'crash') {
    process.stderr.write('boom STREAM-MARKER\n');
    process.exit(3);
  }
  for (const line of script.lines ?? []) emit(line);
  if (script.mode === 'hang') return void setInterval(() => {}, 1000);
  if (script.mode === 'signedOut') return void emit({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Not logged in. Please run /login' });
  if (script.mode === 'huge') return void process.stdout.write('x'.repeat(5 * 1024 * 1024));
  emit({ type: 'result', subtype: 'success', is_error: false, result: script.answer ?? '', ...script.result });
});
