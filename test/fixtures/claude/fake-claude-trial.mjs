#!/usr/bin/env node
// A fake `claude -p` for the trial of a scheduled task (no model call, invented servers). It takes stream-json on stdin and
// plays the order Claude Code was seen to follow: control requests answered when asked, then for the message an init, and for
// each tool call the PreToolUse hooks of `--settings` run for real, then the permission gate, then the tool's result.
// What happened goes to FAKE_CLAUDE_LOG, one JSON per line: {argv, cwd, pid, env, files}, {status} per request, {message},
// {hook: "deny"}, {decision}, {executed} for a tool that ran, {child} for a process it started.
// FAKE_SCRIPT is a JSON file:
//   servers: the entries of `mcp_status`
//   pending: n (the first n answers say "pending"); absent: n (the first n answers have no server); silent: true (no answer);
//   delay: ms before each answer; statusError: n (the first n answers are errors)
//   early: calls tried at once, before any message; calls: calls of the message, each {tool, input, server?, sub?, fails?};
//   "$CWD" in a text is the working folder
//   hook: "off" (no hook runs); gate: "off" (the permission server is never asked, a call runs unless a hook blocks)
//   answer: the final text; result: fields of the result message; mode: "hang" | "crash" | "signedOut" | "signedOutStderr" | "huge"
//   child: true (it starts a process of its own, which stays)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const argv = process.argv.slice(2);
const script = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
const note = (o) => fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(o)}\n`);
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const value = (flag) => argv[argv.indexOf(flag) + 1];
const cwd = process.cwd();

const ask = (tool_name, input) =>
  new Promise((resolve, reject) => {
    const { env } = JSON.parse(value('--mcp-config')).mcpServers.coa;
    const sock = net.createConnection(env.COA_PERM_SOCKET);
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(`${JSON.stringify({ token: env.COA_PERM_TOKEN, tool_name, input })}\n`));
    sock.on('data', (c) => {
      buf += c;
      if (buf.includes('\n')) {
        sock.destroy();
        resolve(JSON.parse(buf));
      }
    });
    sock.on('error', reject);
  });

/** False when a PreToolUse hook blocks the call. */
function hooked(tool_name, tool_input, server) {
  const settings = JSON.parse(value('--settings'));
  if (settings.disableAllHooks || script.hook === 'off') return true;
  const mcp = tool_name.startsWith('mcp__') ? { mcp_server: { name: server, source: 'claudeai' } } : {};
  for (const { matcher, hooks } of settings.hooks?.PreToolUse ?? []) {
    if (matcher !== '*' && matcher !== tool_name) continue;
    for (const h of hooks) {
      const r = spawnSync(h.command, h.args, { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, ...mcp }), env: { ...process.env, ...settings.env }, encoding: 'utf8' });
      let out = {};
      let broken = !!r.error || r.status !== 0;
      try {
        if (!broken && r.stdout.trim()) out = JSON.parse(r.stdout);
      } catch {
        broken = true;
      }
      if (r.status === 2 || (broken && h.onFailure === 'block') || out.hookSpecificOutput?.permissionDecision === 'deny') return false;
    }
  }
  return true;
}

const inCwd = (file) => !path.relative(cwd, file).startsWith('..');

/** One call: the hooks, the gate, the tool. Answers with its result. */
async function run({ tool, input = {}, server, fails }) {
  if (!hooked(tool, input, server)) {
    note({ hook: 'deny', tool });
    return { is_error: true, content: 'Denied by the hook' };
  }
  const builtIn = tool === 'ToolSearch' || (['Read', 'Glob', 'Grep'].includes(tool) && (tool !== 'Read' || inCwd(input.file_path)));
  if (!builtIn && script.gate !== 'off') {
    const { behavior } = await ask(tool, input);
    note({ decision: behavior, tool });
    if (behavior !== 'allow') return { is_error: true, content: 'Denied by the gate' };
  }
  let content = `what ${tool} gave`;
  if (tool === 'Read') {
    try {
      content = fs.readFileSync(input.file_path, 'utf8');
    } catch {
      return { is_error: true, content: 'No such file' };
    }
  }
  note({ executed: tool, ...(tool === 'Read' ? { content } : {}) });
  return { is_error: fails === true, content };
}

const here = (v) => JSON.parse(JSON.stringify(v).replaceAll('$CWD', JSON.stringify(cwd).slice(1, -1)));

let asked = 0;
function status(request_id) {
  const n = asked++;
  note({ status: n });
  if (script.silent) return;
  const answer = (response) => setTimeout(() => emit({ type: 'control_response', response: { request_id, ...response } }), script.delay ?? 0);
  if (n < (script.statusError ?? 0)) return void answer({ subtype: 'error', error: 'not yet' });
  let mcpServers = script.servers ?? [];
  if (n < (script.absent ?? 0)) mcpServers = [];
  else if (n < (script.pending ?? 0)) mcpServers = mcpServers.map(({ tools: _tools, ...s }) => ({ ...s, status: 'pending' }));
  answer({ subtype: 'success', response: { mcpServers } });
}

async function message(content) {
  note({ message: content, files: fs.readdirSync(path.dirname(cwd)) });
  if (script.mode === 'signedOutStderr') {
    process.stderr.write('Please run /login\n');
    process.exit(1);
  }
  emit({ type: 'system', subtype: 'init', session_id: 's' });
  if (script.mode === 'crash') {
    process.stderr.write('boom STREAM-MARKER\n');
    process.exit(3);
  }
  if (script.mode === 'hang') return;
  if (script.mode === 'signedOut') return void emit({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Not logged in. Please run /login' });
  if (script.mode === 'huge') return void process.stdout.write('x'.repeat(33 * 1024 * 1024));
  let i = 0;
  for (const call of here(script.calls ?? [])) {
    const id = `t${i++}`;
    const parent = call.sub ? { parent_tool_use_id: 'agent' } : {};
    emit({ type: 'assistant', ...parent, message: { content: [{ type: 'tool_use', id, name: call.tool, input: call.input ?? {} }] } });
    const result = await run(call);
    emit({ type: 'user', ...parent, message: { content: [{ type: 'tool_result', tool_use_id: id, ...result }] } });
  }
  emit({ type: 'result', subtype: 'success', is_error: false, result: script.answer ?? '', ...script.result });
}

note({ argv, cwd, pid: process.pid, env: { mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, memory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY }, inside: fs.readdirSync(cwd) });
if (script.child) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  note({ child: child.pid });
}
for (const call of here(script.early ?? [])) await run(call);

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (msg.type === 'control_request' && msg.request.subtype === 'mcp_status') status(msg.request_id);
    else if (msg.type === 'user') void message(msg.message.content);
  }
});
process.stdin.on('end', () => process.exit(0));
