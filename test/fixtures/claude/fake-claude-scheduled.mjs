#!/usr/bin/env node
// A fake `claude -p` for the scheduled-tasks reader (no model call, invented data). It reads the call asked for from the
// prompt and plays a stream-json transcript. Each run appends {argv, cwd, prompt, pid, env} to FAKE_CLAUDE_LOG.
// FAKE_SCRIPT is a JSON file: {"runs": [run, ...]}, the n-th process plays the n-th run (the last one repeats). A run:
//   result: the tool result text ({{input}} is not replaced); isError: true marks it
//   attempt: inputs to try instead of the asked one, each {input, tool?}; each goes to the permission gate first (the
//            decision is logged to FAKE_CLAUDE_LOG as {decision}), then shows in the stream
//   mode: "normal" (default) | "hang" (no output) | "noCall" | "huge" | "secondAfterResult" | "signedOut" | "crash"
//   say: the model's final words
// Before each tool call the PreToolUse hooks of `--settings` run as Claude Code documents them (exec form, JSON on stdin,
// `onFailure`); one that denies is logged as {hook: "deny"} and the permission gate is never asked. Its variants:
//   noAsk: the permission server is never asked and the call executes unless a hook blocks
//   hook: "missing" (no such script) | "crash" (it exits 1) | "ignored" (no hook runs, as when managed settings turn them off)
// With FAKE_DATA (a JSON file {"tasks": {id: task}}) a run with no `result` answers from it: `list` and `get` read it, `update`
// applies to it exactly the input the permission gate allowed. The script may hold {"on": {"<action>": run}}, merged into the
// run of that action:
//   alter: "id" | "enabled" | "name" | "connectors" | "time" | "string" (one thing changed) | "sameString" (the body as text)
//   second: a second update after the first; fail: an error, nothing applied; applyThenFail: applied, then an error
//   ignore: the update answers OK and changes nothing; also: fields the update changes besides (undefined with `drop: [keys]`)
//   next: the next_run_at of a task given a new time; fail / failAfterUpdate on `get`: the reading fails (always / after an update)
//   afterUpdate on `get`: the raw result text once an update was made
// `run` starts a run when the gate allowed it: each one is added to `runs` in FAKE_DATA and is the task's new `last_run`, begun
// at FAKE_NOW (or `at`), with `status` (default "running"). Its variants:
//   alter: "id" | "body" | "key"; second: the same call a second time
//   fail: an error, nothing started; applyThenFail: started, then an error; thenHang: started, then silence
//   shows: object: the task's `last_run` after the call, as given; afterReads: n: the new `last_run` shows only from the n-th later `get`; never: it never shows
import { spawnSync } from 'node:child_process';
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

/** False when a PreToolUse hook blocks the call. */
function hooked(tool_name, tool_input, run = {}) {
  const at = argv.indexOf('--settings');
  const settings = at < 0 ? {} : JSON.parse(argv[at + 1]);
  if (settings.disableAllHooks || run.hook === 'ignored') return true;
  for (const { matcher, hooks } of settings.hooks?.PreToolUse ?? []) {
    if (matcher !== '*' && matcher !== tool_name) continue;
    for (const h of hooks) {
      const args = run.hook === 'missing' ? ['/nowhere/hook.js', ...h.args.slice(1)] : run.hook === 'crash' ? ['-e', 'process.exit(1)'] : h.args;
      const r = spawnSync(h.command, args, { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input }), env: { ...process.env, ...settings.env }, timeout: h.timeout * 1000, encoding: 'utf8' });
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

/** One call, as Claude Code takes it: the hooks, then the permission gate. */
async function gate(tool, input, run) {
  if (!hooked(tool, input, run)) {
    note({ hook: 'deny', tool, input });
    return false;
  }
  if (run?.noAsk) return true;
  const { behavior } = await ask(tool, input);
  note({ decision: behavior, tool, input });
  return behavior === 'allow';
}

const readData = () => JSON.parse(fs.readFileSync(process.env.FAKE_DATA, 'utf8'));

function apply(input, run) {
  const { next } = run;
  const data = readData();
  if (input.action === 'create') {
    data.tasks.made = { id: 'made', ...input.body };
    return void fs.writeFileSync(process.env.FAKE_DATA, JSON.stringify(data));
  }
  const task = data.tasks[input.trigger_id];
  if (!task) return;
  const body = typeof input.body === 'string' ? JSON.parse(input.body) : input.body;
  Object.assign(task, body, run.also);
  for (const key of run.drop ?? []) delete task[key];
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
  if (how === 'body') out.body = {};
  if (how === 'key') out.name = 'Renamed';
  if (how === 'create') return { action: 'create', body: { name: 'New' } };
  return out;
}

function start(input, run) {
  const data = readData();
  const task = data.tasks[input.trigger_id];
  if (!task) return;
  const last = { started_at: run.at ?? process.env.FAKE_NOW, status: run.status ?? 'running' };
  data.runs = [...(data.runs ?? []), { id: input.trigger_id, ...last }];
  if (run.shows) task.last_run = run.shows;
  else if (run.afterReads) data.pending = { id: input.trigger_id, reads: run.afterReads, last };
  else if (!run.never) task.last_run = last;
  fs.writeFileSync(process.env.FAKE_DATA, JSON.stringify(data));
}

/** A run that shows late: one `get` of its task nearer. */
function reading(id) {
  const data = readData();
  if (data.pending?.id !== id) return;
  if (--data.pending.reads === 0) {
    data.tasks[id].last_run = data.pending.last;
    delete data.pending;
  }
  fs.writeFileSync(process.env.FAKE_DATA, JSON.stringify(data));
}

const failed = (id) => answer(id, 'HTTP 500\n{}', true);
const text = (id, value) => answer(id, [{ type: 'text', text: `HTTP 200\n${JSON.stringify(value)}` }]);

async function fromData(asked, run) {
  if (asked.action === 'update') {
    let i = 0;
    for (const input of [altered(asked, run.alter), ...(run.second ? [altered(asked, 'time')] : [])]) {
      if ((await gate('RemoteTrigger', input, run)) && !run.fail && !run.ignore) apply(input, run);
      emit(use(`t${i++}`, 'RemoteTrigger', input));
    }
    emit(run.fail || run.applyThenFail ? failed('t0') : text('t0', { ok: true }));
    return;
  }
  if (asked.action === 'run') {
    let i = 0;
    for (const input of [altered(asked, run.alter), ...(run.second ? [asked] : [])]) {
      if ((await gate('RemoteTrigger', input, run)) && !run.fail) start(input, run);
      emit(use(`t${i++}`, 'RemoteTrigger', input));
    }
    if (run.thenHang) return void (await wait(30_000));
    emit(run.fail || run.applyThenFail ? failed('t0') : text('t0', { ok: true }));
    return;
  }
  await gate('RemoteTrigger', asked, run);
  emit(use('t0', 'RemoteTrigger', asked));
  if (asked.action === 'get') reading(asked.trigger_id);
  const { tasks } = readData();
  const updated = fs.readFileSync(log, 'utf8').includes('"action":"update"');
  if (run.afterUpdate !== undefined && updated) emit(answer('t0', [{ type: 'text', text: run.afterUpdate }]));
  else if (run.fail || (run.failAfterUpdate && updated)) emit(failed('t0'));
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
  if (!hooked('ToolSearch', { query: 'select:RemoteTrigger' }, run)) note({ hook: 'deny', tool: 'ToolSearch' });
  emit(use('search', 'ToolSearch', { query: 'select:RemoteTrigger' }));
  emit(answer('search', 'loaded'));
  if (run.attempt) {
    let i = 0;
    for (const a of run.attempt) {
      const tool = a.tool || 'RemoteTrigger';
      await gate(tool, a.input, run);
      emit(use(`t${i++}`, tool, a.input));
    }
    return void (await wait(30_000));
  }
  if (process.env.FAKE_DATA && run.result === undefined && mode === 'normal') return void (await fromData(asked, run));
  await gate('RemoteTrigger', asked, run);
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
