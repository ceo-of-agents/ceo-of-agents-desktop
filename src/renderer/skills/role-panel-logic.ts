// The role Skills panel's pure rules (spec 6.3, 6.4, 13): the mode choice, the size warning, the list of skills that can be connected
// (suggestions first with their reason, then the org's own, personal, pending, computer and plugin skills), empty texts and the drift line.
// No React and no window.coa here, so it is tested without a DOM.
import type { RoleMode } from '../../shared/skills-yaml';
import type { DriftItem, RoleSkills } from '../../shared/skills-api';
import { SUGGEST_THRESHOLD, scoreRole } from '../../shared/skills-suggest';
import { t } from '../../shared/strings';
import { blocksConnect, isConnectable, matchesQuery, type RoleInfo, type SkillItem } from './skills-logic';

/**
 * The size past which the panel adds "Many assigned skills make every chat longer" (spec 6.3: "a size set by engineering"):
 * 8 assigned skills or about 20,000 tokens, whichever comes first. Every assigned skill is sent in full to each chat, so both
 * the count and the weight matter; 8 skills of the usual few hundred tokens stay far below 20,000, so a long list of small skills
 * and a few very large ones are both caught.
 */
export const ATTENTION_SKILLS = 8;
export const ATTENTION_TOKENS = 20_000;

/** Where the Skills view opens when something else sends it: a skill's detail (at its Check section with `check`), or the list filtered to an org. `nonce` makes the same target count again. */
export interface SkillsTarget {
  nonce: number;
  key?: string;
  check?: boolean;
  orgId?: string;
}

export const isHeavy = (role: Pick<RoleSkills, 'skills' | 'tokenEstimate'>): boolean => role.skills.length >= ATTENTION_SKILLS || role.tokenEstimate >= ATTENTION_TOKENS;

export type ModeControl =
  /** A department the app can switch: two radios. */
  | { kind: 'choice' }
  /** The agent file's tools list lacks Skill: the first mode needs a tool grant (a card), so it shows "Ask the chief of staff". */
  | { kind: 'ask' }
  /** A user-level own agent: the mode is shown, not changed. */
  | { kind: 'own' }
  /** The chief of staff: a fixed sentence. */
  | { kind: 'cos' };

export function modeControl(role: Pick<RoleSkills, 'modeSwitch'>): ModeControl {
  switch (role.modeSwitch) {
    case 'needs-tool-grant':
      return { kind: 'ask' };
    case 'own-agent':
      return { kind: 'own' };
    case 'cos-fixed':
      return { kind: 'cos' };
    default:
      return { kind: 'choice' };
  }
}

export const modeLabel = (mode: RoleMode): string => t(mode === 'only-assigned' ? 'skills.panel.mode.only' : 'skills.panel.mode.plus');

/** "No skills assigned. ..." for the role's mode (the chief of staff always keeps on-demand skills). */
export const emptyText = (name: string, mode: RoleMode): string => t(mode === 'only-assigned' ? 'skills.panel.empty.only' : 'skills.panel.empty.plus', { name });

/** The sentence under "Out of step with the agent file": what differs. */
export function driftDetail(drift: readonly DriftItem[]): string {
  return drift.map((d) => t(d.kind === 'mode' ? 'skills.panel.drift.mode' : 'skills.panel.drift.skills')).join(' ');
}

/** The group order of the connectable list after the suggestions: the org's own, personal, waiting, this computer, plugins. */
const GROUP_RANK: Readonly<Record<string, number>> = { org: 0, personal: 1, 'personal-pending': 2, computer: 3, plugin: 4 };

export interface Candidate {
  item: SkillItem;
  /** "Suggested: mentions brand, logo", null when the skill is not a suggestion for this role. */
  suggestion: string | null;
  score: number;
  /** The check blocks copying: the row offers "Check first". */
  blocked: boolean;
  /** The skill has problems that stop it from being connected: the row offers "See problem". */
  problem: boolean;
}

/**
 * The skills that can be connected to this role: every connectable skill of this org's own, the personal area, the waiting ones,
 * this computer and the plugins that the role does not have yet (other orgs' skills are connected from the Skills view). Suggestions
 * come first, best first, then the rest by group and name. `query` filters like the Skills view's search.
 */
export function candidatesFor(items: readonly SkillItem[], role: RoleInfo, query: string, suggest?: { displayName?: string; personaName?: string; purpose?: string }): Candidate[] {
  const out: Candidate[] = [];
  for (const item of items) {
    if (!isConnectable(item.source)) continue;
    if (item.source.kind === 'org' && item.source.orgId !== role.orgId) continue;
    if (item.connections.some((c) => c.orgId === role.orgId && c.roleId === role.roleId)) continue;
    if (!matchesQuery(item, query)) continue;
    const s = scoreRole({ name: item.skill.name, description: item.skill.description, whenToUse: item.skill.whenToUse }, { roleId: role.roleId, displayName: role.isCos ? undefined : (suggest?.displayName ?? role.name), personaName: role.agent ?? suggest?.personaName, purpose: suggest?.purpose, catalogId: role.catalogId });
    const suggested = s.score >= SUGGEST_THRESHOLD;
    out.push({
      item,
      suggestion: suggested ? t('skills.suggest.reason', { words: s.matched.slice(0, 3).join(', ') }) : null,
      score: suggested ? s.score : 0,
      blocked: blocksConnect(item),
      problem: item.skill.problems.length > 0,
    });
  }
  const rank = (c: Candidate): number => GROUP_RANK[c.item.source.kind] ?? 9;
  const byName = (a: Candidate, b: Candidate): number => a.item.skill.name.localeCompare(b.item.skill.name) || a.item.source.id.localeCompare(b.item.source.id);
  return out.sort((a, b) => (a.suggestion ? 0 : 1) - (b.suggestion ? 0 : 1) || (a.suggestion ? b.score - a.score || byName(a, b) : rank(a) - rank(b) || byName(a, b)));
}

/** The "Disconnect" and "Connect" announcements. */
export const connectedMessage = (skill: string, name: string): string => t('skills.panel.live.connected', { skill, name });
export const disconnectedMessage = (skill: string, name: string): string => t('skills.panel.live.disconnected', { skill, name });
