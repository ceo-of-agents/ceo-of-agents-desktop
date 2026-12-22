import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  allSourcesAnswered,
  groupConnections,
  groupFilterCounts,
  groupMatchesFilters,
  groupSkills,
  sortGroups,
  type OrgData,
  type SkillFilters,
  type SkillGroup,
} from '../../src/renderer/skills/skills-logic';
import type { AssignedSkill, OrgCopy, SkillView } from '../../src/shared/skills-api';
import { SOURCES, bySource, copyOf, fork, itemsOf, noCheck, orgData, orgSkills, roleSkills, source, view } from './skills-helpers';

type Lists = Array<[string, SkillView[]]>;

const uses = (folder: string, origin?: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => ({
  ref: `org/${folder}`, name: folder, kind: 'org', description: '', missing: false, tokenEstimate: 1, needsTools: [], problems: [],
  ...(origin ? { origin: { kind: 'personal', provider: 'claude', ref: origin, fingerprint: `sha256:${'0'.repeat(64)}` }, fork } : {}),
  ...patch,
});
const pluginUse = (name: string): AssignedSkill => ({ ref: `plugin/tools/${name}`, name, kind: 'plugin', description: '', missing: false, tokenEstimate: 1, needsTools: [], problems: [] });

/** An org with its copy records and, per role, what the role uses. */
const org = (id: string, name: string, copies: OrgCopy[] = [], used: Record<string, AssignedSkill[]> = {}): OrgData =>
  orgData(id, name, orgSkills(id, { copies, roles: ['cos', 'engineering', 'design-brand'].map((r) => roleSkills(r, r, used[r] ?? [])) }));

const ORGS_SOURCES = [...SOURCES, source('org-draft:BOLT', 'org-draft', 'Draft in BOLT', { orgId: 'BOLT' })];

const group = (lists: Lists, orgs: OrgData[], settled = true): SkillGroup[] => groupSkills(itemsOf(lists, orgs, ORGS_SOURCES), orgs, settled);
const named = (groups: SkillGroup[], name: string): SkillGroup => {
  const hit = groups.filter((g) => g.name === name);
  expect(hit).toHaveLength(1);
  return hit[0];
};
const lines = (g: SkillGroup): string[] => g.lines.map((l) => `${l.kind}:${l.orgId}`);
const roles = (g: SkillGroup): string[][] => g.lines.map((l) => l.connections.map((c) => c.roleId));
const filtered = (groups: SkillGroup[], patch: Partial<SkillFilters>, query = ''): string[] =>
  groups.filter((g) => groupMatchesFilters(g, { ...NO_FILTERS, ...patch }, query)).map((g) => g.name).sort();

describe('one row per skill', () => {
  it('a plugin skill copied into one org is one row with one line, and the roles are on the line only', () => {
    const groups = group(
      [['plugin:tools', [view('plugin:tools', 'report')]], ['org:ACME', [view('org:ACME', 'report')]]],
      [org('ACME', 'Acme', [copyOf('report', 'plugin/tools/report')], { engineering: [uses('report', 'plugin/tools/report')] })],
    );
    expect(groups).toHaveLength(1);
    const g = named(groups, 'report');
    expect(g.head.kind === 'item' && g.head.item.source.id).toBe('plugin:tools');
    expect(lines(g)).toEqual(['copy:ACME']);
    expect(roles(g)).toEqual([['engineering']]);
    expect(g.rowConnections).toEqual([]);
  });

  it('a plugin skill assigned as it is, and an org skill used in its own org, have a line for that org', () => {
    const acme = org('ACME', 'Acme', [], { engineering: [pluginUse('intake')], cos: [uses('house-rules')] });
    const groups = group([['plugin:tools', [view('plugin:tools', 'intake')]], ['org:ACME', [view('org:ACME', 'house-rules')]]], [acme]);
    expect(lines(named(groups, 'intake'))).toEqual(['direct:ACME']);
    expect(roles(named(groups, 'intake'))).toEqual([['engineering']]);
    expect(lines(named(groups, 'house-rules'))).toEqual(['direct:ACME']);
    expect(named(groups, 'house-rules').rowConnections).toEqual([]);
  });

  it('a skill nobody uses is a row with no lines', () => {
    const g = named(group([['personal', [view('personal', 'notes')]]], [org('ACME', 'Acme')]), 'notes');
    expect(g.lines).toEqual([]);
    expect(groupConnections(g)).toEqual([]);
  });

  it('a copy follows the origin its record names, not the name, and unrelated skills of one name stay apart', () => {
    const groups = group(
      [['personal', [view('personal', 'review')]], ['computer', [view('computer', 'review')]], ['org:ACME', [view('org:ACME', 'review')]], ['org:BOLT', [view('org:BOLT', 'review')]]],
      [org('ACME', 'Acme', [copyOf('review', 'computer/review')]), org('BOLT', 'Bolt')],
    );
    expect(groups.map((g) => [g.key, lines(g)])).toEqual([
      ['personal|review', []],
      ['computer|review', ['copy:ACME']],
      ['org:BOLT|review', []],
    ]);
  });

  it('a copy under another name is still under its original', () => {
    const groups = group([['personal', [view('personal', 'review')]], ['org:ACME', [view('org:ACME', 'review-2')]]], [org('ACME', 'Acme', [copyOf('review-2', 'personal/review')])]);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('review');
  });

  it("an org's skill copied to another org is the row; a copy of that copy goes under it and says where it came from", () => {
    const sources = [...ORGS_SOURCES, source('org:CUBE', 'org', 'Org: CUBE', { orgId: 'CUBE' })];
    const orgs = [org('ACME', 'Acme'), org('BOLT', 'Bolt', [copyOf('rules', 'org/ACME/rules')]), org('CUBE', 'Cube', [copyOf('rules', 'org/BOLT/rules')])];
    const items = itemsOf([['org:ACME', [view('org:ACME', 'rules')]], ['org:BOLT', [view('org:BOLT', 'rules')]], ['org:CUBE', [view('org:CUBE', 'rules')]]], orgs, sources);
    const groups = groupSkills(items, orgs, true);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('org:ACME|rules');
    expect(lines(groups[0])).toEqual(['copy:BOLT', 'copy:CUBE']);
    expect(groups[0].lines.map((l) => l.copiedFrom?.orgName ?? null)).toEqual([null, 'Bolt']);
  });

  it('matches a copy of a skill waiting to be added by the reference recorded at import', () => {
    const groups = group(
      [['personal-pending', [view('personal-pending', 'brief', { importRef: 'folder/brief' })]], ['org:ACME', [view('org:ACME', 'brief')]]],
      [org('ACME', 'Acme', [copyOf('brief', 'folder/brief')])],
    );
    expect(groups.map((g) => g.key)).toEqual(['personal-pending|brief']);
  });

  it('sorts the lines by org name', () => {
    const groups = group(
      [['personal', [view('personal', 'review')]], ['org:ACME', [view('org:ACME', 'review')]], ['org:BOLT', [view('org:BOLT', 'review')]]],
      [org('ACME', 'Zeta', [copyOf('review', 'personal/review')]), org('BOLT', 'Alfa', [copyOf('review', 'personal/review')])],
    );
    expect(groups[0].lines.map((l) => l.orgName)).toEqual(['Alfa', 'Zeta']);
  });
});

describe('the original is not here', () => {
  const link = 'link/https://example.com/skill';

  it('a lone copy is a normal row that keeps its roles and can be connected', () => {
    const groups = group([['org:ACME', [view('org:ACME', 'seo')]]], [org('ACME', 'Acme', [copyOf('seo', link)], { engineering: [uses('seo', link)] })]);
    const g = named(groups, 'seo');
    expect(g.head.kind).toBe('item');
    expect(g.lines).toEqual([]);
    expect(g.rowConnections.map((c) => c.roleId)).toEqual(['engineering']);
  });

  const two = (settled: boolean) =>
    group(
      [['org:ACME', [view('org:ACME', 'seo-2')]], ['org:BOLT', [view('org:BOLT', 'seo')]]],
      [org('ACME', 'Acme', [copyOf('seo-2', 'personal/seo')]), org('BOLT', 'Bolt', [copyOf('seo', 'personal/seo')])],
      settled,
    );

  it('two orgs with a copy of it give one row, named after the skill, with the copies as lines', () => {
    const groups = two(true);
    expect(groups).toHaveLength(1);
    expect(groups[0].head).toMatchObject({ kind: 'missing', originRef: 'personal/seo', name: 'seo', confirmed: true });
    expect(lines(groups[0])).toEqual(['copy:ACME', 'copy:BOLT']);
  });

  it('is not said to be missing before every source has answered', () => {
    expect(two(false)[0].head).toMatchObject({ kind: 'missing', confirmed: false });
  });

  it('a source that failed counts as answered, one still loading does not', () => {
    const answered = bySource(...SOURCES.map((s): [string, SkillView[]] => [s.id, []]));
    expect(allSourcesAnswered(null, {})).toBe(false);
    expect(allSourcesAnswered(SOURCES, { ...answered, personal: undefined })).toBe(false);
    expect(allSourcesAnswered(SOURCES, { ...answered, personal: { sourceId: 'personal', skills: [], error: 'unreadable' } })).toBe(true);
  });

  it('copies that name each other end in one row, and a copy that names itself in a normal one', () => {
    const loop = group(
      [['org:ACME', [view('org:ACME', 'loop')]], ['org:BOLT', [view('org:BOLT', 'loop')]]],
      [org('ACME', 'Acme', [copyOf('loop', 'org/BOLT/loop')]), org('BOLT', 'Bolt', [copyOf('loop', 'org/ACME/loop')])],
    );
    expect(loop).toHaveLength(1);
    expect(loop[0].head).toMatchObject({ kind: 'missing', originRef: 'org/ACME/loop' });
    expect(loop[0].lines.map((l) => l.copiedFrom)).toEqual([null, null]);
    const self = group([['org:ACME', [view('org:ACME', 'me')]]], [org('ACME', 'Acme', [copyOf('me', 'org/ACME/me')])]);
    expect(self.map((g) => g.head.kind)).toEqual(['item']);
  });
});

describe('line chips', () => {
  const chips = (patch: Partial<typeof fork>, problems: string[] = []) =>
    group(
      [['personal', [view('personal', 'review')]], ['org:ACME', [view('org:ACME', 'review', { problems })]]],
      [org('ACME', 'Acme', [copyOf('review', 'personal/review', { fork: { ...fork, ...patch } })])],
    )[0].lines[0].chips;

  it('an equal copy says nothing, an adapted one says so', () => {
    expect(chips({})).toEqual([]);
    expect(chips({ adapted: true })).toEqual(['adapted']);
  });

  it('keeps the two most urgent', () => {
    const all = { adapted: true, originalChanged: true, needsCheck: true, needsPluginFiles: true };
    expect(chips(all, ['missingName'])).toEqual(['problem', 'needsCheck']);
    expect(chips(all)).toEqual(['needsCheck', 'pluginFiles']);
    expect(chips({ ...all, needsCheck: false })).toEqual(['pluginFiles', 'originalChanged']);
    expect(chips({ adapted: true, originalChanged: true })).toEqual(['originalChanged', 'adapted']);
  });
});

describe('drafts', () => {
  const same = `sha256:${'11'.repeat(32)}`;
  const other = `sha256:${'22'.repeat(32)}`;
  const withDraft = (liveHash: string, draftHash: string) =>
    group(
      [['personal', [view('personal', 'review')]], ['org:ACME', [view('org:ACME', 'review', { hash: liveHash })]], ['org-draft:ACME', [view('org-draft:ACME', 'review', { hash: draftHash })]]],
      [org('ACME', 'Acme', [copyOf('review', 'personal/review')])],
    );

  it('a draft equal to the copy in use is not listed', () => {
    const groups = withDraft(same, same);
    expect(groups).toHaveLength(1);
    expect(lines(groups[0])).toEqual(['copy:ACME']);
  });

  it('a different one, or one that cannot be compared, is a line', () => {
    for (const [a, b] of [[same, other], ['', '']]) {
      const groups = withDraft(a, b);
      expect(groups).toHaveLength(1);
      expect(lines(groups[0])).toEqual(['copy:ACME', 'draft:ACME']);
      expect(groups[0].lines[1].chips).toEqual(['draftDiffers']);
    }
  });

  it("is a line under the org's own skill too", () => {
    const groups = group([['org:ACME', [view('org:ACME', 'rules', { hash: same })]], ['org-draft:ACME', [view('org-draft:ACME', 'rules', { hash: other })]]], [org('ACME', 'Acme')]);
    expect(groups.map(lines)).toEqual([['draft:ACME']]);
  });

  it('with no copy in use in its org it is its own row, even when another org has that name', () => {
    const groups = group(
      [['org:BOLT', [view('org:BOLT', 'guide')]], ['org-draft:ACME', [view('org-draft:ACME', 'guide')]]],
      [org('ACME', 'Acme'), org('BOLT', 'Bolt')],
    );
    expect(groups.map((g) => g.key).sort()).toEqual(['org-draft:ACME|guide', 'org:BOLT|guide']);
  });

  it('keeps the copies made from a skill that is now a draft under it', () => {
    const groups = group([['org-draft:ACME', [view('org-draft:ACME', 'rules')]], ['org:BOLT', [view('org:BOLT', 'rules')]]], [org('ACME', 'Acme'), org('BOLT', 'Bolt', [copyOf('rules', 'org/ACME/rules')])]);
    expect(groups.map((g) => [g.key, lines(g)])).toEqual([['org-draft:ACME|rules', ['copy:BOLT']]]);
  });
});

describe('count, filters, search and sort on groups', () => {
  const orgs = [
    org('ACME', 'Acme', [copyOf('review', 'personal/review')], { engineering: [uses('review', 'personal/review')] }),
    org('BOLT', 'Bolt', [copyOf('review', 'personal/review', { fork: { ...fork, originalChanged: true } }), copyOf('audit', 'computer/audit')], {
      cos: [uses('review', 'personal/review')],
      engineering: [uses('review', 'personal/review')],
    }),
  ];
  const groups = group(
    [
      ['personal', [view('personal', 'review', { updatedAt: '2026-01-01T00:00:00Z' }), view('personal', 'notes', { updatedAt: '2026-06-01T00:00:00Z' })]],
      ['computer', [view('computer', 'audit', { updatedAt: '2026-02-01T00:00:00Z' })]],
      ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
      ['org:ACME', [view('org:ACME', 'review', { updatedAt: '2026-03-01T00:00:00Z' })]],
      ['org:BOLT', [view('org:BOLT', 'review', { description: 'Adapted for invoices', updatedAt: '2026-09-01T00:00:00Z' }), view('org:BOLT', 'audit', { updatedAt: '2026-01-01T00:00:00Z' })]],
      ['org-draft:ACME', [view('org-draft:ACME', 'sketch')]],
    ],
    orgs,
  );
  const ALL = ['audit', 'intake', 'notes', 'review', 'sketch'];

  it('counts rows, not lines', () => {
    expect(groups).toHaveLength(5);
    expect(filtered(groups, {})).toEqual(ALL);
  });

  it('shows a group when the original or any copy matches', () => {
    expect(filtered(groups, {}, 'invoices')).toEqual(['review']);
    expect(filtered(groups, { groups: ['org:ACME'] })).toEqual(['review', 'sketch']);
    expect(filtered(groups, { groups: ['org:BOLT'] })).toEqual(['audit', 'review']);
    expect(filtered(groups, { groups: ['computer'] })).toEqual(['audit']);
    expect(filtered(groups, { needsYou: true })).toEqual(['review']);
  });

  it('"Connected" looks at the copies, and can be combined with the source of the original', () => {
    expect(filtered(groups, { connected: 'some' })).toEqual(['review']);
    expect(filtered(groups, { connected: 'some', groups: ['personal'] })).toEqual(['review']);
    expect(filtered(groups, { connected: 'none' })).toEqual(['audit', 'intake', 'notes']);
    expect(filtered(groups, { orgs: ['ACME'] })).toEqual(['review']);
    expect(filtered(groups, { orgs: ['NONE'] })).toEqual([]);
    expect(filtered(groups, { roles: ['BOLT|cos'] })).toEqual(['review']);
    expect(filtered(groups, { roles: ['ACME|cos'] })).toEqual([]);
  });

  it('counts groups beside each filter, and each number is what that filter shows', () => {
    const counts = groupFilterCounts(groups);
    expect(counts.sources).toEqual({ personal: 2, computer: 1, plugins: 1, 'org:ACME': 2, 'org:BOLT': 2 });
    for (const [id, n] of Object.entries(counts.sources)) expect(filtered(groups, { groups: [id] })).toHaveLength(n);
    expect(counts.needsYou).toBe(filtered(groups, { needsYou: true }).length);
  });

  it('sorts by name, by the newest of the group and by the roles of all copies', () => {
    const order = (sort: 'name' | 'recent' | 'connected') => sortGroups(groups, sort).map((g) => g.name);
    expect(order('name')).toEqual(ALL);
    expect(order('recent')).toEqual(['review', 'notes', 'audit', 'intake', 'sketch']);
    expect(order('connected')).toEqual(['review', 'audit', 'intake', 'notes', 'sketch']);
    expect(groupConnections(sortGroups(groups, 'connected')[0])).toHaveLength(3);
  });
});
