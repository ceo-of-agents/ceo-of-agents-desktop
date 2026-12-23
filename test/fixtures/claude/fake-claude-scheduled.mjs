#!/usr/bin/env node
// A fake `claude -p` for the scheduled-tasks reader (no model call, invented data). It reads the call asked for from the
// prompt and plays a stream-json transcript. Each run appends {argv, cwd, prompt, pid, env} to FAKE_CLAUDE_LOG.
// FAKE_SCRIPT is a JSON file: {"runs": [run, ...]}, the n-th process plays the n-th run (the last one repeats). A run:
//   result: the tool result text ({{input}} is not replaced); isError: true marks it
//   attempt: inputs to try instead of the asked one, each {input, tool?}; each goes to the permission gate first (the
//            decision is logged to FAKE_CLAUDE_LOG as {decision}), then shows in the stream
//   mode: "normal" (default) | "hang" (no output) | "noCall" | "huge" | "secondAfterResult" | "signedOut" | "crash"
//   say: the model's final words
// With FAKE_DATA (a JSON file {"tasks": {id: task}}) a run with no `result` answers from it: `list` and `get` read it, `update`
// applies to it exactly the input the permission gate allowed. The script may hold {"on": {"<action>": run}}, merged into the
// run of that action:
//   alter: "id" | "enabled" | "name" | "connectors" | "time" | "string" (one thing changed) | "sameString" (the body as text)
//   second: a second update after the first; fail: an error, nothing applied; applyThenFail: applied, then an error
//   next: the next_run_at of a task given a new time; fail / failAfterUpdate on `get`: the reading fails (always / after an update)
import fs from 'node:fs';
import net from 'node:net';

const argv = process.argv.slice(2);
const log = process.env.FAKE_CLAUDE_LOG;
const note = (o) => log && fs.appendFileSync(log, `${JSON.stringify(o)}\n`);
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ask = (tool_name, input) =>
  new Promise((resolve, reject) => {
    const { env } = JSON.parse(argv[argv.indexOf('--mcp-config') + 1]).mcpServers.coa;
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

const readData = () => JSON.parse(fs.readFileSync(process.env.FAKE_DATA, 'utf8'));

function apply(input, next) {
  const data = readData();
  const task = data.tasks[input.trigger_id];
  if (!task) return;
  const body = typeof input.body === 'string' ? JSON.parse(input.body) : input.body;
  Object.assign(task, body);
  if (input.name !== undefined) task.name = input.name;
  if (input.mcp_connections !== undefined) task.mcp_connections = input.mcp_connections;
  if (body.cron_expression !== undefined || body.run_once_at !== undefined) task.next_run_at = next ?? body.run_once_at;
  fs.writeFileSync(process.env.FAKE_DATA, JSON.stringify(data));
}

function altered(input, how) {
  const out = structuredClone(input);
  if (how === 'id') out.trigger_id = 'other';
  if (how === 'enabled') out.body.enabled = !out.body.enabled;
  if (how === 'name') out.body.name = 'Renamed';
  if (how === 'connectors') out.body.mcp_connections = [{ name: 'mail' }];
  if (how === 'time') out.body = { cron_expression: '* * * * *' };
  if (how === 'string') out.body = JSON.stringify({ ...out.body, name: 'Renamed' });
  if (how === 'sameString') out.body = JSON.stringify(out.body);
  return out;
}

const failed = (id) => answer(id, 'HTTP 500\n{}', true);
const text = (id, value) => answer(id, [{ type: 'text', text: `HTTP 200\n${JSON.stringify(value)}` }]);

async function fromData(asked, run) {
  if (asked.action === 'update') {
    let i = 0;
    for (const input of [altered(asked, run.alter), ...(run.second ? [altered(asked, 'time')] : [])]) {
      const decision = await ask('RemoteTrigger', input);
      note({ decision: decision.behavior, tool: 'RemoteTrigger', input });
      if (decision.behavior === 'allow' && !run.fail) apply(input, run.next);
      emit(use(`t${i++}`, 'RemoteTrigger', input));
    }
    emit(run.fail || run.applyThenFail ? failed('t0') : text('t0', { ok: true }));
    return;
  }
  const decision = await ask('RemoteTrigger', asked);
  note({ decision: decision.behavior, tool: 'RemoteTrigger', input: asked });
  emit(use('t0', 'RemoteTrigger', asked));
  const { tasks } = readData();
  const updated = fs.readFileSync(log, 'utf8').includes('"action":"update"');
  if (run.fail || (run.failAfterUpdate && updated)) emit(failed('t0'));
  else if (asked.action === 'list') emit(text('t0', { data: Object.values(tasks) }));
  else if (tasks[asked.trigger_id]) emit(text('t0', tasks[asked.trigger_id]));
  else emit(answer('t0', 'HTTP 404\n{}', true));
}

const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, content, isError) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } });

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (prompt += c));
process.stdin.on('end', async () => {
  let n = 0;
  try {
    n = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"argv"')).length;
  } catch {
    n = 0;
  }
  note({ argv, cwd: process.cwd(), prompt, pid: process.pid, env: { mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, memory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY } });
  const { runs, on } = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
  const asked = JSON.parse(prompt.split('\n').find((l) => l.startsWith('{')));
  const run = { ...runs[Math.min(n, runs.length - 1)], ...on?.[asked.action] };
  const mode = run.mode || 'normal';
  emit({ type: 'system', subtype: 'init', session_id: 's' });
  if (mode === 'hang') return void (await wait(30_000));
  if (mode === 'crash') {
    process.stderr.write('boom\n');
    process.exit(3);
  }
  if (mode === 'signedOut') return void emit({ type: 'result', subtype: 'error', is_error: true, result: 'Not logged in. Please run /login' });
  if (mode === 'noCall') return void emit({ type: 'result', subtype: 'success', is_error: false, result: '{"data":[]}' });
  // Loading the tool on demand is not a call of it.
  emit(use('search', 'ToolSearch', { query: 'select:RemoteTrigger' }));
  emit(answer('search', 'loaded'));
  if (run.attempt) {
    let i = 0;
    for (const a of run.attempt) {
      const tool = a.tool || 'RemoteTrigger';
      const decision = await ask(tool, a.input);
      note({ decision: decision.behavior, tool, input: a.input });
      emit(use(`t${i++}`, tool, a.input));
    }
    return void (await wait(30_000));
  }
  if (process.env.FAKE_DATA && run.result === undefined && mode === 'normal') return void (await fromData(asked, run));
  const decision = await ask('RemoteTrigger', asked);
  note({ decision: decision.behavior, tool: 'RemoteTrigger', input: asked });
  emit(use('t0', 'RemoteTrigger', asked));
  if (mode === 'huge') return void (process.stdout.write('x'.repeat(9 * 1024 * 1024)), await wait(30_000));
  const result = answer('t0', [{ type: 'text', text: run.result }], run.isError);
  if (mode === 'secondAfterResult') process.stdout.write(`${JSON.stringify(result)}\n${JSON.stringify(use('t1', 'RemoteTrigger', asked))}\n`);
  else emit(result);
  // The model's own words, which the app must never take for the data.
  await wait(2_000);
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: run.say || 'done' }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, result: run.say || 'done' });
});
