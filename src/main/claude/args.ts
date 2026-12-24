import { APP_SESSION_PROMPT } from '../config';
import { REMOTE_TRIGGER } from '../../shared/remote-trigger';
import type { EffortLevel, PermissionMode } from '../../shared/types';

export interface ClaudeArgsOptions {
  permissionMode: PermissionMode;
  mcpConfigJson: string;
  /** JSON for `--settings` (`{"deniedMcpServers": [...]}`, see forbidden-connectors.ts); the app's `ask` rules are merged into it (`withAskRules`). */
  settingsJson?: string | null;
  /** The "MCP lock": `--strict-mcp-config`, so only the app's own `--mcp-config` server starts (the permission prompt tool still works). */
  strictMcp?: boolean;
  resumeSessionId?: string | null;
  agent?: string | null;
  /** JSON for `--agents`: a user-level agent the chat cannot load itself (see hq/user-agent.ts), only when set. */
  agentsJson?: string | null;
  model?: string | null;
  /** Reasoning effort; null when the model has no effort setting (no `--effort`). */
  effort: EffortLevel | null;
  pluginDir?: string | null;
  allowedTools: string[];
  /** Extra folders Claude Code may read (`--add-dir`), each its own argument. */
  addDirs?: string[];
  /**
   * The role's assigned skills as a text file (`--append-system-prompt-file`, see skills/session-prompt.ts), only when set. A single-value
   * flag (not variadic), placed right after `--append-system-prompt`; Claude Code appends both.
   */
  appendSystemPromptFile?: string | null;
  /** A sentence added after `APP_SESSION_PROMPT`. The same for every process of a chat, or it would restart. */
  appPromptExtra?: string | null;
  /** Rules Claude Code must refuse (from the hq's permissions.deny). */
  disallowedTools?: string[];
}

/**
 * Tools every chat must ask about, whatever the hq's or the user's allow rules and the permission mode say. `RemoteTrigger`
 * manages the user's cloud scheduled tasks. Claude Code documents that an `ask` rule wins over an allow rule and still
 * prompts in auto mode; that it does so for this tool has NOT been checked live.
 */
export const ASK_RULES: readonly string[] = [REMOTE_TRIGGER];

/**
 * The `--settings` JSON with `permissions.ask` holding `ASK_RULES`; every other key is kept. Always valid JSON: a value that is
 * not a JSON object (the app never builds one) is replaced, and the deny rules still reach the chat in `--disallowedTools`.
 */
export function withAskRules(settingsJson: string | null | undefined): string {
  const object = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  let settings: Record<string, unknown> = {};
  try {
    settings = object(JSON.parse(settingsJson || '{}'));
  } catch {
    // not JSON: see above
  }
  const permissions = object(settings.permissions);
  const ask = Array.isArray(permissions.ask) ? (permissions.ask as unknown[]) : [];
  return JSON.stringify({ ...settings, permissions: { ...permissions, ask: [...new Set([...ask, ...ASK_RULES])] } });
}

/** Arguments for one long-lived headless claude process (stream-json in and out). */
export function buildClaudeArgs(o: ClaudeArgsOptions): string[] {
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Always the same text, so it never makes a running session look out of date.
    '--append-system-prompt',
    o.appPromptExtra ? `${APP_SESSION_PROMPT} ${o.appPromptExtra}` : APP_SESSION_PROMPT,
    ...(o.appendSystemPromptFile ? ['--append-system-prompt-file', o.appendSystemPromptFile] : []),
    '--permission-mode',
    o.permissionMode,
    '--permission-prompt-tool',
    'mcp__coa__permission_prompt',
    '--mcp-config',
    o.mcpConfigJson,
  ];
  // `--mcp-config` is variadic: an option always follows it (`--strict-mcp-config` or `--setting-sources`). Without the lock there is
  // no `--strict-mcp-config`: the chat loads the servers Claude Code loads in the hq folder, and the deny rules and
  // `deniedMcpServers` limit them.
  if (o.strictMcp) args.push('--strict-mcp-config');
  args.push('--setting-sources', 'project,local');
  args.push('--settings', withAskRules(o.settingsJson));
  // Both flags are variadic: each rule is its own argument (rules can hold commas and spaces), and a `--` option always follows.
  if (o.allowedTools.length > 0) args.push('--allowedTools', ...o.allowedTools);
  if (o.disallowedTools && o.disallowedTools.length > 0) args.push('--disallowedTools', ...o.disallowedTools);
  if (o.resumeSessionId) args.push('--resume', o.resumeSessionId);
  if (o.agentsJson) args.push('--agents', o.agentsJson);
  if (o.agent) args.push('--agent', o.agent);
  if (o.model) args.push('--model', o.model);
  // Variadic as well: only options or the end of the line follow it.
  if (o.addDirs && o.addDirs.length > 0) args.push('--add-dir', ...o.addDirs);
  // Single-value flag, always pushed after the variadic --allowedTools/--disallowedTools (a `--` option follows them).
  if (o.effort) args.push('--effort', o.effort);
  if (o.pluginDir) args.push('--plugin-dir', o.pluginDir);
  return args;
}
