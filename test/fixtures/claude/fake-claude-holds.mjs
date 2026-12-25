// A fake `claude -p` (no model call, invented data) that exits by itself while a process it started holds its stdout.
// HOLD_MODE: "early" (the result, then the exit a moment later) | "last" (the result as the last thing before the exit) |
// "none" (no result). HOLD_PID: the file that gets the id of the process left behind.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.env.HOLD_MODE;
const trial = process.argv.includes('--input-format');
const report = { read: ['2 notes'], nothingRead: false, would: ['a line on the page'], unsure: [] };
const lines = trial
  ? [{ type: 'result', subtype: 'success', is_error: false, result: `\`\`\`json\n${JSON.stringify(report)}\n\`\`\`` }]
  : [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't0', name: 'RemoteTrigger', input: { action: 'list' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't0', content: 'HTTP 200\n{"data":[]}' }] } },
    ];

process.stdin.once('data', () => {
  // Detached: out of reach of the signal to the group, and on Windows it would die with this process otherwise.
  // Its cwd is elsewhere: it holds only the output, as Windows does not remove a folder a process works in.
  const held = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: path.dirname(process.execPath), stdio: ['ignore', 'inherit', 'ignore'], detached: true, windowsHide: true });
  held.unref();
  fs.writeFileSync(process.env.HOLD_PID, String(held.pid));
  if (mode === 'none') process.exit(0);
  process.stdout.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(''), () => {
    if (mode === 'last') process.exit(0);
    setTimeout(() => process.exit(0), 300);
  });
});
