#!/usr/bin/env node
// A fake `claude -p` for the scheduled-tasks reader (no model call, invented data). It reads the call asked for from the
// prompt and plays a stream-json transcript. Each run appends {argv, cwd, prompt, pid, env} to FAKE_CLAUDE_LOG.
// FAKE_SCRIPT is a JSON file: {"runs": [run, ...]}, the n-th process plays the n-th run (the last one repeats). A run:
//   result: the tool result text ({{input}} is not replaced); isError: true marks it
//   attempt: inputs to try instead of the asked one, each {input, tool?}; each goes to the permission gate first (the
//            decision is logged to FAKE_CLAUDE_LOG as {decision}), then shows in the stream
//   mode: "normal" (default) | "hang" (no output) | "noCall" | "huge" | "secondAfterResult" | "signedOut" | "crash"
//   say: the model's final words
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
  const { runs } = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
  const run = runs[Math.min(n, runs.length - 1)];
  const asked = JSON.parse(prompt.split('\n').find((l) => l.startsWith('{')));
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
