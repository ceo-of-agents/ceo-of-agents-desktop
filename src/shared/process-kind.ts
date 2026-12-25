// What kind of work an agent does, from its name (never from what it is allowed to do). One rule for the side panel, the
// running work sheet and the org chart. Pure.

export type AgentKind = 'worker' | 'reader' | 'other';

export function processKind(agentName: string): AgentKind {
  const name = agentName.trim().toLowerCase();
  if (name === 'worker' || name.endsWith('-worker') || name === 'general-purpose') return 'worker';
  if (name === 'reader' || name.endsWith('-reader') || name === 'explore') return 'reader';
  return 'other';
}
