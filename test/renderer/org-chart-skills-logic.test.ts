import { describe, expect, it } from 'vitest';
import {
  assignedMarkers,
  chartSkills,
  countLabelName,
  cosBadgeText,
  countText,
  listText,
  moreName,
  nodeDescription,
  planPills,
  MAX_OWN_SKILLS,
  OWN_SHOWN,
  MAX_PILLS,
  pillDescription,
  pillName,
  plusName,
  roleSummary,
  skillKeyOf,
  toggleMessage,
} from '../../src/renderer/org-chart-skills-logic';
import type { AssignedSkill } from '../../src/shared/skills-api';
import { fork, orgSkills, roleSkills } from './skills-helpers';

const assigned = (name: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 10, needsTools: [], problems: [], ...patch });
const names = { engineering: 'Engineering', 'design-brand': 'Design and brand', cos: 'Chief of staff' };

describe('markers', () => {
  it('lists them most urgent first: needs a check, needs tools or plugin files, the original changed, adapted', () => {
    expect(assignedMarkers(assigned('a'))).toEqual([]);
    expect(assignedMarkers(assigned('a', { fork: { ...fork, adapted: true, originalChanged: true, needsCheck: true, needsPluginFiles: true } }))).toEqual(['needsCheck', 'needsTools', 'changed', 'adapted']);
    expect(assignedMarkers(assigned('a', { needsTools: ['Bash'] }))).toEqual(['needsTools']);
  });
});

describe('chartSkills', () => {
  const org = orgSkills('ACME', {
    roles: [
      roleSkills('design-brand', 'Lena', [assigned('brand-review', { fork: { ...fork, adapted: true } })]),
      roleSkills('cos', 'Ada', [assigned('brand-review'), assigned('notes'), assigned('intake', { ref: 'plugin/tools/intake', kind: 'plugin' })]),
      roleSkills('engineering', 'Max', [assigned('brand-review', { needsTools: ['Bash'] })]),
    ],
  });
  const list = chartSkills(org, ['cos', 'engineering', 'design-brand']);

  it('draws each reference once, with its roles in the chart order', () => {
    expect(list.map((s) => s.ref)).toEqual(['org/brand-review', 'org/notes', 'plugin/tools/intake']);
    expect(list[0].roles).toEqual(['cos', 'engineering', 'design-brand']);
  });
  it('joins the markers of every role, and a plugin skill carries its plugin as a prefix', () => {
    expect(list[0].markers).toEqual(['needsTools', 'adapted']);
    expect(list[0].needsToolsRoles).toEqual(['engineering']);
    expect(list[2]).toMatchObject({ plugin: 'tools', text: 'tools · intake', name: 'intake' });
    expect(list[1].text).toBe('notes');
  });
  it('is empty while the org is not read', () => {
    expect(chartSkills(null, [])).toEqual([]);
  });
});

describe('the count label', () => {
  it('"3 skills", "1 skill", "No skills"', () => {
    expect(countText(3)).toBe('3 skills');
    expect(countText(1)).toBe('1 skill');
    expect(countText(0)).toBe('No skills');
  });
  it('summarises the most urgent marker of a role with how many skills carry it', () => {
    const role = roleSkills('design-brand', 'Lena', [assigned('a', { fork: { ...fork, needsCheck: true } }), assigned('b', { fork: { ...fork, needsCheck: true } }), assigned('c', { fork: { ...fork, adapted: true } })]);
    expect(roleSummary(role)).toEqual({ count: 3, marker: { kind: 'needsCheck', count: 2 } });
    expect(roleSummary(roleSkills('x', 'X', [assigned('a', { fork: { ...fork, adapted: true } })])).marker).toEqual({ kind: 'adapted', count: 1 });
    expect(roleSummary(undefined)).toEqual({ count: 0, marker: null });
  });
  it('the accessible name of the spec: "3 skills for Design and brand, one needs a check. Open skills."', () => {
    expect(countLabelName('Design and brand', { count: 3, marker: { kind: 'needsCheck', count: 1 } })).toBe('3 skills for Design and brand, one needs a check. Open skills.');
    expect(countLabelName('Design and brand', { count: 3, marker: { kind: 'needsCheck', count: 2 } })).toBe('3 skills for Design and brand, 2 need a check. Open skills.');
    expect(countLabelName('Engineering', { count: 1, marker: { kind: 'changed', count: 1 } })).toBe('1 skill for Engineering, the original of one changed. Open skills.');
    expect(countLabelName('Engineering', { count: 0, marker: null })).toBe('No skills for Engineering. Open skills.');
  });
  it('the treeitem description is the count', () => {
    expect(nodeDescription({ count: 3, marker: null })).toBe('3 skills');
  });
});

describe('pill names and descriptions (spec 11.5)', () => {
  const skill = { ref: 'org/x', name: 'x', text: 'x', roles: ['design-brand', 'engineering', 'cos'], markers: [], needsCheck: false, needsToolsRoles: ['engineering'], pluginFiles: false, originalChanged: true, adapted: true };
  it('the name is "<name>, skill"', () => {
    expect(pillName({ text: 'brand-review' })).toBe('brand-review, skill');
  });
  it('the description is the spec\'s sentence', () => {
    expect(pillDescription(skill, names)).toBe('Used by Design and brand, Engineering and the chief of staff. Adapted by this org. The original changed. Needs a tool Engineering lacks.');
  });
  it('only the parts that apply', () => {
    expect(pillDescription({ ...skill, roles: ['engineering'], needsToolsRoles: [], originalChanged: false, adapted: false }, names)).toBe('Used by Engineering.');
    expect(pillDescription({ ...skill, needsCheck: true, pluginFiles: true, needsToolsRoles: ['engineering', 'cos'] }, names)).toContain('Needs a check. Needs plugin files. Needs tools that Engineering and the chief of staff lack.');
  });
  it('a badged pill adds who else uses it, by display name', () => {
    expect(cosBadgeText('Ada')).toBe('Also used by Ada');
    expect(pillDescription({ ...skill, roles: ['engineering', 'cos'], needsToolsRoles: [], originalChanged: false, adapted: false }, names, 'Ada')).toBe('Used by Engineering and the chief of staff. Also used by Ada.');
  });
  it('lists read like prose', () => {
    expect(listText(['A'])).toBe('A');
    expect(listText(['A', 'B'])).toBe('A and B');
    expect(listText(['A', 'B', 'C'])).toBe('A, B and C');
  });
  it('names of the density pills', () => {
    expect(moreName(7, 'ACME')).toBe('7 more skills in ACME. Open them in Skills.');
    expect(plusName(3, 'Max')).toBe('3 more skills for Max. Open skills.');
  });
});

describe('the switch announcement', () => {
  it('"Skills shown: 12" and "Skills hidden"', () => {
    expect(toggleMessage(true, 12)).toBe('Skills shown: 12');
    expect(toggleMessage(false, 12)).toBe('Skills hidden');
  });
});

describe('planPills', () => {
  const sk = (name: string, roles: string[]) => ({ id: name, ref: `org/${name}`, name, roles, markers: [], text: name, markerCount: 0 }) as unknown as Parameters<typeof planPills>[0][number];
  it('draws each skill once, under the first department that uses it; a skill only the chief of staff uses stays with it', () => {
    const p = planPills([sk('a', ['cos', 'd1', 'd2']), sk('b', ['d1']), sk('c', ['cos'])], ['cos', 'd1', 'd2']);
    expect(p.held.get('cos')?.map((s) => s.name)).toEqual(['c']);
    expect(p.held.get('d1')?.map((s) => s.name)).toEqual(['a', 'b']);
    expect(p.held.has('d2')).toBe(false);
    expect(p.folded).toBe(0);
    expect(p.plus.size).toBe(0);
  });
  it('a role with too many skills shows a few and a "+N" for the rest', () => {
    const many = Array.from({ length: MAX_OWN_SKILLS + 2 }, (_, i) => sk(`s${i}`, ['d1']));
    const p = planPills(many, ['cos', 'd1']);
    expect(p.held.get('d1')).toHaveLength(OWN_SHOWN);
    expect(p.plus.get('d1')).toBe(many.length - OWN_SHOWN);
  });
  it('folds the least shared skills into "+N more skills" beyond the total cap', () => {
    const roles = Array.from({ length: 12 }, (_, i) => `d${i}`);
    const list = roles.flatMap((r) => [0, 1, 2].map((i) => sk(`${r}-${i}`, [r])));
    const p = planPills(list, ['cos', ...roles]);
    const shown = [...p.held.values()].reduce((n, l) => n + l.length, 0) + p.plus.size;
    expect(shown).toBeLessThanOrEqual(MAX_PILLS);
    expect(p.folded).toBeGreaterThan(0);
  });
});

describe('skillKeyOf', () => {
  it('an org skill is in the org source; a plugin skill is found among the items; anything else is unknown', () => {
    const items = [{ key: 'plugin:tools|intake', source: { kind: 'plugin' }, skill: { ref: 'plugin/tools/intake' } }] as never[];
    expect(skillKeyOf('ACME', 'org/brand-review', items)).toBe('org:ACME|brand-review');
    expect(skillKeyOf('ACME', 'plugin/tools/intake', items)).toBe('plugin:tools|intake');
    expect(skillKeyOf('ACME', 'plugin/other/x', items)).toBeNull();
    expect(skillKeyOf('ACME', 'personal/x', items)).toBeNull();
  });
});
