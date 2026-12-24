// The tools removed from every task the app creates. The list says what is removed, not what is left: a tool Claude adds
// later is open to a task until it is added here. Pure.
import type { PlanScope } from './plan';

const GROUPS = {
  shell: ['Bash', 'PowerShell', 'Monitor', 'REPL'],
  files: ['Edit', 'Write', 'NotebookEdit', 'EnterWorktree', 'ExitWorktree'],
  web: ['WebFetch', 'WebSearch'],
  publishing: ['Artifact', 'ShareOnboardingGuide', 'CodeHost'],
  messages: ['SendMessage', 'SendUserFile', 'PushNotification'],
  others: ['Agent', 'Workflow', 'RemoteTrigger', 'CronCreate', 'CronDelete', 'ScheduleWakeup'],
  connectors: ['mcp__*'],
} as const;

/** The tools removed from a task of this scope. No scope opens any yet. */
export function lockFor(_scope: PlanScope): string[] {
  return Object.values(GROUPS).flat();
}

/** The same set: no more and no less. */
export function lockHeld(blocked: readonly string[] | undefined, expected: readonly string[]): boolean {
  if (!blocked) return false;
  const [a, b] = [new Set(blocked), new Set(expected)];
  return a.size === b.size && [...b].every((tool) => a.has(tool));
}
