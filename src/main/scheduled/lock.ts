// The tools removed from every task the app creates. The list says what is removed, not what is left: a tool Claude adds
// later is open to a task until it is added here. Pure.
import { toolPrefix } from '../hq/forbidden-connectors';
import type { ConnectorRef, PlanScope } from './plan';

const GROUPS = {
  shell: ['Bash', 'PowerShell', 'Monitor', 'REPL'],
  files: ['Edit', 'Write', 'NotebookEdit', 'EnterWorktree', 'ExitWorktree'],
  web: ['WebFetch', 'WebSearch'],
  publishing: ['Artifact', 'ShareOnboardingGuide', 'CodeHost'],
  messages: ['SendMessage', 'SendUserFile', 'PushNotification'],
  others: ['Agent', 'Workflow', 'RemoteTrigger', 'CronCreate', 'CronDelete', 'ScheduleWakeup'],
} as const;

/** The characters a server's name can start with in a tool's name. */
const FIRST = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'];
const CLAUDE_AI = 'claude_ai_';
/** Servers a run can have that are not the account's connectors. */
const SYSTEM_SERVERS = ['Claude_Code_Remote', 'claude-code-remote', 'github', 'GitHub'];

/** A name as a tool's name can write it: a space as `_` or as `-`. */
const spellings = (name: string): string[] => [...new Set([name, name.replace(/ /g, '-')].map((n) => toolPrefix(n).slice('mcp__'.length)))];
const forms = (name: string): string[] => spellings(name).flatMap((s) => [s, CLAUDE_AI + s]);
/** Every server name a run may give a picked connector's tools. */
const serversOf = ({ name, uuid }: ConnectorRef): string[] => [...forms(name), uuid];

/**
 * The connector tools removed. A deny pattern takes only `*` and always wins, so nothing can be excepted from `mcp__*`: with a
 * picked connector, every other first character is closed (also after `claude_ai_`), then the servers known by name.
 * What stays open: a server not known by name (or another connector named by its uuid) that starts with the same character
 * as a picked name or uuid, or with `c`, which `claude_ai_` keeps open.
 */
function connectorLock({ connectors, others }: PlanScope): string[] {
  if (connectors.length === 0) return ['mcp__*'];
  const picked = connectors.flatMap(serversOf);
  const names = connectors.flatMap((c) => spellings(c.name));
  const closedStarts = (prefix: string, open: string[]) => FIRST.filter((c) => !open.some((o) => o.startsWith(c))).map((c) => prefix + c);
  const starts = [...closedStarts('mcp__', picked), ...closedStarts(`mcp__${CLAUDE_AI}`, names)];
  const byName = [...others, ...SYSTEM_SERVERS].flatMap(forms).map((server) => `mcp__${server}__`).filter((p) => !starts.some((s) => p.startsWith(s)));
  return [...starts, ...new Set(byName)].map((p) => `${p}*`);
}

/** The tools removed from a task of this scope. */
export function lockFor(scope: PlanScope): string[] {
  return [...Object.values(GROUPS).flat(), ...connectorLock(scope)];
}

/** Whether the lock would take a picked connector's own tools, or a server to close has a picked one's name in any case. */
export function lockConflict(scope: PlanScope): boolean {
  if (scope.connectors.length === 0) return false;
  const picked = scope.connectors.flatMap(serversOf);
  const low = new Set(picked.map((s) => s.toLowerCase()));
  if ([...scope.others, ...SYSTEM_SERVERS].flatMap(forms).some((s) => low.has(s.toLowerCase()))) return true;
  const patterns = connectorLock(scope).map((p) => p.slice(0, -1));
  // Either way round: a pattern may be a whole start of its tools, or name some of them.
  return picked.some((server) => patterns.some((p) => `mcp__${server}__`.startsWith(p) || p.startsWith(`mcp__${server}__`)));
}

/** The same set: no more and no less. */
export function lockHeld(blocked: readonly string[] | undefined, expected: readonly string[]): boolean {
  if (!blocked) return false;
  const [a, b] = [new Set(blocked), new Set(expected)];
  return a.size === b.size && [...b].every((tool) => a.has(tool));
}
