// @vitest-environment jsdom
// The actions row of the skill detail: show in the file manager, plugin on and off, copy into an org, turn off in this org (a message to
// the chief of staff), and delete a skill that is waiting to be added (with its confirm).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillsView } from '../../src/renderer/skills/SkillsView';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { AssignedSkill, SkillDetail, SkillView } from '../../src/shared/skills-api';
import type { SkillSource } from '../../src/shared/skills';
import type { CoaApi } from '../../src/shared/types';
import { bySource, fork, noCheck, orgData, orgSkills, roleSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pluginSkill = (): AssignedSkill => ({ ref: 'plugin/tools/intake', name: 'intake', kind: 'plugin', description: '', missing: false, tokenEstimate: 100, needsTools: [], problems: [] });
const orgCopy = (): AssignedSkill => ({ ref: 'org/brand-review', name: 'brand-review', kind: 'org', description: '', missing: false, tokenEstimate: 100, needsTools: [], problems: [], origin: { kind: 'personal', provider: 'claude', ref: 'personal/brand-review', fingerprint: `sha256:${'0'.repeat(64)}` }, fork });

const detailOf = (skill: SkillView): SkillDetail => ({ skill: skill as SkillDetail['skill'], body: '# Body', bodyTruncated: false, frontmatter: [] });

let host: HTMLDivElement;
let root: Root;
let coa: Record<string, ReturnType<typeof vi.fn>>;
let notify: ReturnType<typeof vi.fn>;

const acme = (closed = false): OrgData =>
  orgData('ACME', 'ACME', orgSkills('ACME', { closed, roles: [roleSkills('cos', 'Chief of staff'), roleSkills('engineering', 'Max', [pluginSkill(), orgCopy()]), roleSkills('design-brand', 'Lena')] }));

const lists = (): Array<[string, SkillView[]]> => [
  ['personal', [view('personal', 'brand-review')]],
  ['personal-pending', [view('personal-pending', 'meeting-notes')]],
  ['computer', [view('computer', 'pdf-tools')]],
  ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
  ['org:ACME', [view('org:ACME', 'brand-review', { check: { ...noCheck, status: 'trusted' } })]],
  ['org-draft:ACME', [view('org-draft:ACME', 'onboarding-guide')]],
];

const makeData = (o: { orgs?: OrgData[]; sources?: SkillSource[] } = {}): SkillsData => {
  const orgs = o.orgs ?? [acme(), orgData('BOLT', 'BOLT', orgSkills('BOLT'))];
  const sources = o.sources ?? SOURCES;
  const given = lists();
  // Every source has answered (the list is drawn only once all have), those without skills with an empty list.
  const by = bySource(...given, ...sources.filter((s) => !given.some(([id]) => id === s.id)).map((s): [string, SkillView[]] => [s.id, []]));
  const items = buildItems(sources, by, orgs);
  return { sources, bySource: by, orgs, items, attention: attentionCount(items), account: { ok: true, email: 'me@example.com', orgName: 'ACME' }, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn() };
};

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const mount = async (data: SkillsData = makeData()) => {
  act(() => root.render(<SkillsView open data={data} onClose={vi.fn() as never} onNotify={notify as never} onCreateOrg={vi.fn() as never} />));
  await flush();
  return data;
};
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
};
const buttonByText = (t: string, within: ParentNode = document) => Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === t);
const actions = () => Array.from(host.querySelectorAll('.ds-skill__actions button')).map((b) => b.textContent?.trim());
const openDetail = async (name: string, source?: string) => {
  const row = Array.from(host.querySelectorAll<HTMLElement>('.ds-skills-row:not([inert])')).find((r) => r.querySelector('.ds-skills-row__name')?.textContent === name && (!source || r.textContent?.includes(source)))!;
  click(row.querySelector('.ds-skills-row__main'));
  await flush();
};
const typeInto = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  // Reduced motion: the design system's lists and dialogs then add and remove their rows and panes at once.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  Element.prototype.scrollIntoView = vi.fn();
  notify = vi.fn();
  coa = {
    getSkill: vi.fn(async (sourceId: string, name: string) => detailOf(view(sourceId, name))),
    revealSkill: vi.fn(async () => ({ ok: true })),
    getRequiredPlugins: vi.fn(async () => []),
    setPluginEnabled: vi.fn(async (_id: string, enabled: boolean) => ({ ok: true, enabled })),
    deletePendingSkill: vi.fn(async () => ({ ok: true })),
    connectSkill: vi.fn(async () => ({ ok: true, ref: 'org/intake', name: 'intake', createdCopy: true, reusedCopy: false, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'none' })),
    send: vi.fn(async () => undefined),
    openExternal: vi.fn(async () => undefined),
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

describe('show in the file manager', () => {
  it('a computer skill, an org skill and a draft have it; the account and a waiting skill do not; a click asks main by source and name', async () => {
    await mount();
    await openDetail('pdf-tools');
    expect(actions()).toContain('Show in Finder');
    click(buttonByText('Show in Finder'));
    await flush();
    expect(coa.revealSkill).toHaveBeenCalledWith('computer', 'pdf-tools');
  });
  it('org skills and drafts too; the account and a waiting skill show no such button', async () => {
    await mount();
    await openDetail('brand-review', 'Org: ACME');
    expect(actions()).toContain('Show in Finder');
    click(host.querySelector('.back-control, [aria-label="All skills"]') ?? buttonByText('All skills'));
    await flush();
    await openDetail('onboarding-guide');
    expect(actions()).toContain('Show in Finder');
    click(buttonByText('All skills'));
    await flush();
    await openDetail('brand-review', 'Personal area');
    expect(actions().join('|')).not.toContain('Show in');
    click(buttonByText('All skills'));
    await flush();
    await openDetail('meeting-notes');
    expect(actions().join('|')).not.toContain('Show in');
  });
  it('says Explorer on Windows', async () => {
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });
    await mount();
    await openDetail('pdf-tools');
    expect(actions()).toContain('Show in Explorer');
    expect(actions()).not.toContain('Show in Finder');
  });
  it('a refusal is shown as a plain sentence', async () => {
    coa.revealSkill.mockResolvedValueOnce({ ok: false, reason: 'symlink' });
    await mount();
    await openDetail('pdf-tools');
    click(buttonByText('Show in Finder'));
    await flush();
    expect(notify).toHaveBeenCalledWith('This skill contains a link, which is not copied.');
  });
});

describe('plugin on and off', () => {
  it('Turn plugin off asks main with the plugin id, says it also affects other sessions, tells the user and reloads', async () => {
    const data = await mount();
    await openDetail('intake');
    expect(host.querySelector('.ds-skill')?.textContent).toContain('Affects your other Claude Code sessions on this computer too.');
    const off = buttonByText('Turn plugin off')!;
    expect(off.disabled).toBe(false);
    click(off);
    await flush();
    expect(coa.setPluginEnabled).toHaveBeenCalledWith('tools', false);
    expect(notify).toHaveBeenCalledWith('Turned off the plugin tools.');
    expect(data.reload).toHaveBeenCalled();
  });
  it('a plugin that is off offers Turn plugin on', async () => {
    const sources = SOURCES.map((s) => (s.id === 'plugin:tools' ? { ...s, pluginEnabled: false } : s));
    await mount(makeData({ sources }));
    await openDetail('intake');
    click(buttonByText('Turn plugin on'));
    await flush();
    expect(coa.setPluginEnabled).toHaveBeenCalledWith('tools', true);
    expect(notify).toHaveBeenCalledWith('Turned on the plugin tools.');
  });
  it('a plugin the org needs has the button disabled with the reason in plain text', async () => {
    coa.getRequiredPlugins.mockResolvedValue(['tools']);
    await mount();
    await openDetail('intake');
    await flush();
    expect(buttonByText('Turn plugin off')!.disabled).toBe(true);
    expect(host.querySelector('.ds-skill')?.textContent).toContain('The org needs this plugin.');
    click(buttonByText('Turn plugin off'));
    await flush();
    expect(coa.setPluginEnabled).not.toHaveBeenCalled();
  });
  it('main refusing is told to the user', async () => {
    coa.setPluginEnabled.mockResolvedValueOnce({ ok: false, reason: 'requiredPlugin' });
    await mount();
    await openDetail('intake');
    click(buttonByText('Turn plugin off'));
    await flush();
    expect(notify).toHaveBeenCalledWith('The org needs this plugin.');
  });
  it('other sources have no plugin button', async () => {
    await mount();
    await openDetail('pdf-tools');
    expect(actions().join('|')).not.toContain('plugin');
    expect(host.querySelector('.ds-skill')?.textContent).not.toContain('Affects your other');
  });
});

describe('copy into an org to adapt it', () => {
  const openCopy = async () => {
    await mount();
    await openDetail('intake');
    click(buttonByText('Copy into an org to adapt it…'));
    await flush();
    return document.querySelector('.ds-dialog')!;
  };
  it('copies into the chosen org with no role, then says so and reloads that org', async () => {
    const data = makeData();
    await mount(data);
    await openDetail('intake');
    click(buttonByText('Copy into an org to adapt it…'));
    await flush();
    const dialog = document.querySelector('.ds-dialog')!;
    expect(dialog.textContent).toContain('Copy intake into an org');
    expect(dialog.querySelectorAll('input[type="radio"]')).toHaveLength(2);
    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    click(buttonByText('Copy', dialog));
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'BOLT', sourceId: 'plugin:tools', name: 'intake', copyOnly: true });
    expect(notify).toHaveBeenCalledWith('Copied intake into BOLT. No role uses it yet.');
    expect(data.reloadOrg).toHaveBeenCalledWith('BOLT');
    expect(document.querySelector('.ds-dialog')).toBeNull();
  });
  it('a name clash asks for a new name and never overwrites without it', async () => {
    coa.connectSkill.mockResolvedValueOnce({ ok: false, reason: 'clash', name: 'intake', suggestedName: 'intake-2' });
    const dialog = await openCopy();
    click(buttonByText('Copy', dialog));
    await flush();
    expect(dialog.textContent).toContain('This org already has a different skill called intake.');
    const input = dialog.querySelector<HTMLInputElement>('input.ds-input')!;
    expect(input.value).toBe('intake-2');
    typeInto(input, 'Bad Name');
    click(buttonByText('Copy as Bad Name', dialog));
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledTimes(1);
    expect(dialog.textContent).toContain('This is not a valid skill name.');
    typeInto(input, 'intake-adapted');
    click(buttonByText('Copy as intake-adapted', dialog));
    await flush();
    expect(coa.connectSkill).toHaveBeenLastCalledWith({ orgId: 'ACME', sourceId: 'plugin:tools', name: 'intake', copyOnly: true, targetName: 'intake-adapted' });
  });
  it('a copy over 5 MB asks first and only the continue sends the confirmation', async () => {
    coa.connectSkill.mockResolvedValueOnce({ ok: false, reason: 'large', bytes: 6 * 1024 * 1024 });
    const dialog = await openCopy();
    click(buttonByText('Copy', dialog));
    await flush();
    expect(dialog.textContent).toContain('The org folder keeps it twice');
    expect(coa.connectSkill).toHaveBeenCalledTimes(1);
    click(buttonByText('Continue', dialog));
    await flush();
    expect(coa.connectSkill).toHaveBeenLastCalledWith({ orgId: 'ACME', sourceId: 'plugin:tools', name: 'intake', copyOnly: true, confirmLarge: true });
  });
  it('a skill over 20 MB says why it cannot be copied and the Copy button is disabled', async () => {
    const data = makeData();
    data.items.find((i) => i.skill.name === 'intake')!.skill.problems = ['tooLarge'];
    await mount(data);
    await openDetail('intake');
    click(buttonByText('Copy into an org to adapt it…'));
    await flush();
    const dialog = document.querySelector('.ds-dialog')!;
    expect(dialog.textContent).toContain('This skill is larger than 20 MB, so it cannot be copied into an org.');
    expect(dialog.textContent).not.toContain('has problems that must be fixed first');
    const copy = buttonByText('Copy', dialog)!;
    expect(copy.disabled).toBe(true);
    click(copy);
    await flush();
    expect(coa.connectSkill).not.toHaveBeenCalled();
  });
  it('a closed org cannot be picked, and another refusal is shown in the dialog', async () => {
    await mount(makeData({ orgs: [acme(true), orgData('BOLT', 'BOLT', orgSkills('BOLT'))] }));
    await openDetail('intake');
    click(buttonByText('Copy into an org to adapt it…'));
    await flush();
    const dialog = document.querySelector('.ds-dialog')!;
    const radios = dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(radios[0].disabled).toBe(true);
    expect(radios[1].checked).toBe(true);
    coa.connectSkill.mockResolvedValueOnce({ ok: false, reason: 'blocked', check: {} });
    click(buttonByText('Copy', dialog));
    await flush();
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('This skill needs a check before it can be copied.');
    expect(document.querySelector('.ds-dialog')).toBeTruthy();
  });
});

describe('turn off in this org', () => {
  it('an org skill sends the chief of staff a message and writes nothing else', async () => {
    await mount();
    await openDetail('brand-review', 'Org: ACME');
    click(buttonByText('Turn off in this org'));
    await flush();
    expect(coa.send).toHaveBeenCalledTimes(1);
    expect(coa.send).toHaveBeenCalledWith('ACME', 'cos', 'Please turn off the skill `brand-review` for this org.');
    for (const k of ['connectSkill', 'disconnectSkill', 'deleteDraftFromOrg', 'setPluginEnabled']) expect(coa[k]?.mock.calls.length ?? 0).toBe(0);
  });
  it('a plugin skill assigned in an org uses <plugin>:<name>', async () => {
    await mount();
    await openDetail('intake');
    click(buttonByText('Turn off in this org'));
    await flush();
    expect(coa.send).toHaveBeenCalledWith('ACME', 'cos', 'Please turn off the skill `tools:intake` for this org.');
  });
  it('a plugin skill that no org has assigned has no such button; a closed org has it disabled', async () => {
    await mount(makeData({ orgs: [orgData('BOLT', 'BOLT', orgSkills('BOLT'))] }));
    await openDetail('intake');
    expect(actions()).not.toContain('Turn off in this org');
    act(() => root.unmount());
    root = createRoot(host);
    await mount(makeData({ orgs: [acme(true), orgData('BOLT', 'BOLT', orgSkills('BOLT'))] }));
    await openDetail('brand-review', 'Org: ACME');
    expect(buttonByText('Turn off in this org')!.disabled).toBe(true);
  });
  it('a draft, the account and this computer have no such button', async () => {
    await mount();
    for (const [name, src] of [['onboarding-guide', undefined], ['pdf-tools', undefined], ['brand-review', 'Personal area']] as const) {
      await openDetail(name, src);
      expect(actions(), name).not.toContain('Turn off in this org');
      click(buttonByText('All skills'));
      await flush();
    }
  });
});

describe('delete a skill waiting to be added', () => {
  it('asks first with the wording about this computer only, and deletes only after the confirm', async () => {
    const data = await mount();
    await openDetail('meeting-notes');
    click(buttonByText('Delete'));
    await flush();
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Delete meeting-notes from this computer?');
    expect(dialog.textContent).toContain('This removes only this computer\'s copy.');
    expect(coa.deletePendingSkill).not.toHaveBeenCalled();
    click(buttonByText('Cancel', dialog));
    await flush();
    expect(coa.deletePendingSkill).not.toHaveBeenCalled();
    click(buttonByText('Delete'));
    await flush();
    click(buttonByText('Delete', document.querySelector('[role="alertdialog"]')!));
    await flush();
    expect(coa.deletePendingSkill).toHaveBeenCalledWith('meeting-notes');
    expect(notify).toHaveBeenCalledWith('Deleted meeting-notes from this computer.');
    expect(data.reload).toHaveBeenCalled();
    expect(host.querySelector('.ds-skills-area')).toBeTruthy();
  });
  it('a refusal stays on the detail and says why', async () => {
    coa.deletePendingSkill.mockResolvedValueOnce({ ok: false, reason: 'symlink' });
    await mount();
    await openDetail('meeting-notes');
    click(buttonByText('Delete'));
    await flush();
    click(buttonByText('Delete', document.querySelector('[role="alertdialog"]')!));
    await flush();
    expect(notify).toHaveBeenCalledWith('This skill contains a link, which is not copied.');
    expect(host.querySelector('.ds-skill')).toBeTruthy();
  });
  it('other sources have no plain Delete button', async () => {
    await mount();
    await openDetail('pdf-tools');
    expect(actions()).not.toContain('Delete');
  });
});
