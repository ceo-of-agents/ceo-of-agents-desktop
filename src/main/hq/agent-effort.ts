// What an agent file (`.claude/agents/<agent>.md`) asks for in its frontmatter, as Claude Code reads it: the reasoning effort (`effort:`) and the model (`model:`).
import { EFFORTS } from '../settings';
import type { EffortLevel } from '../../shared/types';
import { readAgentFile } from './connectors';
import { parseFrontmatter } from './org-chart';

/** Pure: the effort a frontmatter value names (low, medium, high, xhigh or max), or null for anything else. */
export function parseEffort(value: unknown): EffortLevel | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return EFFORTS.includes(v as EffortLevel) ? (v as EffortLevel) : null;
}

/** The effort in the frontmatter of the agent file's text, or null (none, invalid, no frontmatter). */
export function effortOfAgentText(text: string): EffortLevel | null {
  return parseEffort(parseFrontmatter(text).data.effort);
}

/** The effort of `agent`'s file in the hq (a plain file inside `.claude/agents/`, under the size cap), or null. Never throws. */
export function agentEffort(hqPath: string, agent: string): EffortLevel | null {
  try {
    const text = readAgentFile(hqPath, agent, { plainOnly: true });
    return text === null ? null : effortOfAgentText(text);
  } catch {
    return null;
  }
}

/** The model of `agent`'s file in the hq (same rules as `agentEffort`), or null. `inherit` is returned as written. Never throws. */
export function agentModel(hqPath: string, agent: string): string | null {
  try {
    const text = readAgentFile(hqPath, agent, { plainOnly: true });
    const v = text === null ? undefined : parseFrontmatter(text).data.model;
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}
