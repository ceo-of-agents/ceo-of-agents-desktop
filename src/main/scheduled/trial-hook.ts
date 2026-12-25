// The PreToolUse hook of a trial, bundled to `dist/scheduled-trial-hook.js`. It runs before any permission check. Arguments:
// the path of the allow file and the path of the log. It passes ToolSearch and the app's permission prompt tool. A tool the
// allow file permits (read afresh each time) is noted in the log, and nothing is said, so that the permission gate still asks
// (never "allow"). Everything else is denied, as is anything that cannot be read or noted.
import fs from 'node:fs';
import { PERMISSION_TOOL } from '../../shared/remote-trigger-name';
import { allowOf, trialAllows } from './trial-guard';

const REASON =
  'This is a trial: only tools that say they only read may run, and this one does not say it only reads. Do not try another way. Write in your answer what would be changed.';

const deny = (): void => {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REASON } }));
};

let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c: string) => (text += c));
process.stdin.on('error', () => {
  deny();
  process.exit(0);
});
process.stdin.on('end', () => {
  try {
    const { tool_name, tool_input, mcp_server } = JSON.parse(text) as { tool_name?: unknown; tool_input?: unknown; mcp_server?: unknown };
    if (tool_name === 'ToolSearch' || tool_name === PERMISSION_TOOL) return;
    const [allowFile, log] = process.argv.slice(2);
    const allow = allowOf(JSON.parse(fs.readFileSync(allowFile, 'utf8')));
    // A server that is named has to be named as expected: anything else is refused.
    const server = (mcp_server as { name?: unknown } | null | undefined)?.name;
    const known = mcp_server === undefined || typeof server === 'string';
    if (allow && known && typeof tool_name === 'string' && trialAllows(tool_name, tool_input, allow, server as string | undefined)) {
      fs.appendFileSync(log, `${JSON.stringify(tool_name)}\n`);
      return;
    }
  } catch {
    // denied below
  }
  deny();
});
