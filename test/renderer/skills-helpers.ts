// Fixtures for the Skills view tests: generic ids and ACME only.
import type { SkillSource } from '../../src/shared/skills';
import type { CheckStatusResult } from '../../src/shared/skills';
import type { OrgCopy, OrgSkills, RoleSkills, SkillView, SourceSkills } from '../../src/shared/skills-api';
import { defaultLooksState } from '../../src/main/hq/looks';
import type { OrgChart } from '../../src/shared/types';
import { CUSTOM_DEFAULT, resolveLook } from '../../src/shared/looks';
import { buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';

export const noCheck: CheckStatusResult = { status: 'not-needed', reasons: [], blocks: false, record: null };
export const needsCheck: CheckStatusResult = { status: 'needed', reasons: [{ rule: 'R1', files: ['scripts/run.sh'] }], blocks: true, record: null };

export const source = (id: string, kind: SkillSource['kind'], label: string, patch: Partial<SkillSource> = {}): SkillSource => ({
  id, provider: 'claude', kind, label, root: kind === 'personal' ? null : `/tmp/${id}`, readOnly: false, canToggle: false, ...patch,
});

export const SOURCES: SkillSource[] = [
  source('personal', 'personal', 'Personal area (your account)'),
  source('personal-pending', 'personal-pending', 'Waiting to be added to your account'),
  source('computer', 'computer', 'This computer'),
  source('plugin:tools', 'plugin', 'Plugin: tools', { pluginId: 'tools' }),
  source('org:ACME', 'org', 'Org: ACME', { orgId: 'ACME' }),
  source('org-draft:ACME', 'org-draft', 'Draft in ACME', { orgId: 'ACME' }),
  source('org:BOLT', 'org', 'Org: BOLT', { orgId: 'BOLT' }),
];

export const view = (sourceId: string, folder: string, patch: Partial<SkillView> = {}): SkillView => ({
  ref: sourceId.startsWith('org') ? `org/${folder}` : sourceId === 'computer' ? `computer/${folder}` : sourceId.startsWith('plugin') ? `plugin/tools/${folder}` : `personal/${folder}`,
  sourceId, name: folder, description: `The ${folder} skill`, invocation: 'auto-and-named', allowedTools: [], hasScripts: false, hash: `sha256:${'ab'.repeat(32)}`,
  sizeBytes: 2048, tokenEstimate: 300, problems: [], files: [{ path: 'SKILL.md', size: 900, isScript: false, binary: false }], check: noCheck, ...patch,
});

export const roleSkills = (roleId: string, displayName: string, skills: RoleSkills['skills'] = [], patch: Partial<RoleSkills> = {}): RoleSkills => ({
  roleId, displayName, mode: 'assigned-plus-on-demand', effectiveMode: 'assigned-plus-on-demand', toolsLackSkill: false, modeSwitch: roleId === 'cos' ? 'cos-fixed' : 'yes',
  hasAgentFile: roleId !== 'cos', full: false, skills, tokenEstimate: 0, drift: [], ...patch,
});

export const orgSkills = (orgId: string, patch: Partial<OrgSkills> = {}): OrgSkills => ({
  orgId, closed: false, fileExists: true, fileProblem: null, problems: [], roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena')], drafts: [], copies: [], unassigned: [], off: [], ...patch,
});

export const fork = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };

export const copyOf = (name: string, ref: string, patch: Partial<OrgCopy> = {}): OrgCopy => ({
  name, location: 'org', origin: { kind: 'personal', provider: 'claude', ref, fingerprint: `sha256:${'0'.repeat(64)}` }, copied: '2026-12-01', fork, ...patch,
});

export const chartFor = (): OrgChart => {
  const depts = [
    { id: 'engineering', agent: 'max', displayName: 'Max' },
    { id: 'design-brand', agent: 'lena', displayName: 'Lena' },
  ].map((d) => ({ ...d, catalogRole: d.id, model: 'opus', agentFile: { found: true, name: d.agent, model: 'opus' }, agentPath: `.claude/agents/${d.agent}.md`, workers: [], look: resolveLook({ subject: 'department', name: d.displayName, entry: null, roleDefault: CUSTOM_DEFAULT, picture: null }) }));
  return {
    ceo: { roleId: 'ceo', displayName: '' }, cos: { displayName: 'Ada', model: 'opus' }, departments: depts,
    looks: defaultLooksState({ ceoName: 'You', cosName: 'Ada', departments: depts.map((d) => ({ id: d.id, name: d.displayName, catalogRole: d.catalogRole })) }),
    workers: { rule: null, types: [] }, tiers: [], problems: [], error: null, staleError: null, readAt: null,
  };
};

export const orgData = (id: string, name: string, skills: OrgSkills | null, patch: Partial<OrgData> = {}): OrgData => ({ id, name, iconStamp: null, available: true, skills, chart: chartFor(), ...patch });

export const bySource = (...lists: Array<[string, SkillView[]]>): Record<string, SourceSkills> => Object.fromEntries(lists.map(([id, skills]) => [id, { sourceId: id, skills }]));

export const itemsOf = (lists: Array<[string, SkillView[]]>, orgs: OrgData[], sources: SkillSource[] = SOURCES) => buildItems(sources, bySource(...lists), orgs);
