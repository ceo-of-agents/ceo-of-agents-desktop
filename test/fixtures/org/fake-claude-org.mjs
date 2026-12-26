// A scriptable fake `claude -p --input-format stream-json` for orchestration tests. One turn per stdin line.
// Env: FAKE_SID (session id, default "sid-1"), FAKE_REPLY (text, default "ok"), FAKE_TOOLS (JSON array of
// {name,input} emitted as tool_use before the text), FAKE_DELAY_MS (wait before the result),
// FAKE_STALE_RESUME=1 (when started with --resume: answer with an error result "No conversation found"),
// FAKE_TOOL_RESULTS=1 (a tool_result user message after each tool_use), FAKE_TEXT_DELAY_MS (wait between the last tool and the text),
// A tool may also carry `write` (a string: the file at input.file_path is written with it when the tool runs, unless `error` is set)
// and `error: true` (its tool_result has is_error: true). Set FAKE_TOOL_RESULTS=1 for tool results at all.
// FAKE_SCRATCHPAD (the init of each message's turn carries it as `scratchpad_path`),
// FAKE_MCP_FAILED (comma list: init carries `mcp_servers` with these names as failed, plus a connected `coa`),
// A tool may also carry `writePath` (an absolute path written instead of input.file_path: for a Bash tool that writes a file).
// FAKE_SUB_TOOLS (JSON array of tools like FAKE_TOOLS, `write` honoured): run by a foreground sub-agent, so every line carries
// parent_tool_use_id and none is a tool call of the thread itself (a top-level Agent tool_use is emitted first).
// FAKE_BG_WRITE (JSON {path, content, delayMs}): a background agent is launched during the turn (task_started, is_backgrounded);
// delayMs after the result it writes `content` to `path`, ends (task_notification) and Claude Code reports with a turn of its own.
// FAKE_GATE (path: each turn's result waits until this file exists), FAKE_RM (comma list of paths removed just before the result),
// FAKE_BG_AGENTS (JSON array of {id, agent, path, content, gate, reportGate}): background agents launched by the first turn; each waits for
// its `gate` file, writes `content` to `path`, ends (task_notification) and Claude Code reports with a turn of its own, whose result waits for `reportGate`.
// FAKE_OWN_TURN (JSON {gate, endGate}): after the first result Claude Code starts a turn of its own when `gate` exists and ends it when `endGate` exists.
// FAKE_COMPACT=1 (a compact_boundary line, trigger auto, after the tools and before the text: Claude Code compacted mid-turn),
// FAKE_FULL (JSON {on, once?, form}: a message whose line holds `on` stops with Claude Code's "Autocompact is thrashing" text; `once`: a flag
// file, so only the first such turn stops; `form`: "result" (result text), "synthetic" (a synthetic assistant message) or "both"),
// FAKE_TOO_OLD (text: every turn fails with it as a 400 API error, e.g. the "newer version is required" one),
// FAKE_ERROR_ON (text: a message whose line holds it gets an error result), FAKE_MODEL (resolved model id in the init message), FAKE_LOG (file: append "ARGS <json>" at start and each stdin line).
import fs from 'node:fs';
import readline from 'node:readline';

const sid = process.env.FAKE_SID || 'sid-1';
const reply = process.env.FAKE_REPLY ?? 'ok';
const tools = JSON.parse(process.env.FAKE_TOOLS || '[]');
const delay = Number(process.env.FAKE_DELAY_MS || 0);
const subTools = JSON.parse(process.env.FAKE_SUB_TOOLS || '[]');
let bg = process.env.FAKE_BG_WRITE ? JSON.parse(process.env.FAKE_BG_WRITE) : null;
const toolResults = process.env.FAKE_TOOL_RESULTS === '1';
const textDelay = Number(process.env.FAKE_TEXT_DELAY_MS || 0);
const stale = process.env.FAKE_STALE_RESUME === '1' && process.argv.includes('--resume');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const gate = async (file) => {
  while (file && !fs.existsSync(file)) await sleep(15);
};
let bgAgents = JSON.parse(process.env.FAKE_BG_AGENTS || '[]');
let ownTurn = process.env.FAKE_OWN_TURN ? JSON.parse(process.env.FAKE_OWN_TURN) : null;
// Turns of Claude Code's own run one at a time.
let own = Promise.resolve();
const ownTurnOf = (text, endGate, before) => {
  own = own.then(async () => {
    before?.();
    out({ type: 'system', subtype: 'init', session_id: sid });
    await gate(endGate);
    out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
    out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, num_turns: 1 });
  });
};
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, 'ARGS ' + JSON.stringify(process.argv.slice(2)) + '\n');

let chain = Promise.resolve();
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, line + '\n');
  chain = chain.then(async () => {
    out({ type: 'system', subtype: 'init', session_id: sid, ...(process.env.FAKE_SCRATCHPAD ? { scratchpad_path: process.env.FAKE_SCRATCHPAD } : {}), ...(process.env.FAKE_MODEL ? { model: process.env.FAKE_MODEL } : {}), ...(process.env.FAKE_MCP_FAILED ? { mcp_servers: [{ name: 'coa', status: 'connected' }, ...process.env.FAKE_MCP_FAILED.split(',').map((name) => ({ name, status: 'failed' }))] } : {}) });
    if (delay) await sleep(delay);
    const full = process.env.FAKE_FULL ? JSON.parse(process.env.FAKE_FULL) : null;
    if (full && line.includes(full.on) && !(full.once && fs.existsSync(full.once))) {
      if (full.once) fs.writeFileSync(full.once, '1');
      const text = 'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row. A file being read or a tool output is likely too large for the context window. Try reading in smaller chunks, or use /clear to start fresh.';
      if (full.form !== 'result') out({ type: 'assistant', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] }, parent_tool_use_id: null, is_api_error_message: true });
      const inResult = full.form !== 'synthetic';
      out({ type: 'result', subtype: 'success', is_error: inResult, result: inResult ? text : '', session_id: sid, num_turns: 2 });
      return;
    }
    if (process.env.FAKE_TOO_OLD) {
      out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', api_error_status: 400, result: process.env.FAKE_TOO_OLD, session_id: sid });
      return;
    }
    if (process.env.FAKE_ERROR_ON && line.includes(process.env.FAKE_ERROR_ON)) {
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'save failed', session_id: sid });
      return;
    }
    if (stale) {
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'No conversation found with session ID: x', session_id: sid });
      return;
    }
    tools.forEach((t, i) => {
      out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu' + i, name: t.name, input: t.input }] } });
      if (typeof t.write === 'string' && !t.error) fs.writeFileSync(t.writePath ?? t.input.file_path, t.write);
      if (toolResults) out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu' + i, content: t.error ? 'denied' : 'ok', ...(t.error ? { is_error: true } : {}) }] }, parent_tool_use_id: null });
    });
    if (subTools.length) {
      out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'agent1', name: 'Agent', input: { subagent_type: 'worker', description: 'w' } }] } });
      subTools.forEach((t, i) => {
        out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'su' + i, name: t.name, input: t.input }] }, parent_tool_use_id: 'agent1' });
        if (typeof t.write === 'string' && !t.error) fs.writeFileSync(t.writePath ?? t.input.file_path, t.write);
        out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'su' + i, content: 'ok' }] }, parent_tool_use_id: 'agent1' });
      });
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'agent1', content: 'done' }] }, parent_tool_use_id: null });
    }
    if (bg) out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'bg1', name: 'Agent', input: { subagent_type: 'worker', description: 'w', run_in_background: true } }] }, parent_tool_use_id: null });
    if (bg) out({ type: 'system', subtype: 'task_started', task_type: 'local_agent', tool_use_id: 'bg1', task_id: 'bgtask1', subagent_type: 'worker', description: 'w', is_backgrounded: true });
    if (process.env.FAKE_COMPACT === '1') out({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 133000 } });
    const launched = bgAgents;
    bgAgents = [];
    for (const a of launched) {
      out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: a.id, name: 'Agent', input: { subagent_type: a.agent, description: 'w', run_in_background: true } }] }, parent_tool_use_id: null });
      out({ type: 'system', subtype: 'task_started', task_type: 'local_agent', tool_use_id: a.id, task_id: 'task-' + a.id, subagent_type: a.agent, description: 'w', is_backgrounded: true });
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: a.id, content: 'Async agent launched successfully' }] }, parent_tool_use_id: null, tool_use_result: { isAsync: true, status: 'async_launched' } });
    }
    if (textDelay) await sleep(textDelay);
    await gate(process.env.FAKE_GATE);
    for (const f of (process.env.FAKE_RM || '').split(',').filter(Boolean)) fs.rmSync(f, { force: true });
    if (reply) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: reply } } });
      out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: reply }] } });
    }
    out({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: sid });
    for (const a of launched) {
      void gate(a.gate).then(() => {
        fs.writeFileSync(a.path, a.content);
        out({ type: 'system', subtype: 'task_notification', status: 'completed', task_id: 'task-' + a.id, tool_use_id: a.id });
        ownTurnOf(a.agent + ' is done', a.reportGate);
      });
    }
    if (ownTurn) {
      const o = ownTurn;
      ownTurn = null;
      void gate(o.gate).then(() => ownTurnOf('A shell command finished', o.endGate));
    }
    if (bg) {
      const b = bg;
      bg = null;
      setTimeout(() => {
        fs.writeFileSync(b.path, b.content);
        out({ type: 'system', subtype: 'task_notification', status: 'completed', task_id: 'bgtask1', tool_use_id: 'bg1' });
        out({ type: 'system', subtype: 'init', session_id: sid });
        out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'The worker is done' }] } });
        out({ type: 'result', subtype: 'success', is_error: false, result: 'The worker is done', session_id: sid, num_turns: 1 });
      }, Number(b.delayMs || 0)).unref?.();
    }
  });
});
rl.on('close', () => chain.then(() => process.exit(0)));
