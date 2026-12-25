// What the org chart says about skills (spec 11.1, 11.4, 11.5): the skills of an org as pills (each one once, with the roles that use it
// and its markers), the count label under a role, accessible names and descriptions, and what a hover or focus lights up.
// Pure: no React, no window.coa.
import { COS_ROLE, parseRef } from '../shared/skills';
import type { AssignedSkill, OrgSkills, RoleSkills } from '../shared/skills-api';
import { t, tn } from '../shared/strings';
import type { SkillItem } from './skills/skills-logic';

/** The markers of a skill, most urgent first (spec 11.1): needs a check, needs tools or plugin files, the original changed, adapted. */
export type SkillMarker = 'needsCheck' | 'needsTools' | 'changed' | 'adapted';
export const MARKER_ORDER: readonly SkillMarker[] = ['needsCheck', 'needsTools', 'changed', 'adapted'];

/** The markers one assigned skill carries. */
export function assignedMarkers(a: AssignedSkill): SkillMarker[] {
  const out: SkillMarker[] = [];
  if (a.fork?.needsCheck) out.push('needsCheck');
  if (a.needsTools.length > 0 || a.fork?.needsPluginFiles) out.push('needsTools');
  if (a.fork?.originalChanged) out.push('changed');
  if (a.fork?.adapted) out.push('adapted');
  return out;
}

export interface ChartSkill {
  /** `org/<name>` or `plugin/<plugin>/<name>`. */
  ref: string;
  name: string;
  /** The plugin's name for a plugin skill (shown as a prefix). */
  plugin?: string;
  /** The visible text: "ceo-of-agents · intake" or the name. */
  text: string;
  /** Role ids (`cos` and department ids) that use it, in the order of `roleOrder`. */
  roles: string[];
  /** The union of the markers over the roles, most urgent first. */
  markers: SkillMarker[];
  needsCheck: boolean;
  /** Roles whose agent file lacks a tool this skill names. */
  needsToolsRoles: string[];
  pluginFiles: boolean;
  originalChanged: boolean;
  adapted: boolean;
}

/** The skills of an org as pills: each distinct reference once, with its roles in `roleOrder` (the chief of staff, then the departments). */
export function chartSkills(org: OrgSkills | null | undefined, roleOrder: readonly string[]): ChartSkill[] {
  if (!org) return [];
  const byRef = new Map<string, ChartSkill>();
  const roles = [...org.roles].sort((a, b) => rank(roleOrder, a.roleId) - rank(roleOrder, b.roleId));
  for (const role of roles) {
    for (const a of role.skills) {
      let s = byRef.get(a.ref);
      if (!s) {
        const parsed = parseRef(a.ref);
        const plugin = parsed?.kind === 'plugin' ? parsed.plugin : undefined;
        s = { ref: a.ref, name: a.name, plugin, text: plugin ? `${plugin} · ${a.name}` : a.name, roles: [], markers: [], needsCheck: false, needsToolsRoles: [], pluginFiles: false, originalChanged: false, adapted: false };
        byRef.set(a.ref, s);
      }
      s.roles.push(role.roleId);
      if (a.fork?.needsCheck) s.needsCheck = true;
      if (a.needsTools.length > 0) s.needsToolsRoles.push(role.roleId);
      if (a.fork?.needsPluginFiles) s.pluginFiles = true;
      if (a.fork?.originalChanged) s.originalChanged = true;
      if (a.fork?.adapted) s.adapted = true;
    }
  }
  for (const s of byRef.values()) {
    s.markers = MARKER_ORDER.filter((m) => (m === 'needsCheck' ? s.needsCheck : m === 'needsTools' ? s.needsToolsRoles.length > 0 || s.pluginFiles : m === 'changed' ? s.originalChanged : s.adapted));
  }
  return [...byRef.values()];
}

function rank(order: readonly string[], id: string): number {
  const i = order.indexOf(id);
  return i < 0 ? order.length : i;
}

// ---- the count label under a role (11.1) ----

export interface RoleSummary {
  count: number;
  /** The most urgent marker among the role's skills, with how many skills carry it. */
  marker: { kind: SkillMarker; count: number } | null;
}

export function roleSummary(role: RoleSkills | null | undefined): RoleSummary {
  const list = role?.skills ?? [];
  const per = list.map(assignedMarkers);
  for (const kind of MARKER_ORDER) {
    const count = per.filter((m) => m.includes(kind)).length;
    if (count > 0) return { count: list.length, marker: { kind, count } };
  }
  return { count: list.length, marker: null };
}

/** "3 skills", "1 skill", "No skills" (assigned skills only). */
export const countText = (n: number): string => (n === 0 ? t('skills.chart.none') : tn('skills.count', n));

const markerPhrase = (m: { kind: SkillMarker; count: number }): string => tn(`skills.chart.note.${m.kind}`, m.count);

/** "3 skills for Design and brand, one needs a check. Open skills." */
export function countLabelName(name: string, s: RoleSummary): string {
  return t('skills.chart.label', { count: countText(s.count), name, note: s.marker ? t('skills.chart.label.note', { text: markerPhrase(s.marker) }) : '' });
}

/** The treeitem's `aria-description`: "3 skills". */
export const nodeDescription = (s: RoleSummary): string => countText(s.count);

// ---- pills: names, descriptions, tooltip (11.5) ----

/** "A", "A and B", "A, B and C". */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return t('skills.chart.list', { head: items.slice(0, -1).join(', '), last: items[items.length - 1] });
}

/** The name of a role inside a sentence: departments by their display name, the chief of staff as "the chief of staff". */
export const roleInSentence = (roleId: string, names: Readonly<Record<string, string>>): string => (roleId === COS_ROLE ? t('skills.chart.cosLower') : (names[roleId] ?? roleId));

/** "Also used by Ada": what the chief of staff badge on a pill (and its legend line) says. */
export const cosBadgeText = (cosName: string): string => t('skills.chart.cosBadge', { name: cosName });

export const pillName = (s: Pick<ChartSkill, 'text'>): string => t('skills.chart.pill', { name: s.text });

/** "Used by Design and brand, Engineering and the chief of staff. Adapted by this org. The original changed. Needs a tool Engineering lacks." Only the parts that apply. */
export function pillDescription(s: ChartSkill, names: Readonly<Record<string, string>>, cosBadgeName?: string): string {
  const parts = [t('skills.chart.desc.usedBy', { roles: listText(s.roles.map((r) => roleInSentence(r, names))) })];
  if (cosBadgeName) parts.push(`${cosBadgeText(cosBadgeName)}.`);
  if (s.adapted) parts.push(t('skills.chart.desc.adapted'));
  if (s.originalChanged) parts.push(t('skills.chart.desc.changed'));
  if (s.needsCheck) parts.push(t('skills.chart.desc.needsCheck'));
  if (s.pluginFiles) parts.push(t('skills.chart.desc.pluginFiles'));
  if (s.needsToolsRoles.length > 0) parts.push(tn('skills.chart.desc.needsTool', s.needsToolsRoles.length, { roles: listText(s.needsToolsRoles.map((r) => roleInSentence(r, names))) }));
  return parts.join(' ');
}

export const moreName = (count: number, org: string): string => t('skills.chart.more.label', { count, org, skills: t('sidebar.skills') });
export const plusName = (count: number, role: string): string => t('skills.chart.plus.label', { count, role });

/** The live message when the switch changes: "Skills shown: 12" or "Skills hidden". */
export const toggleMessage = (show: boolean, count: number): string => (show ? t('skills.chart.live.shown', { count }) : t('skills.chart.live.hidden'));

// ---- density (spec 11.3): how many pills the chart draws ----

/** A role with more than this many skills of its own shows `OWN_SHOWN` of them and a "+N" pill. */
export const MAX_OWN_SKILLS = 5;
export const OWN_SHOWN = 4;
/** The chart draws at most this many skill pills; the least shared ones fold into one "+N more skills" pill. */
export const MAX_PILLS = 24;

export interface PillPlan {
  /** The skills each role holds as pills, by role id: one pill per skill, held by the first department that uses it (the chief of staff only when no department does). */
  held: Map<string, ChartSkill[]>;
  /** The "+N" pill of a role: how many of its own skills are not shown. */
  plus: Map<string, number>;
  /** Skills folded into the "+N more skills" pill. */
  folded: number;
}

/** Which pills the chart shows and under which role they sit. Pure. */
export function planPills(skills: readonly ChartSkill[], roleIds: readonly string[]): PillPlan {
  const known = new Set(roleIds);
  const own = new Map<string, ChartSkill[]>();
  for (const s of skills) {
    const owner = s.roles.find((r) => r !== COS_ROLE && known.has(r)) ?? s.roles.find((r) => known.has(r));
    if (owner) own.set(owner, [...(own.get(owner) ?? []), s]);
  }
  const held = new Map<string, ChartSkill[]>();
  const plus = new Map<string, number>();
  for (const [roleId, list] of own) {
    if (list.length <= MAX_OWN_SKILLS) held.set(roleId, list);
    else {
      held.set(roleId, list.slice(0, OWN_SHOWN));
      plus.set(roleId, list.length - OWN_SHOWN);
    }
  }
  let folded = 0;
  const total = () => [...held.values()].reduce((n, l) => n + l.length, 0) + plus.size;
  while (total() > MAX_PILLS) {
    // Fold the least shared skill, the last one first.
    let pick: { roleId: string; index: number; used: number } | null = null;
    for (const [roleId, list] of held) list.forEach((s, index) => (pick === null || s.roles.length <= pick.used ? (pick = { roleId, index, used: s.roles.length }) : undefined));
    if (!pick) break;
    const { roleId, index } = pick as { roleId: string; index: number };
    held.set(roleId, (held.get(roleId) ?? []).filter((_, i) => i !== index));
    folded++;
  }
  return { held, plus, folded };
}

// ---- opening a skill from the chart ----

/** The key of the Skills view's item for an assigned reference: `org:<orgId>|<name>`, or the plugin source's item. */
export function skillKeyOf(orgId: string, ref: string, items: readonly Pick<SkillItem, 'key' | 'source' | 'skill'>[]): string | null {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  if (parsed.kind === 'org') return `org:${orgId}|${parsed.name}`;
  if (parsed.kind === 'plugin') return items.find((i) => i.source.kind === 'plugin' && i.skill.ref === ref)?.key ?? null;
  return null;
}
