// The Skills view's pure logic: items (a skill with its source and connections), filters, search, sort, counts, the attention count,
// chips and markers, the connect dialog's tree (tri-state checks, suffixes, the plan to apply and its summary) and plain texts.
// No React and no window.coa here, so it is tested without a DOM.
import { COS_ROLE, MAX_SKILLS_PER_ROLE, parseRef, type CheckReason, type ForkState, type SkillFile, type SkillSource } from '../../shared/skills';
import type { AddedSkill, AssignedSkill, ConnectionPlan, DirectoryState, DiscoverResult, ImportCandidate, OrgCopy, OrgSkills, SkillView, SkipReason, SourceSkills } from '../../shared/skills-api';
import { filterDiscover, type AccountProblem } from '../../shared/skills-import';
import { suggestRoles, type Suggestion, type SuggestRole } from '../../shared/skills-suggest';
import type { ResolvedLook } from '../../shared/looks';
import { own } from '../../shared/own';
import type { OrgChart } from '../../shared/types';
import { t, tn } from '../../shared/strings';
import { formatDateLong, formatDateLongTime, formatNumber } from '../../shared/format';

// ---- Orgs and roles -----------------------------------------------------------------------------------------------

/** What the view knows about one org: its summary, its skills file and its chart (for the roles' looks, catalog ids and agents). */
export interface OrgData {
  id: string;
  name: string;
  iconStamp: string | null;
  available: boolean;
  skills: OrgSkills | null;
  chart: OrgChart | null;
}

export interface RoleInfo {
  orgId: string;
  roleId: string;
  /** "Chief of staff" for the chief of staff, else the department's display name. */
  name: string;
  isCos: boolean;
  /** The department's agent name (for the request to the chief of staff). */
  agent?: string;
  catalogId?: string;
  look: ResolvedLook | null;
  /** 32 of 32. */
  full: boolean;
}

export const roleKey = (orgId: string, roleId: string): string => `${orgId}|${roleId}`;

export function rolesOf(org: OrgData): RoleInfo[] {
  const roles = org.skills?.roles ?? [];
  return roles.map((r) => {
    const isCos = r.roleId === COS_ROLE;
    const dept = isCos ? undefined : org.chart?.departments.find((d) => d.id === r.roleId);
    return {
      orgId: org.id,
      roleId: r.roleId,
      name: isCos ? t('skills.role.cos') : dept?.displayName || r.displayName,
      isCos,
      agent: dept?.agent,
      catalogId: dept?.catalogRole || undefined,
      look: isCos ? (org.chart?.looks.cos.resolved ?? null) : (dept ? (own(org.chart?.looks.departments, dept.id)?.resolved ?? dept.look) : null),
      full: r.full,
    };
  });
}

// ---- Items --------------------------------------------------------------------------------------------------------

/** The folder name of a skill: the last part of its reference. */
export const folderOf = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1);

/** One role that has the skill: the role's reference and the copy folder it points to. */
export interface Connection {
  orgId: string;
  roleId: string;
  /** The reference in the role's list: `org/<copy>` or `plugin/<plugin>/<name>`. */
  ref: string;
  /** The org copy's folder name, null for a plugin skill assigned as it is. */
  copyName: string | null;
  fork?: ForkState;
  needsTools: string[];
}

export interface SkillItem {
  /** `<source id>|<folder>`. */
  key: string;
  source: SkillSource;
  skill: SkillView;
  folder: string;
  /** For a skill of an org (or its drafts): the copy record, when it came from elsewhere. */
  copy: OrgCopy | null;
  connections: Connection[];
  /** Org copies made from this skill (also copies kept as drafts, not assigned). */
  madeCopies: Array<{ orgId: string; copy: OrgCopy }>;
}

/** The group a source belongs to in the Source filter. */
export function sourceGroup(source: Pick<SkillSource, 'kind' | 'orgId'>): string {
  switch (source.kind) {
    case 'personal':
    case 'personal-pending':
    case 'computer':
    case 'system':
      return source.kind;
    case 'plugin':
      return 'plugins';
    default:
      return `org:${source.orgId ?? ''}`;
  }
}

/** A skill the user can connect: not a built-in skill and not a draft (a draft is added to its org first). */
export const isConnectable = (source: Pick<SkillSource, 'kind'>): boolean => source.kind !== 'system' && source.kind !== 'org-draft';

/** The reference the origin record of a copy made from this skill carries. */
function originRefOf(source: SkillSource, skill: SkillView, folder: string): string {
  return source.kind === 'org' ? `org/${source.orgId ?? ''}/${folder}` : skill.ref;
}

function connectionsOf(source: SkillSource, skill: SkillView, folder: string, orgs: readonly OrgData[]): { connections: Connection[]; madeCopies: SkillItem['madeCopies'] } {
  const connections: Connection[] = [];
  const madeCopies: SkillItem['madeCopies'] = [];
  if (source.kind === 'system' || source.kind === 'org-draft') return { connections, madeCopies };
  const origin = originRefOf(source, skill, folder);
  for (const org of orgs) {
    const info = org.skills;
    if (!info) continue;
    for (const c of info.copies) if (c.origin.ref === origin) madeCopies.push({ orgId: org.id, copy: c });
    for (const role of info.roles) {
      for (const a of role.skills) {
        const own_ = source.kind === 'org' && source.orgId === org.id && a.ref === `org/${folder}`;
        const plugin = source.kind === 'plugin' && a.ref === skill.ref;
        const fromHere = a.origin?.ref === origin;
        if (own_ || plugin || fromHere) connections.push({ orgId: org.id, roleId: role.roleId, ref: a.ref, copyName: a.kind === 'org' ? a.name : null, fork: a.fork, needsTools: a.needsTools });
      }
    }
  }
  return { connections, madeCopies };
}

/** Every skill of every loaded source as one list, each with the roles that have it. */
export function buildItems(sources: readonly SkillSource[], bySource: Readonly<Record<string, SourceSkills | undefined>>, orgs: readonly OrgData[]): SkillItem[] {
  const items: SkillItem[] = [];
  for (const source of sources) {
    const list = own(bySource, source.id);
    if (!list) continue;
    const orgInfo = source.orgId ? orgs.find((o) => o.id === source.orgId)?.skills ?? null : null;
    for (const skill of list.skills) {
      const folder = folderOf(skill.ref);
      const copy = orgInfo ? (orgInfo.copies.find((c) => c.name === folder && c.location === (source.kind === 'org' ? 'org' : 'draft')) ?? null) : null;
      const { connections, madeCopies } = connectionsOf(source, skill, folder, orgs);
      items.push({ key: `${source.id}|${folder}`, source, skill, folder, copy, connections, madeCopies });
    }
  }
  return items;
}

// ---- Check and fork markers ---------------------------------------------------------------------------------------

export type ChipTone = 'muted' | 'ok' | 'attention' | 'degraded' | 'error';
export type ChipIcon = 'user' | 'badge-check' | 'shield-alert' | 'hourglass' | 'shield-check' | 'shield-x';

export interface CheckChip {
  status: string;
  label: string;
  icon: ChipIcon;
  tone: ChipTone;
}

/** The check chip of a skill (spec 7.5); null when nothing is to be said (an org's own skill). */
export function checkChip(item: Pick<SkillItem, 'skill' | 'source'>): CheckChip | null {
  const c = item.skill.check;
  const date = (c.record?.date ?? '').slice(0, 10);
  switch (c.status) {
    case 'own':
      return { status: 'own', label: t('skills.chip.yours'), icon: 'user', tone: 'muted' };
    case 'not-needed':
      return item.source.kind === 'personal' || item.source.kind === 'personal-pending' || item.source.kind === 'computer' ? { status: 'own', label: t('skills.chip.yours'), icon: 'user', tone: 'muted' } : null;
    case 'trusted':
      if (item.source.kind === 'system') return { status: 'trusted', label: t('skills.chip.builtIn'), icon: 'badge-check', tone: 'muted' };
      return item.source.kind === 'org' || item.source.kind === 'org-draft' ? null : { status: 'trusted', label: t('skills.chip.provider'), icon: 'badge-check', tone: 'muted' };
    case 'needed':
      return { status: 'needed', label: t('skills.chip.needed'), icon: 'shield-alert', tone: 'attention' };
    case 'running':
      return { status: 'running', label: t('skills.chip.running'), icon: 'hourglass', tone: 'muted' };
    case 'passed':
      return { status: 'passed', label: t('skills.chip.passed', { date }), icon: 'shield-check', tone: 'ok' };
    case 'failed':
      return { status: 'failed', label: t('skills.chip.failed'), icon: 'shield-x', tone: 'error' };
    case 'allowed':
      return { status: 'allowed', label: t('skills.chip.allowed'), icon: 'shield-alert', tone: 'degraded' };
    case 'changed':
      return { status: 'changed', label: t('skills.chip.changed'), icon: 'shield-alert', tone: 'attention' };
  }
}

export type ForkMarkerKind = 'adapted' | 'originalChanged' | 'needsCheck' | 'pluginFiles';
export interface ForkMarker {
  kind: ForkMarkerKind;
  label: string;
}

/** The fork markers of an org copy, most urgent first: needs a check, plugin files, the original changed, adapted. */
export function forkMarkers(fork: ForkState | undefined | null): ForkMarker[] {
  if (!fork) return [];
  const out: ForkMarker[] = [];
  if (fork.needsCheck) out.push({ kind: 'needsCheck', label: t('skills.fork.needsCheck') });
  if (fork.needsPluginFiles) out.push({ kind: 'pluginFiles', label: t('skills.fork.pluginFiles') });
  if (fork.originalChanged) out.push({ kind: 'originalChanged', label: t('skills.fork.originalChanged') });
  if (fork.adapted) out.push({ kind: 'adapted', label: t('skills.fork.adapted') });
  return out;
}

/** "Same as the original", "Adapted" or "Has an older version", for a copy listed under its original. */
export function copyStateText(fork: ForkState | undefined | null): string {
  if (!fork) return t('skills.copyState.same');
  if (fork.originalChanged) return t('skills.copyState.older');
  if (fork.adapted) return t('skills.copyState.adapted');
  return t('skills.copyState.same');
}

/** The check blocks copying: the button reads "Check first". */
export const blocksConnect = (item: Pick<SkillItem, 'skill'>): boolean => item.skill.check.blocks;

/** Needs a check, the original changed, or a problem (the "Needs you" filter). */
export function needsYou(item: SkillItem): boolean {
  const st = item.skill.check.status;
  const fork = item.copy?.fork;
  return st === 'needed' || st === 'changed' || st === 'failed' || item.skill.problems.length > 0 || !!fork?.originalChanged || !!fork?.needsCheck;
}

/** Waits on the user for the sidebar dot: needs a check, waiting to be added to the account, or an org copy whose original changed. */
export function needsAttention(item: SkillItem): boolean {
  const st = item.skill.check.status;
  const fork = item.copy?.fork;
  return st === 'needed' || st === 'changed' || st === 'failed' || item.source.kind === 'personal-pending' || !!fork?.originalChanged || !!fork?.needsCheck;
}

export const attentionCount = (items: readonly SkillItem[]): number => items.filter(needsAttention).length;

// ---- Filters, search, sort ----------------------------------------------------------------------------------------

export type ConnectedFilter = 'any' | 'some' | 'none';
export type SortKey = 'name' | 'recent' | 'connected';

export interface SkillFilters {
  /** Source groups (`sourceGroup`); empty means all. */
  groups: string[];
  connected: ConnectedFilter;
  /** Org ids ticked under "Connected in". */
  orgs: string[];
  /** Role keys (`roleKey`) ticked under an org. */
  roles: string[];
  needsYou: boolean;
}

export const NO_FILTERS: SkillFilters = { groups: [], connected: 'any', orgs: [], roles: [], needsYou: false };

export const filtersSet = (f: SkillFilters): boolean => f.groups.length > 0 || f.connected !== 'any' || f.orgs.length > 0 || f.roles.length > 0 || f.needsYou;

/** Adds or removes `value` from a list (a new list). */
export const toggled = (list: readonly string[], value: string): string[] => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

/** Every word of the query must appear in the name, the description or the when-to-use text (lower case). */
export function matchesQuery(item: Pick<SkillItem, 'skill'>, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${item.skill.name} ${item.skill.description} ${item.skill.whenToUse ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Connected in some org or role: any ticked org or role holds a connection (a role ticked implies its org is not needed). */
function connectedInSelection(item: SkillItem, f: SkillFilters): boolean {
  if (f.orgs.length === 0 && f.roles.length === 0) return item.connections.length > 0;
  return item.connections.some((c) => f.orgs.includes(c.orgId) || f.roles.includes(roleKey(c.orgId, c.roleId)));
}

export function matchesFilters(item: SkillItem, f: SkillFilters, query: string): boolean {
  if (!matchesQuery(item, query)) return false;
  if (f.groups.length > 0 && !f.groups.includes(sourceGroup(item.source))) return false;
  if (f.connected === 'none' && item.connections.length > 0) return false;
  if (f.connected === 'none' && !isConnectable(item.source)) return false;
  if (f.connected === 'some' && !connectedInSelection(item, f)) return false;
  if (f.connected === 'any' && (f.orgs.length > 0 || f.roles.length > 0) && !connectedInSelection(item, f)) return false;
  if (f.needsYou && !needsYou(item)) return false;
  return true;
}

export function sortItems(items: readonly SkillItem[], sort: SortKey): SkillItem[] {
  const byName = (a: SkillItem, b: SkillItem): number => a.skill.name.localeCompare(b.skill.name) || a.source.id.localeCompare(b.source.id);
  const list = [...items];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'recent') {
    const time = (i: SkillItem): number => {
      const n = Date.parse(i.skill.updatedAt ?? '');
      return Number.isFinite(n) ? n : -Infinity;
    };
    return list.sort((a, b) => (time(b) === time(a) ? byName(a, b) : time(b) > time(a) ? 1 : -1));
  }
  return list.sort((a, b) => b.connections.length - a.connections.length || byName(a, b));
}

/** How many skills each source group holds (the numbers next to the Source checkboxes). */
export function groupCounts(items: readonly SkillItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) {
    const g = sourceGroup(i.source);
    out[g] = (out[g] ?? 0) + 1;
  }
  return out;
}

export const countLine = (n: number): string => tn('skills.count', n);

// ---- One row per skill --------------------------------------------------------------------------------------------

/** What a line under a row says, most urgent first. `draftDiffers` is only on a draft line. */
export type LineChip = 'problem' | 'needsCheck' | 'pluginFiles' | 'originalChanged' | 'adapted' | 'draftDiffers';

/**
 * One org under a row: its copy of the skill, its use of the original itself (`direct`: the org's own skill, or a plugin skill assigned
 * as it is), or a draft that differs from the skill in use there.
 */
export interface GroupLine {
  key: string;
  kind: 'direct' | 'copy' | 'draft';
  orgId: string;
  orgName: string;
  /** The copy or the draft; for `direct`, the original. */
  item: SkillItem;
  /** The roles of this org that use it (always empty for a draft). */
  connections: Connection[];
  /** At most two. */
  chips: LineChip[];
  /** Set for a copy made from another org's copy. */
  copiedFrom: { orgId: string; orgName: string } | null;
}

/**
 * The top of a row: a skill, or, for two or more copies of an original that is not here, the name they share. `confirmed` is false while
 * sources are still being read: the original may still arrive, so nothing is to be said about it.
 */
export type GroupHead = { kind: 'item'; item: SkillItem } | { kind: 'missing'; originRef: string; name: string; description: string; confirmed: boolean };

export interface SkillGroup {
  key: string;
  head: GroupHead;
  name: string;
  description: string;
  lines: GroupLine[];
  /** Roles drawn on the row itself: only for a lone copy whose original is not here. Everywhere else the roles are on the lines. */
  rowConnections: Connection[];
}

/** Every source has answered, with its skills or with an error. */
export function allSourcesAnswered(sources: readonly SkillSource[] | null, bySource: Readonly<Record<string, SourceSkills | undefined>>): boolean {
  return sources !== null && sources.every((s) => own(bySource, s.id) !== undefined);
}

const MAX_LINE_CHIPS = 2;

function copyChips(item: SkillItem): LineChip[] {
  const fork = item.copy?.fork;
  const chips: LineChip[] = [];
  if (item.skill.problems.length > 0) chips.push('problem');
  if (fork?.needsCheck) chips.push('needsCheck');
  if (fork?.needsPluginFiles) chips.push('pluginFiles');
  if (fork?.originalChanged) chips.push('originalChanged');
  if (fork?.adapted) chips.push('adapted');
  return chips.slice(0, MAX_LINE_CHIPS);
}

const itemRef = (i: SkillItem): string => originRefOf(i.source, i.skill, i.folder);

/** The skill a copy record's reference names. Installed sources win over a skill waiting to be added, and that over a draft. */
function itemsByRef(items: readonly SkillItem[]): Map<string, SkillItem> {
  const out = new Map<string, SkillItem>();
  const add = (ref: string | undefined, item: SkillItem): void => {
    if (ref && !out.has(ref)) out.set(ref, item);
  };
  for (const i of items) if (i.source.kind !== 'personal-pending' && i.source.kind !== 'org-draft') add(itemRef(i), i);
  for (const i of items) {
    if (i.source.kind !== 'personal-pending') continue;
    add(i.skill.ref, i);
    add(i.skill.importRef, i);
  }
  for (const i of items) if (i.source.kind === 'org-draft') add(`org/${i.source.orgId ?? ''}/${i.folder}`, i);
  return out;
}

type Origin = { original: SkillItem } | { missing: string; loop: boolean };

/** Follows a copy to the first original. Copies that name each other have none: they share the smallest reference of the loop. */
function firstOriginal(copy: SkillItem, byRef: ReadonlyMap<string, SkillItem>): Origin {
  const chain = [copy];
  let at = copy;
  for (;;) {
    const ref = at.copy?.origin.ref;
    if (!ref) return { original: at };
    const next = byRef.get(ref);
    if (!next) return { missing: ref, loop: false };
    const seen = chain.indexOf(next);
    if (seen >= 0) return { missing: chain.slice(seen).map(itemRef).sort()[0], loop: true };
    chain.push(next);
    at = next;
  }
}

/**
 * The items as one group per skill. A copy belongs to the original its record names, never to a skill that only has the same name.
 * A draft of a skill in use in the same org is left out when its content is the same, and is a line of that group when it is not.
 * `settled` is `allSourcesAnswered`.
 */
export function groupSkills(items: readonly SkillItem[], orgs: readonly OrgData[], settled: boolean): SkillGroup[] {
  const byRef = itemsByRef(items);
  const orgName = (orgId: string): string => orgs.find((o) => o.id === orgId)?.name ?? orgId;
  const liveKey = (i: SkillItem): string => `${i.source.orgId ?? ''}|${i.folder}`;
  const live = new Map(items.filter((i) => i.source.kind === 'org').map((i) => [liveKey(i), i]));

  const originals: SkillItem[] = [];
  const drafts: SkillItem[] = [];
  const copies = new Map<string, { origin: Origin; members: SkillItem[] }>();
  for (const item of items) {
    if (item.source.kind === 'org-draft' && live.has(liveKey(item))) drafts.push(item);
    else if (item.source.kind === 'org' && item.copy) {
      const origin = firstOriginal(item, byRef);
      const key = 'original' in origin ? origin.original.key : `missing|${origin.missing}`;
      const at = copies.get(key);
      if (at) at.members.push(item);
      else copies.set(key, { origin, members: [item] });
    } else originals.push(item);
  }

  const copyLine = (item: SkillItem, origin: Origin): GroupLine => {
    const orgId = item.source.orgId ?? '';
    const from = 'missing' in origin && origin.loop ? undefined : byRef.get(item.copy?.origin.ref ?? '');
    const fromOrg = from?.copy ? (from.source.orgId ?? '') : null;
    return {
      key: item.key,
      kind: 'copy',
      orgId,
      orgName: orgName(orgId),
      item,
      connections: item.connections.filter((c) => c.orgId === orgId && c.ref === `org/${item.folder}`),
      chips: copyChips(item),
      copiedFrom: fromOrg === null ? null : { orgId: fromOrg, orgName: orgName(fromOrg) },
    };
  };

  const directLines = (item: SkillItem): GroupLine[] => {
    const ownRef = item.source.kind === 'org' ? `org/${item.folder}` : item.source.kind === 'plugin' ? item.skill.ref : null;
    if (ownRef === null) return [];
    const used = item.connections.filter((c) => c.ref === ownRef && (item.source.kind !== 'org' || c.orgId === item.source.orgId));
    return [...new Set(used.map((c) => c.orgId))].map((orgId) => ({
      key: `direct|${orgId}|${item.key}`,
      kind: 'direct',
      orgId,
      orgName: orgName(orgId),
      item,
      connections: used.filter((c) => c.orgId === orgId),
      chips: [],
      copiedFrom: null,
    }));
  };

  const itemGroup = (item: SkillItem, lines: GroupLine[], rowConnections: Connection[] = []): SkillGroup => ({
    key: item.key,
    head: { kind: 'item', item },
    name: item.skill.name,
    description: item.skill.description,
    lines,
    rowConnections,
  });

  const groups = originals.map((item) => {
    const made = copies.get(item.key);
    return itemGroup(item, [...directLines(item), ...(made ? made.members.map((m) => copyLine(m, made.origin)) : [])]);
  });
  for (const [key, { origin, members }] of copies) {
    if (!('missing' in origin)) continue;
    if (members.length === 1) {
      groups.push(itemGroup(members[0], [], copyLine(members[0], origin).connections));
      continue;
    }
    const lines = members.map((m) => copyLine(m, origin));
    // Named after the skill: a copy that kept the original's name, else the shortest of the names.
    const folder = folderOf(origin.missing);
    const named = members.find((m) => m.folder === folder) ?? [...members].sort((a, b) => a.folder.length - b.folder.length || a.folder.localeCompare(b.folder))[0];
    const { name, description } = named.skill;
    groups.push({ key, head: { kind: 'missing', originRef: origin.missing, name, description, confirmed: settled }, name, description, lines, rowConnections: [] });
  }

  for (const draft of drafts) {
    const inUse = live.get(liveKey(draft));
    // An unreadable folder has no fingerprint: it is never taken as equal.
    if (!inUse || (draft.skill.hash !== '' && draft.skill.hash === inUse.skill.hash)) continue;
    const group = groups.find((g) => (g.head.kind === 'item' && g.head.item === inUse) || g.lines.some((l) => l.item === inUse));
    const orgId = draft.source.orgId ?? '';
    const chips: LineChip[] = draft.skill.problems.length > 0 ? ['problem', 'draftDiffers'] : ['draftDiffers'];
    group?.lines.push({ key: draft.key, kind: 'draft', orgId, orgName: orgName(orgId), item: draft, connections: [], chips, copiedFrom: null });
  }

  const order: Record<GroupLine['kind'], number> = { direct: 0, copy: 1, draft: 2 };
  for (const g of groups) g.lines.sort((a, b) => a.orgName.localeCompare(b.orgName) || a.orgId.localeCompare(b.orgId) || order[a.kind] - order[b.kind] || a.item.folder.localeCompare(b.item.folder));
  return groups;
}

/** The original (when there is one) and the skills of the lines. */
const groupMembers = (g: SkillGroup): SkillItem[] => [...(g.head.kind === 'item' ? [g.head.item] : []), ...g.lines.map((l) => l.item)];

/** The roles that use the skill in any org. */
export const groupConnections = (g: SkillGroup): Connection[] => [...g.rowConnections, ...g.lines.flatMap((l) => l.connections)];

export const groupNeedsYou = (g: SkillGroup): boolean => groupMembers(g).some(needsYou);

/** `matchesFilters` for a group: each choice is met by the original or by any copy, and the group then shows whole. */
export function groupMatchesFilters(g: SkillGroup, f: SkillFilters, query: string): boolean {
  const members = groupMembers(g);
  if (!members.some((m) => matchesQuery(m, query))) return false;
  if (f.groups.length > 0 && !members.some((m) => f.groups.includes(sourceGroup(m.source)))) return false;
  const used = groupConnections(g);
  if (f.connected === 'none') {
    if (used.length > 0 || !members.some((m) => isConnectable(m.source))) return false;
  } else {
    const picked = f.orgs.length > 0 || f.roles.length > 0;
    if (picked && !used.some((c) => f.orgs.includes(c.orgId) || f.roles.includes(roleKey(c.orgId, c.roleId)))) return false;
    if (!picked && f.connected === 'some' && used.length === 0) return false;
  }
  return !f.needsYou || groupNeedsYou(g);
}

export function sortGroups(groups: readonly SkillGroup[], sort: SortKey): SkillGroup[] {
  const byName = (a: SkillGroup, b: SkillGroup): number => a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  const list = [...groups];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'recent') {
    const newest = (g: SkillGroup): number => Math.max(...groupMembers(g).map((m) => Date.parse(m.skill.updatedAt ?? '') || -Number.MAX_VALUE));
    return list.sort((a, b) => newest(b) - newest(a) || byName(a, b));
  }
  return list.sort((a, b) => groupConnections(b).length - groupConnections(a).length || byName(a, b));
}

/** The numbers next to the filters, in groups: per source group (a group counts once in each it has a skill in) and "Needs you". */
export function groupFilterCounts(groups: readonly SkillGroup[]): { sources: Record<string, number>; needsYou: number } {
  const sources: Record<string, number> = {};
  for (const g of groups) {
    for (const s of new Set(groupMembers(g).map((m) => sourceGroup(m.source)))) sources[s] = (sources[s] ?? 0) + 1;
  }
  return { sources, needsYou: groups.filter(groupNeedsYou).length };
}

// ---- Text builders ------------------------------------------------------------------------------------------------

/** "Used automatically when a request matches: ..." and the other forms of "When it is used". */
export function whenText(skill: Pick<SkillView, 'invocation' | 'description' | 'whenToUse' | 'paths'>): string {
  const base =
    skill.invocation === 'named-only'
      ? t('skills.when.named')
      : skill.invocation === 'auto-only'
        ? t('skills.when.auto')
        : t('skills.when.default', { text: (skill.whenToUse || skill.description).replace(/[.\s]+$/, '') });
  return skill.paths && skill.paths.length > 0 ? `${base} ${t('skills.when.paths', { paths: skill.paths.join(', ') })}` : base;
}

/** The origin of an org copy as a plain label. */
export function originLabel(ref: string): string {
  const p = parseRef(ref);
  if (!p) return ref;
  switch (p.kind) {
    case 'personal':
      return t('skills.filter.src.personal');
    case 'computer':
      return t('skills.filter.src.computer');
    case 'plugin':
      return t('skills.source.plugin', { name: p.plugin });
    case 'link':
      return p.url;
    case 'folder':
      return t('skills.origin.folder', { name: p.folder });
    case 'org':
      return t('skills.origin.org', { name: p.orgId ?? '' });
  }
}

/** The account line: the email, and the organisation name when there is one. Hidden (null) for anything but a claude.ai sign-in. */
export function accountLine(a: { ok: boolean; email?: string; orgName?: string } | null): string | null {
  if (!a || !a.ok || !a.email) return null;
  return a.orgName ? t('skills.account.lineOrg', { email: a.email, orgName: a.orgName }) : t('skills.account.line', { email: a.email });
}

const STAMP = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})\S*)?$/;

/**
 * A stamp of a skill (a copy date, an account `updatedAt`) as a date in the app language ("1 December 2026"); with `withTime` and a time in the
 * stamp, "30 November 2026, 10:12". A stamp with a zone is shown in the machine's zone; a bare date stays the day it names. Anything that is not
 * a date (a plugin version, a commit) stays as it is.
 */
export function stampText(raw: string, withTime = false): string {
  const m = STAMP.exec(raw.trim());
  if (!m) return raw;
  const [, y, mo, d, hh] = m;
  if (hh === undefined || !withTime) return formatDateLong(new Date(Number(y), Number(mo) - 1, Number(d)));
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(raw.trim());
  const at = zoned ? new Date(raw.trim()) : new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(m[5]));
  return Number.isNaN(at.getTime()) ? raw : formatDateLongTime(at);
}

export function tokensText(n: number): string {
  return t('skills.about.tokens', { count: formatNumber(n) });
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return t('skills.size.bytes', { count: bytes });
  if (bytes < 1024 * 1024) return t('skills.size.kb', { count: (bytes / 1024).toFixed(1) });
  return t('skills.size.mb', { count: (bytes / 1024 / 1024).toFixed(1) });
}

export const reasonText = (reason: string): string => t(`skills.err.${reason}`);

/** Why a source could not be read, in plain words. */
export function sourceErrorText(code: string): string {
  return t(['unreadable', 'unknownSource', 'commandFailed'].includes(code) ? `skills.srcErr.${code}` : 'skills.srcErr.unreadable');
}

// ---- Suggestions --------------------------------------------------------------------------------------------------

export interface RoleSuggestion extends Suggestion {
  orgId: string;
  reason: string;
}

/** At most 3 suggestions for a skill across the orgs, best first; roles that already have it are left out. Never pre-ticked, never acted on. */
export function suggestionsFor(item: Pick<SkillItem, 'skill' | 'connections'>, orgs: readonly OrgData[]): RoleSuggestion[] {
  const out: RoleSuggestion[] = [];
  for (const org of orgs) {
    if (org.skills?.closed) continue;
    const roles = rolesOf(org).filter((r) => !item.connections.some((c) => c.orgId === org.id && c.roleId === r.roleId));
    const input: SuggestRole[] = roles.map((r) => ({ roleId: r.roleId, displayName: r.isCos ? undefined : r.name, personaName: r.agent, catalogId: r.catalogId }));
    for (const s of suggestRoles({ name: item.skill.name, description: item.skill.description, whenToUse: item.skill.whenToUse }, input)) {
      out.push({ ...s, orgId: org.id, reason: t('skills.suggest.reason', { words: s.matched.slice(0, 3).join(', ') }) });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.orgId.localeCompare(b.orgId) || a.roleId.localeCompare(b.roleId)).slice(0, 3);
}

// ---- Tools a skill needs ------------------------------------------------------------------------------------------

export interface ToolNeed {
  orgId: string;
  roleId: string;
  tools: string[];
}

/** The connected roles that lack tools the skill names (a warning, never a block). */
export function toolNeeds(item: Pick<SkillItem, 'connections'>): ToolNeed[] {
  return item.connections.filter((c) => c.needsTools.length > 0).map((c) => ({ orgId: c.orgId, roleId: c.roleId, tools: c.needsTools }));
}

// ---- The connect dialog's tree ------------------------------------------------------------------------------------

export type RoleNote = 'connected' | 'full' | 'closed' | 'needsTools' | 'needsPluginFiles';

export interface TreeRole {
  key: string;
  role: RoleInfo;
  /** Connected when the dialog opened. */
  initial: boolean;
  /** Cannot be ticked: the org is closed, or the role is full and not connected yet. Never both the tick and the reason are hidden: the reason is text. */
  disabled: 'closed' | 'full' | null;
  suggestion: string | null;
  needsTools: string[];
  needsPluginFiles: boolean;
}

export interface TreeOrg {
  org: OrgData;
  closed: boolean;
  /** An org copy of this skill exists there. */
  copy: 'own' | 'adapted' | null;
  /** An org skill connected to another org is copied into it. */
  copiesIntoIt: boolean;
  roles: TreeRole[];
  /** Expanded at the start. */
  expanded: boolean;
}

export const EXPAND_ALL_UP_TO = 5;

export function buildTree(item: SkillItem, orgs: readonly OrgData[]): TreeOrg[] {
  const suggestions = suggestionsFor(item, orgs);
  const many = orgs.length > EXPAND_ALL_UP_TO;
  return orgs.map((org) => {
    const closed = org.skills?.closed === true;
    const roles = rolesOf(org).map((role): TreeRole => {
      const conn = item.connections.find((c) => c.orgId === org.id && c.roleId === role.roleId);
      const sug = suggestions.find((s) => s.orgId === org.id && s.roleId === role.roleId);
      return {
        key: roleKey(org.id, role.roleId),
        role,
        initial: !!conn,
        disabled: closed ? 'closed' : role.full && !conn ? 'full' : null,
        suggestion: sug?.reason ?? null,
        needsTools: conn?.needsTools ?? [],
        needsPluginFiles: !!conn?.fork?.needsPluginFiles,
      };
    });
    const made = item.madeCopies.find((c) => c.orgId === org.id)?.copy;
    const copy = made ? (made.fork?.adapted ? 'adapted' : 'own') : null;
    const sourceOrg = item.source.kind === 'org' ? item.source.orgId : undefined;
    return {
      org,
      closed,
      copy,
      copiesIntoIt: !!sourceOrg && sourceOrg !== org.id && !made,
      roles,
      expanded: !many || roles.some((r) => r.initial || r.suggestion),
    };
  });
}

/** The keys ticked when the dialog opens: the current connections. Suggestions are never in it. */
export const initialChecked = (tree: readonly TreeOrg[]): Set<string> => new Set(tree.flatMap((o) => o.roles.filter((r) => r.initial).map((r) => r.key)));

export type OrgCheck = boolean | 'mixed';

/** An org row: ticked when every role that can be ticked is, mixed when only some are, empty when none is. */
export function orgCheckState(org: TreeOrg, checked: ReadonlySet<string>): OrgCheck {
  if (!org.roles.some((r) => checked.has(r.key))) return false;
  return org.roles.filter((r) => !r.disabled).every((r) => checked.has(r.key)) ? true : 'mixed';
}

/** A click on an org row: not all ticked (empty or mixed) ticks every role that can be ticked; all ticked clears the roles that can be changed. */
export function toggleOrg(org: TreeOrg, checked: ReadonlySet<string>): Set<string> {
  const next = new Set(checked);
  const free = org.roles.filter((r) => !r.disabled);
  const allOn = free.length > 0 && free.every((r) => next.has(r.key));
  for (const r of free) {
    if (allOn) next.delete(r.key);
    else next.add(r.key);
  }
  return next;
}

export function toggleRole(role: TreeRole, checked: ReadonlySet<string>): Set<string> {
  if (role.disabled) return new Set(checked);
  const next = new Set(checked);
  if (next.has(role.key)) next.delete(role.key);
  else next.add(role.key);
  return next;
}

export interface TreeChange {
  connect: TreeRole[];
  disconnect: TreeRole[];
}

/** What Apply would do against `baseline` (the connections as last saved). */
export function treeChanges(tree: readonly TreeOrg[], checked: ReadonlySet<string>, baseline: ReadonlySet<string>): TreeChange {
  const roles = tree.flatMap((o) => o.roles);
  return { connect: roles.filter((r) => checked.has(r.key) && !baseline.has(r.key)), disconnect: roles.filter((r) => !checked.has(r.key) && baseline.has(r.key)) };
}

export function changeSummary(c: TreeChange): string {
  const a = c.connect.length;
  const d = c.disconnect.length;
  if (a > 0 && d > 0) return t('skills.connect.sum.both', { connect: a, disconnect: d });
  if (a > 0) return t('skills.connect.sum.connect', { count: a });
  if (d > 0) return t('skills.connect.sum.disconnect', { count: d });
  return t('skills.connect.sum.none');
}

/** One plan per org that has a change, disconnects first (the backend runs them before the connects). */
export function buildPlan(item: SkillItem, tree: readonly TreeOrg[], checked: ReadonlySet<string>, baseline: ReadonlySet<string>, only?: string): ConnectionPlan[] {
  const out: ConnectionPlan[] = [];
  for (const o of tree) {
    if (only && o.org.id !== only) continue;
    const ch = treeChanges([o], checked, baseline);
    if (ch.connect.length === 0 && ch.disconnect.length === 0) continue;
    out.push({
      orgId: o.org.id,
      disconnect: ch.disconnect.map((r) => ({ roleId: r.role.roleId, ref: item.connections.find((c) => c.orgId === o.org.id && c.roleId === r.role.roleId)?.ref ?? '' })).filter((x) => x.ref !== ''),
      connect: ch.connect.map((r) => ({ roleId: r.role.roleId, sourceId: item.source.id, name: item.folder })),
    });
  }
  return out;
}

/** The roles a skill is connected to, for the row's avatar stack: up to 4 shown, then "+N". */
export function avatarStack<T>(list: readonly T[], max = 4): { shown: T[]; more: number } {
  return { shown: list.slice(0, max), more: Math.max(0, list.length - max) };
}

/** The role's skill list is full (32). */
export const roleIsFull = (n: number): boolean => n >= MAX_SKILLS_PER_ROLE;

/** The role entry of a connection (for texts such as "Design and brand in ACME"). */
export function roleName(orgs: readonly OrgData[], orgId: string, roleId: string): { org: string; role: string } {
  const org = orgs.find((o) => o.id === orgId);
  const role = org ? rolesOf(org).find((r) => r.roleId === roleId) : undefined;
  return { org: org?.name ?? orgId, role: role?.name ?? roleId };
}

/** An assigned skill's reference to the source id it can be reconnected from (for Undo): an org copy from its org, a plugin skill from the plugin source. */
export function reconnectSource(orgId: string, a: Pick<AssignedSkill, 'ref' | 'kind'>, items: readonly SkillItem[]): { sourceId: string; name: string } | null {
  if (a.kind === 'org' || a.ref.startsWith('org/')) return { sourceId: `org:${orgId}`, name: folderOf(a.ref) };
  const hit = items.find((i) => i.source.kind === 'plugin' && i.skill.ref === a.ref);
  return hit ? { sourceId: hit.source.id, name: hit.folder } : null;
}

// ---- Files tree ---------------------------------------------------------------------------------------------------

export interface FileNode {
  name: string;
  /** Relative POSIX path; for a folder, the path of the folder. */
  path: string;
  dir: boolean;
  file?: SkillFile;
  children: FileNode[];
}

/** The skill's files as a folder tree: folders first, then files, each by name. */
export function fileTree(files: readonly SkillFile[]): FileNode[] {
  const root: FileNode = { name: '', path: '', dir: true, children: [] };
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let at = root;
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join('/');
      const last = i === parts.length - 1;
      let next = at.children.find((c) => c.name === name && c.dir === !last);
      if (!next) {
        next = { name, path, dir: !last, children: [], ...(last ? { file: f } : {}) };
        at.children.push(next);
      }
      at = next;
    });
  }
  const order = (nodes: FileNode[]): FileNode[] => {
    nodes.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    for (const n of nodes) order(n.children);
    return nodes;
  };
  return order(root.children);
}

/** A callback to show a toast; with `undo` it carries an Undo button that stays 8 seconds. */
export type Notify = (text: string, undo?: { label: string; run(): void }) => void;

/** The fingerprint as the About block shows it: the first 8 hex characters. */
export const shortFingerprint = (hash: string): string => hash.replace(/^sha256:/, '').slice(0, 8);

/** The plain sentences for why a check is needed. */
export function checkReasonTexts(reasons: readonly CheckReason[]): string[] {
  return reasons.map((r) => {
    if (r.rule === 'R1') return t('skills.check.r1', { files: r.files.slice(0, 5).join(', ') });
    if (r.rule === 'R2') return t('skills.check.r2', { tools: r.tools.join(', ') });
    return t(`skills.check.r3.${r.why}`);
  });
}

// ---- Checks, imports and Discover ----------------------------------------------------------------------------------

/** Where a check can be run from the detail: a skill that needs one and is not already in an org. */
export function canRunCheck(item: Pick<SkillItem, 'skill' | 'source'>): boolean {
  return ['personal', 'personal-pending', 'computer', 'plugin'].includes(item.source.kind) && item.skill.check.reasons.length > 0 && item.skill.problems.length === 0;
}

export const checkErrorText = (reason: string): string => t(`skills.checkErr.${reason}`);

/** Why a download, an unpacking or a folder import was refused, in plain words. */
export const importReasonText = (reason: string): string => t(`skills.dl.${reason}`);

const ACCOUNT_ORDER: AccountProblem[] = ['name', 'description', 'keys'];
/** The account rules a skill breaks, as one line (empty for none). */
export function accountProblemsText(list: readonly AccountProblem[]): string {
  return ACCOUNT_ORDER.filter((p) => list.includes(p)).map((p) => t(`skills.account.problem.${p}`)).join('; ');
}

/** A skill of a checklist can be ticked when it has no problems and no skill of that name is already waiting. */
export const candidateSelectable = (c: Pick<ImportCandidate, 'problems' | 'exists'>): boolean => c.problems.length === 0 && !c.exists;

/** What the checklist starts with: every skill that can be added, ticked. */
export const initialPick = (cs: readonly ImportCandidate[]): Set<string> => new Set(cs.filter(candidateSelectable).map((c) => c.id));

export function skippedText(skipped: ReadonlyArray<{ name: string; reason: SkipReason }>): string {
  return skipped.map((s) => t(`skills.skip.${s.reason}`, { name: s.name })).join(', ');
}

export const addedLine = (added: readonly AddedSkill[]): string => (added.length === 0 ? t('skills.import.done.none') : tn('skills.import.done', added.length));

/** A directory that could not be reached, as the plate's reason. */
export function discoverReason(error: NonNullable<DirectoryState['error']>): string {
  const known = ['network', 'timeout', 'notFound', 'badStatus', 'tooLarge', 'badFile', 'commandFailed', 'redirect'];
  return t(known.includes(error.code) ? `skills.discover.reason.${error.code}` : 'skills.discover.reason.unknown', { status: error.status ?? '' });
}

export const DISCOVER_SHOWN = 50;

/** The results the tab draws: filtered locally by the query, the first `limit`, and how many there were. */
export function discoverView(results: readonly DiscoverResult[], query: string, limit = DISCOVER_SHOWN): { shown: DiscoverResult[]; total: number } {
  const all = filterDiscover(results, query);
  return { shown: all.slice(0, limit), total: all.length };
}

/** The count line of the Discover tab. */
export function discoverCountLine(total: number, shown: number, query: string): string {
  const base = query.trim() ? tn('skills.discover.found', total) : tn('skills.discover.available', total);
  return !query.trim() || shown >= total ? base : `${base}. ${t('skills.discover.showing', { shown })}`;
}

/** The check chip text of a result: the provider's own marketplace or "Needs a check". */
export const discoverCheckLabel = (r: Pick<DiscoverResult, 'check'>): string => t(r.check === 'provider' ? 'skills.chip.provider' : 'skills.chip.needed');

