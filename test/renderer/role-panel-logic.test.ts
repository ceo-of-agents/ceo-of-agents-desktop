import { describe, expect, it } from 'vitest';
import { ATTENTION_SKILLS, ATTENTION_TOKENS, candidatesFor, driftDetail, emptyText, isHeavy, modeControl } from '../../src/renderer/skills/role-panel-logic';
import { buildItems, rolesOf } from '../../src/renderer/skills/skills-logic';
import { bySource, needsCheck, noCheck, orgData, orgSkills, roleSkills, SOURCES, view } from './skills-helpers';

const roles = () => orgData('ACME', 'ACME', orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena')] }));
const items = (extra: Parameters<typeof bySource>) =>
  buildItems(
    SOURCES,
    bySource(
      ['personal', [view('personal', 'brand-review', { description: 'Review a draft against the brand rules and the logo.' }), view('personal', 'zebra-skill')]],
      ['personal-pending', [view('personal-pending', 'meeting-notes')]],
      ['computer', [view('computer', 'pdf-tools', { check: needsCheck })]],
      ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
      ['org:ACME', [view('org:ACME', 'house-style')]],
      ['org:BOLT', [view('org:BOLT', 'elsewhere')]],
      ['org-draft:ACME', [view('org-draft:ACME', 'a-draft')]],
      ...extra,
    ),
    [roles()],
  );

describe('the size warning', () => {
  it('past 8 assigned skills or about 20,000 tokens', () => {
    expect(ATTENTION_SKILLS).toBe(8);
    expect(ATTENTION_TOKENS).toBe(20_000);
    const some = (n: number) => Array.from({ length: n }, () => ({}) as never);
    expect(isHeavy({ skills: some(7), tokenEstimate: 5_000 })).toBe(false);
    expect(isHeavy({ skills: some(8), tokenEstimate: 800 })).toBe(true);
    expect(isHeavy({ skills: some(2), tokenEstimate: 20_000 })).toBe(true);
  });
});

describe('the mode control', () => {
  it('follows what the backend says the switch does', () => {
    expect(modeControl({ modeSwitch: 'yes' })).toEqual({ kind: 'choice' });
    expect(modeControl({ modeSwitch: 'needs-tool-grant' })).toEqual({ kind: 'ask' });
    expect(modeControl({ modeSwitch: 'own-agent' })).toEqual({ kind: 'own' });
    expect(modeControl({ modeSwitch: 'cos-fixed' })).toEqual({ kind: 'cos' });
  });
  it('empty and drift texts', () => {
    expect(emptyText('Lena', 'assigned-plus-on-demand')).toBe("No skills assigned. Lena can still use this org's skills when useful.");
    expect(emptyText('Lena', 'only-assigned')).toBe('No skills assigned. Lena uses no skills.');
    expect(driftDetail([{ roleId: 'x', kind: 'skills', expected: [], actual: [] }, { roleId: 'x', kind: 'mode', expected: [], actual: [] }])).toBe("The agent file lists other skills than the org's record. The agent file sets another skill mode than the org's record.");
  });
});

describe('candidatesFor', () => {
  const role = (id: string) => rolesOf(roles()).find((r) => r.roleId === id)!;
  it('the org\'s own first, then personal, waiting, computer and plugin skills; never another org\'s skill or a draft', () => {
    const names = candidatesFor(items([]), role('cos'), '').map((c) => c.item.skill.name);
    expect(names).toEqual(['house-style', 'brand-review', 'zebra-skill', 'meeting-notes', 'pdf-tools', 'intake']);
  });
  it('suggestions come first, best first, with the reason; the rest keep the group order', () => {
    const list = candidatesFor(items([]), role('design-brand'), '');
    expect(list[0].item.skill.name).toBe('brand-review');
    expect(list[0].suggestion).toMatch(/^Suggested: mentions /);
    expect(list.slice(1).every((c) => c.suggestion === null)).toBe(true);
  });
  it('leaves out what the role already has, and marks blocked and problem skills', () => {
    const roleWith = orgData('ACME', 'ACME', orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena', [{ ref: 'org/house-style', name: 'house-style', kind: 'org', description: '', missing: false, tokenEstimate: 1, needsTools: [], problems: [] }])] }));
    const list = candidatesFor(buildItems(SOURCES, bySource(['org:ACME', [view('org:ACME', 'house-style')]], ['computer', [view('computer', 'pdf-tools', { check: needsCheck }), view('computer', 'odd', { problems: ['missingName'] })]]), [roleWith]), rolesOf(roleWith).find((r) => r.roleId === 'design-brand')!, '');
    expect(list.map((c) => c.item.skill.name)).toEqual(['odd', 'pdf-tools']);
    expect(list.find((c) => c.item.skill.name === 'pdf-tools')!.blocked).toBe(true);
    expect(list.find((c) => c.item.skill.name === 'odd')!.problem).toBe(true);
  });
  it('the search needs every word in the name, the description or the when-to-use text', () => {
    expect(candidatesFor(items([]), role('cos'), 'brand logo').map((c) => c.item.skill.name)).toEqual(['brand-review']);
    expect(candidatesFor(items([]), role('cos'), 'nothing-like-this')).toEqual([]);
  });
});
