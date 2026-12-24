// The PreToolUse hook of a process that creates, changes or runs a task (`run.ts`), bundled to `dist/scheduled-hook.js`. It runs before
// any permission check. Arguments: the asked call as JSON and the path of the marker. It lets through ToolSearch, the app's
// permission prompt tool (denied, every change would be refused) and the asked call once, saying nothing so that the
// permission gate still asks (never "allow"); everything else is denied.
import fs from 'node:fs';
import { PERMISSION_TOOL, REMOTE_TRIGGER } from '../../shared/remote-trigger-name';
import { callHash, isAskedCall, type HookCall } from './call';

const deny = (): void => {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Not the call the app asked for.' } }));
};

let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c: string) => (text += c));
process.stdin.on('end', () => {
  try {
    const { tool_name, tool_input } = JSON.parse(text) as { tool_name?: unknown; tool_input?: unknown };
    if (tool_name === 'ToolSearch' || tool_name === PERMISSION_TOOL) return;
    const [call, marker] = process.argv.slice(2);
    const asked = tool_name === REMOTE_TRIGGER ? (JSON.parse(call) as HookCall) : null;
    if (asked && (asked.action === 'create' ? callHash(tool_input) === asked.hash : isAskedCall(tool_input, asked))) {
      // Fails when the call was let through before.
      fs.writeFileSync(marker, '', { flag: 'wx' });
      return;
    }
  } catch {
    // denied below
  }
  deny();
});
