import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  attentionCount,
  buildItems,
  buildPlan,
  buildTree,
  changeSummary,
  checkChip,
  copyStateText,
  fileTree,
  filtersSet,
  forkMarkers,
  groupCounts,
  initialChecked,
  matchesFilters,
  needsYou,
  orgCheckState,
  originLabel,
  sortItems,
  sourceGroup,
  suggestionsFor,
  toggleOrg,
  toggleRole,
  toolNeeds,
  treeChanges,
  whenText,
  accountLine,
  stampText,
  avatarStack,
  shortFingerprint,
  type SkillFilters,
} from '../../src/renderer/skills/skills-logic';
import { copyOf, fork, itemsOf, needsCheck, noCheck, orgData, orgSkills, roleSkills, view } from './skills-helpers';
import type { AssignedSkill } from '../../src/shared/skills-api';

const assigned = (name: string, ref: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => ({
  ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 100, needsTools: [], problems: [], origin: { kind: 'personal', provider: 'claude', ref, fingerprint: `sha256:${'0'.repeat(64)}` }, fork, ...patch,
});

// ACME: Lena has a copy of the personal skill brand-review; BOLT has nothing. A computer skill needs a check; a pending skill waits.
const acme = () =>
  orgData('ACME', 'ACME', orgSkills('ACME', {
    roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena', [assigned('brand-review', 'personal/brand-review')])],
    copies: [copyOf('brand-review', 'personal/brand-review')],
  }));
const bolt = () => orgData('BOLT', 'BOLT', orgSkills('BOLT'));

const lists = (): Array<[string, ReturnType<typeof view>[]]> => [
  ['personal', [view('personal', 'brand-review', { description: 'Review a draft against the brand rules and the logo.', whenToUse: 'a draft needs a brand check', updatedAt: '2026-11-30T10:00:00Z' }), view('personal', 'release-notes', { updatedAt: '2026-12-02T10:00:00Z' })]],
  ['personal-pending', [view('personal-pending', 'meeting-notes')]],
  ['computer', [view('computer', 'pdf-tools', { check: needsCheck, hasScripts: true })]],
  ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
  ['org:ACME', [view('org:ACME', 'brand-review', { check: { ...noCheck, status: 'trusted' } })]],
  ['org-draft:ACME', [view('org-draft:ACME', 'onboarding-guide')]],
];
const items = () => itemsOf(lists(), [acme(), bolt()]);
const byName = (list: ReturnType<typeof items>, name: string, source?: string) => list.find((i) => i.skill.name === name && (!source || i.source.id === source))!;

describe('items and connections', () => {
  it('a personal skill counts as connected where an org holds a copy of it assigned to a role', () => {
    const i = byName(items(), 'brand-review', 'personal');
    expect(i.connections.map((c) => [c.orgId, c.roleId, c.copyName])).toEqual([['ACME', 'design-brand', 'brand-review']]);
    expect(byName(items(), 'release-notes').connections).toEqual([]);
  });
  it('the org copy is connected in its own org, and its copies elsewhere match by origin', () => {
    const o = byName(items(), 'brand-review', 'org:ACME');
    expect(o.connections.map((c) => c.roleId)).toEqual(['design-brand']);
    expect(o.copy?.name).toBe('brand-review');
  });
  it('a draft and a built-in skill have no connections', () => {
    expect(byName(items(), 'onboarding-guide').connections).toEqual([]);
  });
  it('an org skill is connected to another org through a copy whose origin names it', () => {
    const boltWith = orgData('BOLT', 'BOLT', orgSkills('BOLT', { roles: [roleSkills('cos', 'Bo', [assigned('brand-review', 'org/ACME/brand-review')])], copies: [copyOf('brand-review', 'org/ACME/brand-review')] }));
    const list = itemsOf(lists(), [acme(), boltWith]);
    expect(byName(list, 'brand-review', 'org:ACME').connections.map((c) => `${c.orgId}|${c.roleId}`).sort()).toEqual(['ACME|design-brand', 'BOLT|cos']);
  });
  it('an unknown key never reaches an inherited property', () => {
    const list = buildItems([{ ...itemsOf([], [])[0]?.source, id: 'constructor' } as never], {}, []);
    expect(list).toEqual([]);
  });
});

describe('filters, search and sort', () => {
  const f = (patch: Partial<SkillFilters>): SkillFilters => ({ ...NO_FILTERS, ...patch });
  const names = (list: ReturnType<typeof items>) => list.map((i) => `${i.source.id}:${i.skill.name}`);
  it('search matches name, description and when-to-use, every word', () => {
    const all = items();
    expect(all.filter((i) => matchesFilters(i, NO_FILTERS, 'logo brand')).map((i) => i.skill.name)).toEqual(['brand-review']);
    expect(all.filter((i) => matchesFilters(i, NO_FILTERS, 'brand check')).length).toBe(1); // when-to-use
    expect(all.filter((i) => matchesFilters(i, NO_FILTERS, 'zzz')).length).toBe(0);
  });
  it('source filter: ticked groups only; none ticked is all; an org covers its skills and its drafts', () => {
    expect(names(items().filter((i) => matchesFilters(i, f({ groups: ['computer'] }), '')))).toEqual(['computer:pdf-tools']);
    expect(items().filter((i) => matchesFilters(i, f({ groups: ['org:ACME'] }), '')).map((i) => i.skill.name).sort()).toEqual(['brand-review', 'onboarding-guide']);
    expect(items().filter((i) => matchesFilters(i, NO_FILTERS, '')).length).toBe(items().length);
  });
  it('connected: somewhere, not yet, and in a ticked org or role', () => {
    const some = items().filter((i) => matchesFilters(i, f({ connected: 'some' }), ''));
    expect(names(some).sort()).toEqual(['org:ACME:brand-review', 'personal:brand-review']);
    const none = items().filter((i) => matchesFilters(i, f({ connected: 'none' }), ''));
    expect(none.map((i) => i.skill.name)).not.toContain('brand-review');
    expect(none.map((i) => i.skill.name)).not.toContain('onboarding-guide'); // a draft cannot be connected, so it is not "not connected yet"
    expect(items().filter((i) => matchesFilters(i, f({ connected: 'some', orgs: ['BOLT'] }), ''))).toEqual([]);
    expect(items().filter((i) => matchesFilters(i, f({ connected: 'some', roles: ['ACME|design-brand'] }), '')).length).toBe(2);
    expect(items().filter((i) => matchesFilters(i, f({ roles: ['ACME|engineering'] }), '')).length).toBe(0);
  });
  it('needs you: a check, a changed original or a problem; filters combine with search', () => {
    expect(names(items().filter((i) => matchesFilters(i, f({ needsYou: true }), '')))).toEqual(['computer:pdf-tools']);
    expect(items().filter((i) => matchesFilters(i, f({ needsYou: true }), 'pdf')).length).toBe(1);
    expect(items().filter((i) => matchesFilters(i, f({ needsYou: true, groups: ['personal'] }), '')).length).toBe(0);
    const withProblem = itemsOf([['personal', [view('personal', 'bad', { problems: ['missingName'] })]]], []);
    expect(needsYou(withProblem[0])).toBe(true);
  });
  it('filtersSet tells when "Clear filters" shows', () => {
    expect(filtersSet(NO_FILTERS)).toBe(false);
    expect(filtersSet(f({ needsYou: true }))).toBe(true);
    expect(filtersSet(f({ connected: 'none' }))).toBe(true);
  });
  it('sorts by name, recently added and most connected', () => {
    const all = items();
    expect(sortItems(all, 'name')[0].skill.name).toBe('brand-review');
    const recent = sortItems(all.filter((i) => i.source.id === 'personal'), 'recent').map((i) => i.skill.name);
    expect(recent).toEqual(['release-notes', 'brand-review']);
    expect(sortItems(all, 'connected')[0].connections.length).toBe(1);
  });
  it('counts per source group', () => {
    const c = groupCounts(items());
    expect(c).toMatchObject({ personal: 2, 'personal-pending': 1, computer: 1, plugins: 1, 'org:ACME': 2 });
    expect(sourceGroup({ kind: 'plugin' })).toBe('plugins');
  });
});

describe('chips and markers', () => {
  it('the check chip has text and an icon for every status', () => {
    const base = items();
    const chip = (status: string, extra = {}) => checkChip({ source: base[0].source, skill: { ...base[0].skill, check: { ...noCheck, status: status as never, ...extra } } });
    expect(chip('not-needed')?.label).toBe('Yours');
    expect(chip('needed')).toMatchObject({ label: 'Needs a check', icon: 'shield-alert', tone: 'attention' });
    expect(chip('running')).toMatchObject({ label: 'Checking', icon: 'hourglass' });
    expect(chip('passed', { record: { status: 'passed', date: '2026-12-05T09:00:00Z', by: 'app-check', fingerprint: 'x' } })).toMatchObject({ label: 'Checked 2026-12-05', icon: 'shield-check', tone: 'ok' });
    expect(chip('failed')).toMatchObject({ label: 'Check found problems', icon: 'shield-x', tone: 'error' });
    expect(chip('allowed')).toMatchObject({ label: 'Allowed by you', tone: 'degraded' });
    expect(chip('changed')).toMatchObject({ label: 'Changed since check' });
    expect(checkChip({ source: byName(base, 'intake').source, skill: byName(base, 'intake').skill })?.label).toBe('Provider');
    expect(checkChip({ source: byName(base, 'brand-review', 'org:ACME').source, skill: byName(base, 'brand-review', 'org:ACME').skill })).toBeNull();
  });
  it('fork markers: most urgent first, each with text', () => {
    expect(forkMarkers({ ...fork, adapted: true, originalChanged: true, needsCheck: true, needsPluginFiles: true }).map((m) => m.kind)).toEqual(['needsCheck', 'pluginFiles', 'originalChanged', 'adapted']);
    expect(forkMarkers(fork)).toEqual([]);
    expect(forkMarkers({ ...fork, originalChanged: true })[0].label).toBe('The original changed');
    expect(copyStateText({ ...fork, adapted: true })).toBe('Adapted');
    expect(copyStateText({ ...fork, originalChanged: true })).toBe('Has an older version');
    expect(copyStateText(fork)).toBe('Same as the original');
  });
  it('the attention count: needs a check, waiting to be added, an original that changed', () => {
    expect(attentionCount(items())).toBe(2); // pdf-tools and meeting-notes
    const changed = orgData('ACME', 'ACME', orgSkills('ACME', { copies: [copyOf('brand-review', 'personal/brand-review', { fork: { ...fork, originalChanged: true } })] }));
    expect(attentionCount(itemsOf(lists(), [changed]))).toBe(3);
    expect(attentionCount([])).toBe(0);
  });
});

describe('stamps as dates', () => {
  it('a date in the app language with the month in full; the time only when asked and present; anything else stays as it is', () => {
    expect(stampText('2026-12-01')).toBe('1 December 2026');
    expect(stampText('2026-12-01T09:00:00')).toBe('1 December 2026');
    expect(stampText('2026-11-30T10:12:00', true)).toBe('30 November 2026, 10:12');
    expect(stampText('2026-11-30', true)).toBe('30 November 2026');
    expect(stampText('1.4.2')).toBe('1.4.2');
    expect(stampText('"etag-abc"', true)).toBe('"etag-abc"');
  });
});

describe('plain texts', () => {
  it('when it is used', () => {
    expect(whenText({ invocation: 'auto-and-named', description: 'Does a thing.', whenToUse: 'asked about things' })).toBe('Used automatically when a request matches: asked about things. Anyone can also ask for it by name.');
    expect(whenText({ invocation: 'auto-and-named', description: 'Does a thing.' })).toContain('matches: Does a thing.');
    expect(whenText({ invocation: 'named-only', description: 'x' })).toBe('Used only when someone asks for it by name.');
    expect(whenText({ invocation: 'auto-only', description: 'x', paths: ['src/**', 'docs/*.md'] })).toBe('Used automatically only; it is not in the menu. Only when working on files that match src/**, docs/*.md.');
  });
  it('origin labels, the account line, the fingerprint, the avatar stack', () => {
    expect(originLabel('personal/x')).toBe('Personal area');
    expect(originLabel('plugin/tools/x')).toBe('Plugin: tools');
    expect(originLabel('folder/my-skills')).toBe('Folder: my-skills');
    expect(originLabel('org/ACME/x')).toBe('Org: ACME');
    expect(accountLine({ ok: true, email: 'me@example.com' })).toBe('Personal area: your Claude account me@example.com');
    expect(accountLine({ ok: true, email: 'me@example.com', orgName: 'ACME' })).toBe('Personal area: your Claude account me@example.com, ACME');
    expect(accountLine({ ok: false })).toBeNull();
    expect(accountLine(null)).toBeNull();
    expect(shortFingerprint(`sha256:${'ab'.repeat(32)}`)).toBe('abababab');
    expect(avatarStack([1, 2, 3, 4, 5, 6])).toEqual({ shown: [1, 2, 3, 4], more: 2 });
    expect(avatarStack([1])).toEqual({ shown: [1], more: 0 });
  });
  it('the file tree: folders first, then files by name', () => {
    const t = fileTree([
      { path: 'SKILL.md', size: 1, isScript: false, binary: false },
      { path: 'scripts/run.sh', size: 1, isScript: true, binary: false },
      { path: 'scripts/sub/a.py', size: 1, isScript: true, binary: false },
      { path: 'notes.md', size: 1, isScript: false, binary: false },
    ]);
    expect(t.map((n) => `${n.dir ? 'd' : 'f'}:${n.name}`)).toEqual(['d:scripts', 'f:notes.md', 'f:SKILL.md']);
    expect(t[0].children.map((n) => n.name)).toEqual(['sub', 'run.sh']);
    expect(t[0].children[1].file?.isScript).toBe(true);
  });
});

describe('suggestions and tools', () => {
  it('at most 3, with the matched words, never for a generic skill, never for a role that has it', () => {
    const brand = byName(items(), 'release-notes');
    const generic = { ...brand, skill: { ...brand.skill, name: 'release-notes', description: 'Turn merged changes into plain release notes' } };
    const s = suggestionsFor(generic, [acme(), bolt()]);
    expect(s.length).toBeLessThanOrEqual(3);
    expect(s.every((x) => x.reason.startsWith('Suggested: mentions'))).toBe(true);
    expect(suggestionsFor({ skill: { ...generic.skill, name: 'plain', description: 'Say things plainly' }, connections: [] }, [acme()])).toEqual([]);
    const brandSkill = byName(items(), 'brand-review', 'personal');
    const design = suggestionsFor({ skill: { ...brandSkill.skill, description: 'Check brand colour and logo use' }, connections: [] }, [acme()]);
    expect(design[0]).toMatchObject({ orgId: 'ACME', roleId: 'design-brand' });
    expect(suggestionsFor({ skill: { ...brandSkill.skill, description: 'Check brand colour and logo use' }, connections: byName(items(), 'brand-review', 'personal').connections }, [acme()]).some((x) => x.roleId === 'design-brand')).toBe(false);
  });
  it('a closed org gets no suggestion', () => {
    const closed = orgData('ACME', 'ACME', orgSkills('ACME', { closed: true }));
    expect(suggestionsFor({ skill: view('personal', 'brand-review', { description: 'brand logo colour' }), connections: [] }, [closed])).toEqual([]);
  });
  it('tools a connected role lacks', () => {
    const withTools = orgData('ACME', 'ACME', orgSkills('ACME', { roles: [roleSkills('engineering', 'Max', [assigned('brand-review', 'personal/brand-review', { needsTools: ['Bash'] })])], copies: [copyOf('brand-review', 'personal/brand-review')] }));
    const i = byName(itemsOf(lists(), [withTools]), 'brand-review', 'personal');
    expect(toolNeeds(i)).toEqual([{ orgId: 'ACME', roleId: 'engineering', tools: ['Bash'] }]);
  });
});

describe('the connect tree', () => {
  const item = () => byName(items(), 'release-notes');
  it('starts with the current connections ticked and nothing suggested pre-ticked', () => {
    const tree = buildTree(byName(items(), 'brand-review', 'personal'), [acme(), bolt()]);
    expect([...initialChecked(tree)]).toEqual(['ACME|design-brand']);
    const t2 = buildTree({ ...item(), skill: { ...item().skill, description: 'brand logo colour design' } }, [acme()]);
    expect(t2[0].roles.find((r) => r.role.roleId === 'design-brand')?.suggestion).toMatch(/^Suggested: mentions/);
    expect(initialChecked(t2).size).toBe(0);
  });
  it('tri-state: an org is ticked when all its roles are, mixed when some, empty when none', () => {
    const [a] = buildTree(item(), [acme()]);
    const none = new Set<string>();
    expect(orgCheckState(a, none)).toBe(false);
    expect(orgCheckState(a, new Set(['ACME|cos']))).toBe('mixed');
    expect(orgCheckState(a, new Set(['ACME|cos', 'ACME|engineering', 'ACME|design-brand']))).toBe(true);
  });
  it('a click on an org ticks every role that can be ticked, and clears them when all are ticked', () => {
    const [a] = buildTree(item(), [acme()]);
    const all = toggleOrg(a, new Set());
    expect([...all].sort()).toEqual(['ACME|cos', 'ACME|design-brand', 'ACME|engineering']);
    expect(toggleOrg(a, all).size).toBe(0);
    expect(toggleOrg(a, new Set(['ACME|cos'])).size).toBe(3);
  });
  it('a full role cannot be ticked, a closed org cannot be changed', () => {
    const full = orgData('ACME', 'ACME', orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max', [], { full: true })] }));
    const [a] = buildTree(item(), [full]);
    const eng = a.roles.find((r) => r.role.roleId === 'engineering')!;
    expect(eng.disabled).toBe('full');
    expect(toggleRole(eng, new Set()).size).toBe(0);
    expect([...toggleOrg(a, new Set())]).toEqual(['ACME|cos']);
    const closed = orgData('ACME', 'ACME', orgSkills('ACME', { closed: true }));
    const [c] = buildTree(item(), [closed]);
    expect(c.closed).toBe(true);
    expect(c.roles.every((r) => r.disabled === 'closed')).toBe(true);
    expect(toggleOrg(c, new Set()).size).toBe(0);
  });
  it('orgs start expanded up to 5, else only those with a connection or a suggestion', () => {
    const many = Array.from({ length: 6 }, (_, i) => orgData(`O${i}`, `Org ${i}`, orgSkills(`O${i}`)));
    const plain = { ...item(), skill: { ...item().skill, name: 'plain', description: 'Say things plainly' } };
    expect(buildTree(plain, many.slice(0, 5)).every((o) => o.expanded)).toBe(true);
    expect(buildTree(plain, many).every((o) => !o.expanded)).toBe(true);
    const some = [acme(), ...many.slice(1)];
    // ACME has a connection; the three best suggestions (one per org here) open the next three; the others stay closed
    expect(buildTree(byName(items(), 'brand-review', 'personal'), some).map((o) => o.expanded)).toEqual([true, true, true, true, false, false]);
  });
  it('suffixes: an existing copy, an adapted copy, an org skill copied into another org', () => {
    const adaptedAcme = orgData('ACME', 'ACME', orgSkills('ACME', { copies: [copyOf('brand-review', 'personal/brand-review', { fork: { ...fork, adapted: true } })], roles: [roleSkills('design-brand', 'Lena', [assigned('brand-review', 'personal/brand-review')])] }));
    const personal = byName(itemsOf(lists(), [adaptedAcme, bolt()]), 'brand-review', 'personal');
    const tree = buildTree(personal, [adaptedAcme, bolt()]);
    expect(tree[0].copy).toBe('adapted');
    expect(tree[1].copy).toBeNull();
    const orgSkill = byName(items(), 'brand-review', 'org:ACME');
    const t2 = buildTree(orgSkill, [acme(), bolt()]);
    expect(t2[1].copiesIntoIt).toBe(true);
    expect(t2[0].copiesIntoIt).toBe(false);
  });
  it('changes, summary and plan: disconnects and connects per org', () => {
    const i = byName(items(), 'brand-review', 'personal');
    const tree = buildTree(i, [acme(), bolt()]);
    const base = initialChecked(tree);
    const checked = new Set(['ACME|engineering', 'BOLT|cos']);
    const ch = treeChanges(tree, checked, base);
    expect(ch.connect.map((r) => r.key)).toEqual(['ACME|engineering', 'BOLT|cos']);
    expect(ch.disconnect.map((r) => r.key)).toEqual(['ACME|design-brand']);
    expect(changeSummary(ch)).toBe('Connect to 2, disconnect from 1');
    expect(changeSummary({ connect: ch.connect.slice(0, 1), disconnect: [] })).toBe('Connect to 1');
    expect(changeSummary({ connect: [], disconnect: ch.disconnect })).toBe('Disconnect from 1');
    expect(changeSummary({ connect: [], disconnect: [] })).toBe('No changes yet');
    const plan = buildPlan(i, tree, checked, base);
    expect(plan).toEqual([
      { orgId: 'ACME', disconnect: [{ roleId: 'design-brand', ref: 'org/brand-review' }], connect: [{ roleId: 'engineering', sourceId: 'personal', name: 'brand-review' }] },
      { orgId: 'BOLT', disconnect: [], connect: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review' }] },
    ]);
    expect(buildPlan(i, tree, checked, base, 'BOLT').map((p) => p.orgId)).toEqual(['BOLT']);
    expect(buildPlan(i, tree, base, base)).toEqual([]);
  });
});
