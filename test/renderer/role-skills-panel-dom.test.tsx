// @vitest-environment jsdom
// The role Skills panel in a real DOM: the mode choice (and the tool-grant path to the chief of staff), the assigned list with one-click
// Disconnect (Undo toast, live announcement), the token estimate and its attention line, "Add skill" with one-click Connect (clash, large,
// blocked, problem, the limit of 32), the empty texts, closed orgs and the drift plate.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleSkillsPanel } from '../../src/renderer/skills/RoleSkillsPanel';
import { ATTENTION_SKILLS, ATTENTION_TOKENS } from '../../src/renderer/skills/role-panel-logic';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { AssignedSkill, OrgSkills, RoleSkills, SkillView } from '../../src/shared/skills-api';
import type { CoaApi } from '../../src/shared/types';
import { bySource, copyOf, fork, needsCheck, noCheck, orgData, orgSkills, roleSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assigned = (name: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 100, needsTools: [], problems: [], ...patch });
const withOrigin = (name: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => assigned(name, { origin: { kind: 'personal', provider: 'claude', ref: `personal/${name}`, fingerprint: `sha256:${'0'.repeat(64)}` }, fork: { ...fork }, ...patch });

let host: HTMLDivElement;
let root: Root;
let coa: Record<string, ReturnType<typeof vi.fn>>;
let notify: ReturnType<typeof vi.fn>;
let onClose: ReturnType<typeof vi.fn>;
let onOpenSkill: ReturnType<typeof vi.fn>;
let reloadOrg: ReturnType<typeof vi.fn>;

const lists = (extra: Array<[string, SkillView[]]> = []): Array<[string, SkillView[]]> => [
  ['personal', [view('personal', 'brand-review', { description: 'Review a draft against the brand rules and the logo.' }), view('personal', 'release-notes', { description: 'Write release notes.' })]],
  ['personal-pending', [view('personal-pending', 'meeting-notes')]],
  ['computer', [view('computer', 'pdf-tools', { check: needsCheck, hasScripts: true })]],
  ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
  ['org:ACME', [view('org:ACME', 'house-style', { check: { ...noCheck, status: 'trusted' } })]],
  ['org-draft:ACME', [view('org-draft:ACME', 'onboarding-guide')]],
  ['org:BOLT', [view('org:BOLT', 'other-orgs-skill')]],
  ...extra,
];

const acme = (roles: RoleSkills[], patch: Partial<OrgSkills> = {}): OrgData => orgData('ACME', 'ACME', orgSkills('ACME', { roles, copies: [copyOf('house-style', 'org/ACME/house-style')], ...patch }));
const data = (org: OrgData, extra: Array<[string, SkillView[]]> = []): SkillsData => {
  const by = bySource(...lists(extra));
  const orgs = [org, orgData('BOLT', 'BOLT', orgSkills('BOLT'))];
  const items = buildItems(SOURCES, by, orgs);
  return { sources: SOURCES, bySource: by, orgs, items, attention: attentionCount(items), account: null, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: reloadOrg as never };
};
const standard = (lena: Partial<RoleSkills> = {}, skills: AssignedSkill[] = [withOrigin('brand-review', { fork: { ...fork, originalChanged: true, adapted: true } })]): OrgData =>
  acme([roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena', skills, { tokenEstimate: skills.reduce((n, s) => n + s.tokenEstimate, 0), ...lena })]);

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const mount = async (d: SkillsData, roleId = 'design-brand') => {
  act(() => root.render(<RoleSkillsPanel orgId="ACME" roleId={roleId} data={d} onClose={onClose as never} onNotify={notify as never} onOpenSkill={onOpenSkill as never} />));
  await flush();
};
const text = () => host.textContent ?? '';
const q = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;
const qa = (sel: string): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(sel));
const button = (label: string): HTMLButtonElement => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!;
const click = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  await flush();
};
const live = () => q('[role="status"].sr-only').textContent;
const rowOf = (name: string) => qa('.rp-row').find((r) => r.querySelector('.rp-name')?.textContent === name)!;

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  notify = vi.fn();
  onClose = vi.fn();
  onOpenSkill = vi.fn();
  reloadOrg = vi.fn();
  coa = {
    setRoleSkillMode: vi.fn(async (_o: string, _r: string, mode: string) => ({ ok: true, mode, agentFile: 'updated' })),
    disconnectSkill: vi.fn(async () => ({ ok: true, ref: 'org/brand-review', removed: true, movedToDraft: null, draftExists: false, agentFile: 'updated' })),
    connectSkill: vi.fn(async () => ({ ok: true, ref: 'org/release-notes', name: 'release-notes', createdCopy: true, reusedCopy: false, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'updated' })),
    addDraftToOrg: vi.fn(async () => ({ ok: true })),
    deleteDraftFromOrg: vi.fn(async () => ({ ok: true })),
    fixSkillDrift: vi.fn(async () => ({ ok: true })),
    send: vi.fn(async () => undefined),
  };
  (window as unknown as { coa: Partial<CoaApi> }).coa = coa as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the header and the footer', () => {
  it('a 640 px dialog titled "Skills: <name>" with a 28 px avatar, the footer note and no Save button', async () => {
    await mount(data(standard()));
    expect(q('[role="dialog"]').getAttribute('aria-label')).toBe('Skills: Lena');
    expect(q('.rp-head h2').textContent).toBe('Skills: Lena');
    expect(q('.rp-head .look-avatar.s28')).toBeTruthy();
    expect(text()).toContain('Saved in the org folder; your chief of staff sends it with your next changes. Applies to new chats.');
    expect(button('Save')).toBeUndefined();
  });

  it('the chief of staff shows its name in the title', async () => {
    await mount(data(standard()), 'cos');
    expect(q('.rp-head h2').textContent).toBe('Skills: Chief of staff');
  });
});

describe('how the role uses skills', () => {
  it('a department has two radios with the spec texts, "Assigned, plus others when useful" first', async () => {
    await mount(data(standard()));
    const group = q('[role="radiogroup"]');
    expect(group.getAttribute('aria-label')).toBe('How Lena uses skills');
    expect(group.textContent).toContain('Assigned, plus others when useful');
    expect(group.textContent).toContain('Lena starts with the assigned skills and can use the other skills of this org when a task needs them.');
    expect(group.textContent).toContain('Only assigned');
    expect(group.textContent).toContain("Lena starts with the assigned skills and cannot use any other skill, including the org's own procedures.");
    const [plus, only] = qa('input[name="role-mode"]') as HTMLInputElement[];
    expect(plus.checked).toBe(true);
    expect(only.checked).toBe(false);
  });

  it('choosing "Only assigned" writes at once and announces it', async () => {
    await mount(data(standard()));
    await click(qa('input[name="role-mode"]')[1]);
    expect(coa.setRoleSkillMode).toHaveBeenCalledWith('ACME', 'design-brand', 'only-assigned');
    expect(live()).toBe('Lena now uses Only assigned.');
    expect(reloadOrg).toHaveBeenCalledWith('ACME');
  });

  it('with no Skill in the agent file\'s tools the first option shows "Ask the chief of staff" instead of switching', async () => {
    await mount(data(standard({ modeSwitch: 'needs-tool-grant', toolsLackSkill: true, mode: 'only-assigned', effectiveMode: 'only-assigned' })));
    const [plus, only] = qa('input[name="role-mode"]') as HTMLInputElement[];
    expect(only.checked).toBe(true);
    expect(plus.disabled).toBe(true);
    await click(button('Ask the chief of staff'));
    expect(coa.setRoleSkillMode).not.toHaveBeenCalled();
    expect(coa.send).toHaveBeenCalledTimes(1);
    const [org, to, message] = coa.send.mock.calls[0];
    expect([org, to]).toEqual(['ACME', 'cos']);
    expect(message).toContain('`Lena`');
    expect(message).toContain('decision card');
    expect(message).toContain('Skill tool only');
    expect(notify).toHaveBeenCalledWith('Sent to Ada. Nothing changes until you answer the decision card.');
  });

  it('when the backend says needs-tool-grant (the file changed meanwhile) the request goes to the chief of staff and nothing is written', async () => {
    coa.setRoleSkillMode.mockResolvedValueOnce({ ok: false, reason: 'needs-tool-grant' });
    await mount(data(standard({ mode: 'only-assigned', effectiveMode: 'only-assigned' })));
    await click(qa('input[name="role-mode"]')[0]);
    expect(coa.setRoleSkillMode).toHaveBeenCalledWith('ACME', 'design-brand', 'assigned-plus-on-demand');
    expect(coa.send).toHaveBeenCalledTimes(1);
    expect(coa.send.mock.calls[0][2]).toContain('Skill tool only');
  });

  it('the chief of staff has no choice, only the fixed text', async () => {
    await mount(data(standard()), 'cos');
    expect(qa('input[name="role-mode"]')).toHaveLength(0);
    expect(text()).toContain('The chief of staff always uses the org\'s procedures, so it keeps on-demand skills.');
  });

  it('an own user-level agent shows the mode read-only with "Set in your own agent file."', async () => {
    await mount(data(standard({ modeSwitch: 'own-agent' })));
    for (const r of qa('input[name="role-mode"]') as HTMLInputElement[]) expect(r.disabled).toBe(true);
    expect(text()).toContain('Set in your own agent file.');
  });
});

describe('the assigned skills', () => {
  it('rows with the source, the markers, "about N tokens" and no Compare button; "N of 32"', async () => {
    await mount(data(standard()));
    const row = rowOf('brand-review');
    expect(row.textContent).toContain('Personal area');
    expect(row.textContent).toContain('Adapted by this org');
    expect(row.textContent).toContain('The original changed');
    expect(row.textContent).toContain('about 100 tokens');
    expect(button('Compare')).toBeUndefined();
    expect(text()).toContain('1 of 32');
  });

  it('shows the needs-a-check and needs-tools markers as text', async () => {
    await mount(data(standard({}, [withOrigin('brand-review', { fork: { ...fork, needsCheck: true }, needsTools: ['Bash'] })])));
    const row = rowOf('brand-review');
    expect(row.textContent).toContain('Needs a check');
    expect(row.textContent).toContain('Needs tools');
  });

  it('a plugin skill carries the plugin as its source and a checked copy shows its date', async () => {
    await mount(data(standard({}, [assigned('intake', { ref: 'plugin/tools/intake', kind: 'plugin' }), withOrigin('brand-review', { check: { status: 'passed', date: '2026-12-01', by: 'app-check' } })])));
    expect(rowOf('intake').textContent).toContain('Plugin: tools');
    expect(rowOf('brand-review').textContent).toContain('Checked 2026-12-01');
  });

  it('the total estimate line says "estimate" and the attention line appears past the size set in the code', async () => {
    await mount(data(standard()));
    expect(text()).toContain('Assigned skills add about 100 tokens to every chat with Lena (estimate).');
    expect(text()).not.toContain('Many assigned skills');
    const many = Array.from({ length: ATTENTION_SKILLS }, (_, i) => withOrigin(`skill-${i}`));
    await mount(data(standard({}, many)));
    expect(text()).toContain('Many assigned skills make every chat with Lena longer. Consider assigning fewer.');
    await mount(data(standard({}, [withOrigin('big', { tokenEstimate: ATTENTION_TOKENS })])));
    expect(text()).toContain('Many assigned skills make every chat with Lena longer.');
  });

  it('empty: the text of each mode, with the name', async () => {
    await mount(data(standard({}, [])));
    expect(text()).toContain("No skills assigned. Lena can still use this org's skills when useful.");
    await mount(data(standard({ mode: 'only-assigned', effectiveMode: 'only-assigned' }, [])));
    expect(text()).toContain('No skills assigned. Lena uses no skills.');
    expect(text()).not.toContain('Assigned skills add about');
  });

  it('the chief of staff\'s empty text is the on-demand one', async () => {
    await mount(data(standard()), 'cos');
    expect(text()).toContain("No skills assigned. Chief of staff can still use this org's skills when useful.");
  });
});

describe('Disconnect', () => {
  it('is one click with no confirm, an 8 s Undo toast and a polite announcement', async () => {
    await mount(data(standard()));
    await click(button('Disconnect brand-review'));
    expect(coa.disconnectSkill).toHaveBeenCalledWith({ orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' });
    expect(live()).toBe('Disconnected brand-review from Lena.');
    expect(q('[role="status"].sr-only').getAttribute('aria-live')).toBe('polite');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe('Disconnected brand-review from Lena in ACME.');
    expect(notify.mock.calls[0][1]).toMatchObject({ label: 'Undo' });
    expect(reloadOrg).toHaveBeenCalledWith('ACME');
  });

  it('Undo connects again from the org copy', async () => {
    await mount(data(standard()));
    await click(button('Disconnect brand-review'));
    notify.mock.calls[0][1].run();
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'ACME', roleId: 'design-brand', sourceId: 'org:ACME', name: 'brand-review' });
  });

  it('the last disconnect keeps the copy as a draft and Undo brings the draft back first', async () => {
    coa.disconnectSkill.mockResolvedValueOnce({ ok: true, ref: 'org/brand-review', removed: true, movedToDraft: 'brand-review', draftExists: false, agentFile: 'updated' });
    await mount(data(standard()));
    await click(button('Disconnect brand-review'));
    expect(notify.mock.calls[0][0]).toBe('No one in ACME uses brand-review now. It was kept as a draft.');
    notify.mock.calls[0][1].run();
    await flush();
    expect(coa.addDraftToOrg).toHaveBeenCalledWith('ACME', 'brand-review');
    expect(coa.connectSkill).toHaveBeenCalled();
  });

  it('a failure is said in words and announced', async () => {
    coa.disconnectSkill.mockResolvedValueOnce({ ok: false, reason: 'writeFailed' });
    await mount(data(standard()));
    await click(button('Disconnect brand-review'));
    expect(text()).toContain('The change could not be saved in the org folder.');
    expect(live()).toContain('Could not change the skills of Lena');
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('Add skill', () => {
  it('lists what can be connected: suggestions first with their reason, then the org\'s own, personal, waiting, computer and plugin skills; never other orgs\' skills or drafts', async () => {
    await mount(data(standard()), 'cos');
    const names = qa('.rp-candidates .rp-name').map((n) => n.textContent);
    // nothing here is a suggestion for the chief of staff: the order is the groups' order, each by name
    expect(names).toEqual(['house-style', 'brand-review', 'release-notes', 'meeting-notes', 'pdf-tools', 'intake']);
    expect(names).not.toContain('other-orgs-skill');
    expect(names).not.toContain('onboarding-guide');
  });

  it('suggestions come first, with "Suggested: mentions ..." and no pre-ticked anything', async () => {
    await mount(data(standard({}, [])));
    const names = qa('.rp-candidates .rp-name').map((n) => n.textContent);
    expect(names[0]).toBe('brand-review');
    expect(rowOf('brand-review').textContent).toMatch(/Suggested: mentions .*brand/);
    expect(rowOf('release-notes').textContent).not.toContain('Suggested');
  });

  it('search filters the list', async () => {
    await mount(data(standard({}, [])));
    const input = q<HTMLInputElement>('input[type="search"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'release');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(qa('.rp-candidates .rp-name').map((n) => n.textContent)).toEqual(['release-notes']);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'zzzz');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(text()).toContain('No skill matches. Try other words or clear the filters.');
  });

  it('Connect is one click: it writes at once, shows an Undo toast and announces it', async () => {
    await mount(data(standard({}, [])));
    await click(button('Connect release-notes to Lena'));
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'ACME', roleId: 'design-brand', sourceId: 'personal', name: 'release-notes', targetName: undefined, confirmLarge: undefined });
    expect(live()).toBe('Connected release-notes to Lena.');
    expect(notify.mock.calls[0][0]).toBe('Connected release-notes to Lena in ACME.');
    expect(notify.mock.calls[0][1]).toMatchObject({ label: 'Undo' });
  });

  it('Undo of a connect that made a copy disconnects and deletes the draft the copy became', async () => {
    coa.disconnectSkill.mockResolvedValueOnce({ ok: true, ref: 'org/release-notes', removed: true, movedToDraft: 'release-notes', draftExists: false, agentFile: 'updated' });
    await mount(data(standard({}, [])));
    await click(button('Connect release-notes to Lena'));
    notify.mock.calls[0][1].run();
    await flush();
    expect(coa.disconnectSkill).toHaveBeenCalledWith({ orgId: 'ACME', roleId: 'design-brand', ref: 'org/release-notes' });
    expect(coa.deleteDraftFromOrg).toHaveBeenCalledWith('ACME', 'release-notes');
  });

  it('a skill that needs a check shows its reason and "Check first", which opens the Check section; it has no Connect', async () => {
    await mount(data(standard({}, [])));
    const row = rowOf('pdf-tools');
    expect(row.textContent).toContain('This skill needs a check before it can be copied.');
    expect(row.querySelector('[aria-label^="Connect"]')).toBeNull();
    await click(Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'Check first'));
    expect(onOpenSkill).toHaveBeenCalledWith('computer|pdf-tools', { check: true });
  });

  it('a skill with problems shows "See problem", which opens its detail', async () => {
    await mount(data(standard({}, []), [['personal', [view('personal', 'broken-one', { problems: ['missingDescription'] })]]]));
    const row = rowOf('broken-one');
    await click(Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'See problem'));
    expect(onOpenSkill).toHaveBeenCalledWith('personal|broken-one');
  });

  it('at 32 skills every Connect is disabled and says "Full: disconnect one first."', async () => {
    const skills = Array.from({ length: 32 }, (_, i) => withOrigin(`skill-${i}`));
    await mount(data(standard({ full: true }, skills)));
    expect(text()).toContain('32 of 32');
    const connects = qa('.rp-candidates [aria-label^="Connect"]') as HTMLButtonElement[];
    expect(connects.length).toBeGreaterThan(0);
    for (const b of connects) expect(b.disabled).toBe(true);
    expect(qa('.rp-full')[0].textContent).toBe('Full: disconnect one first.');
    await click(connects[0]);
    expect(coa.connectSkill).not.toHaveBeenCalled();
  });

  it('a name clash asks for the org\'s skill or a new name, as the Skills view does', async () => {
    coa.connectSkill.mockResolvedValueOnce({ ok: false, reason: 'clash', name: 'release-notes', suggestedName: 'release-notes-2' });
    await mount(data(standard({}, [])));
    await click(button('Connect release-notes to Lena'));
    expect(text()).toContain('This org already has a skill called release-notes. Use the org\'s skill, or copy this one as release-notes-2?');
    await click(button('Copy as release-notes-2'));
    expect(coa.connectSkill).toHaveBeenLastCalledWith({ orgId: 'ACME', roleId: 'design-brand', sourceId: 'personal', name: 'release-notes', targetName: 'release-notes-2', confirmLarge: undefined });
  });

  it('"Use the org\'s skill" connects the org\'s own folder', async () => {
    coa.connectSkill.mockResolvedValueOnce({ ok: false, reason: 'clash', name: 'release-notes', suggestedName: 'release-notes-2' });
    await mount(data(standard({}, [])));
    await click(button('Connect release-notes to Lena'));
    await click(button("Use the org's skill"));
    expect(coa.connectSkill).toHaveBeenLastCalledWith({ orgId: 'ACME', roleId: 'design-brand', sourceId: 'org:ACME', name: 'release-notes', targetName: undefined, confirmLarge: undefined });
  });

  it('a large skill asks first and Continue confirms', async () => {
    coa.connectSkill.mockResolvedValueOnce({ ok: false, reason: 'large', bytes: 6 * 1024 * 1024 });
    await mount(data(standard({}, [])));
    await click(button('Connect release-notes to Lena'));
    expect(text()).toContain('The org folder keeps it twice');
    await click(button('Continue'));
    expect(coa.connectSkill).toHaveBeenLastCalledWith(expect.objectContaining({ confirmLarge: true, name: 'release-notes' }));
  });
});

describe('a closed org and a file problem', () => {
  it('nothing can be changed: buttons are disabled with the reason', async () => {
    await mount(data(acme([roleSkills('cos', 'Ada'), roleSkills('design-brand', 'Lena', [withOrigin('brand-review')])], { closed: true })));
    expect(text()).toContain('This org is closed, so nothing can be changed.');
    expect((button('Disconnect brand-review') as HTMLButtonElement).disabled).toBe(true);
    for (const b of qa('[aria-label^="Connect"]') as HTMLButtonElement[]) expect(b.disabled).toBe(true);
  });

  it('a skills file with a problem blocks writes and says why', async () => {
    await mount(data(acme([roleSkills('cos', 'Ada'), roleSkills('design-brand', 'Lena', [withOrigin('brand-review')])], { fileProblem: 'invalidYaml' })));
    expect(text()).toContain('company/skills.yaml is not valid YAML.');
    expect((button('Disconnect brand-review') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('out of step with the agent file', () => {
  const drifting = () => standard({ drift: [{ roleId: 'design-brand', kind: 'skills', expected: ['brand-review'], actual: [] }] });

  it('shows the plate with Fix and "Ask the chief of staff"', async () => {
    await mount(data(drifting()));
    expect(text()).toContain('Out of step with the agent file');
    expect(button('Fix')).toBeTruthy();
    expect(button('Ask the chief of staff')).toBeTruthy();
  });

  it('Fix rewrites the agent file from the record', async () => {
    await mount(data(drifting()));
    await click(button('Fix'));
    expect(coa.fixSkillDrift).toHaveBeenCalledWith('ACME', 'design-brand');
    expect(live()).toBe('The agent file of Lena follows the record now.');
    expect(reloadOrg).toHaveBeenCalledWith('ACME');
  });

  it('"Ask the chief of staff" sends the request and changes nothing', async () => {
    await mount(data(drifting()));
    await click(button('Ask the chief of staff'));
    expect(coa.fixSkillDrift).not.toHaveBeenCalled();
    expect(coa.send).toHaveBeenCalledTimes(1);
    expect(coa.send.mock.calls[0][2]).toContain('out of step with company/skills.yaml');
    expect(notify).toHaveBeenCalledWith('Sent to Ada.');
  });

  it('no plate when the agent file follows the record', async () => {
    await mount(data(standard()));
    expect(text()).not.toContain('Out of step');
  });
});
