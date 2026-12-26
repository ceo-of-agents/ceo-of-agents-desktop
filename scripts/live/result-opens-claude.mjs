// A fake `claude -p` for `result-opens.mjs`: it answers a message that holds `REPLY[[text]]` with that text, after a short wait.
import readline from 'node:readline';

const say = (o) => process.stdout.write(JSON.stringify({ session_id: 'sess-1', ...o }) + '\n');
let chain = Promise.resolve();
let n = 0;

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const got = /REPLY\[\[(.*?)\]\]/s.exec(line);
  if (!got) return;
  chain = chain.then(async () => {
    const text = JSON.parse(`"${got[1]}"`);
    say({ type: 'system', subtype: 'init', cwd: process.cwd(), model: 'claude-opus-5-5', permissionMode: 'default', tools: ['Read'], mcp_servers: [] });
    await new Promise((r) => setTimeout(r, 1500));
    n++;
    say({ type: 'assistant', message: { model: 'claude-opus-5-5', id: `msg_${n}`, type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: null }, parent_tool_use_id: null, uuid: `a-${n}` });
    say({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, uuid: `r-${n}` });
  });
});
