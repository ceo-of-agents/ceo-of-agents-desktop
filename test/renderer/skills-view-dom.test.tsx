// @vitest-environment jsdom
// The Skills view in a real DOM: the list with its chips and filters, the empty states, the detail sections, the connect dialog
// (tree semantics, apply with a failing org, a name clash), disconnect with Undo and the delete confirmation of a draft.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillsView } from '../../src/renderer/skills/SkillsView';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { AssignedSkill, SkillDetail, SkillView, SkillsAccount } from '../../src/shared/skills-api';
import type { SkillSource } from '../../src/shared/skills';
import type { CoaApi } from '../../src/shared/types';
import { bySource, copyOf, fork, needsCheck, noCheck, orgData, orgSkills, roleSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assigned = (name: string, ref: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => ({
  ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 100, needsTools: [], problems: [],
  origin: { kind: 'personal', provider: 'claude', ref, fingerprint: `sha256:${'0'.repeat(64)}` }, fork: { ...fork, originalChanged: true }, ...patch,
});

const detailOf = (skill: SkillView, body = '# Brand review\n\nCheck the **brand** rules. See [the rules](https://example.com/rules).'): SkillDetail => ({
  skill: skill as SkillDetail['skill'], body, bodyTruncated: false, frontmatter: [{ key: 'name', value: skill.name }, { key: 'description', value: skill.description }],
});

let host: HTMLDivElement;
let root: Root;
let coa: Record<string, ReturnType<typeof vi.fn>>;
let notify: ReturnType<typeof vi.fn>;
let close: ReturnType<typeof vi.fn>;
let createOrg: ReturnType<typeof vi.fn>;

const lists = (): Array<[string, SkillView[]]> => [
  ['personal', [view('personal', 'brand-review', { description: 'Review a draft against the brand rules and the logo.' }), view('personal', 'release-notes')]],
  ['personal-pending', [view('personal-pending', 'meeting-notes')]],
  ['computer', [view('computer', 'pdf-tools', { check: needsCheck, hasScripts: true, files: [{ path: 'SKILL.md', size: 10, isScript: false, binary: false }, { path: 'scripts/run.sh', size: 20, isScript: true, binary: false }] })]],
  ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
  ['org:ACME', [view('org:ACME', 'brand-review', { check: { ...noCheck, status: 'trusted' } })]],
  ['org-draft:ACME', [view('org-draft:ACME', 'onboarding-guide')]],
  ['org:BOLT', []],
];

const acme = (patch: Partial<ReturnType<typeof orgSkills>> = {}): OrgData =>
  orgData('ACME', 'ACME', orgSkills('ACME', {
    roles: [roleSkills('cos', 'Chief of staff'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena', [assigned('brand-review', 'personal/brand-review')])],
    copies: [copyOf('brand-review', 'personal/brand-review', { fork: { ...fork, adapted: true, originalChanged: true } }), copyOf('onboarding-guide', 'personal/onboarding-guide', { location: 'draft', fork: undefined })],
    drafts: ['onboarding-guide'],
    ...patch,
  }));

const makeData = (patch: Partial<SkillsData> & { orgs?: OrgData[]; sources?: SkillSource[]; account?: SkillsAccount | null; lists?: Array<[string, SkillView[]]> } = {}): SkillsData => {
  const orgs = patch.orgs ?? [acme(), orgData('BOLT', 'BOLT', orgSkills('BOLT'))];
  const sources = patch.sources ?? SOURCES;
  const by = patch.bySource ?? bySource(...(patch.lists ?? lists()));
  const items = buildItems(sources, by, orgs);
  return {
    sources, bySource: by, orgs, items, attention: attentionCount(items), account: patch.account === undefined ? { ok: true, email: 'me@example.com', orgName: 'ACME' } : patch.account,
    reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn(),
  };
};

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const mount = async (data: SkillsData = makeData()) => {
  act(() => root.render(<SkillsView open data={data} onClose={close as never} onNotify={notify as never} onCreateOrg={createOrg as never} />));
  await flush();
  return data;
};
const rowOf = (name: string, source?: string) => Array.from(host.querySelectorAll<HTMLElement>('.ds-skills-row:not([inert])')).find((r) => r.querySelector('.ds-skills-row__name')?.textContent === name && (!source || r.textContent?.includes(source)))!;
const rowNames = () => Array.from(host.querySelectorAll('.ds-skills-row:not([inert]) .ds-skills-row__name')).map((e) => e.textContent);
const text = () => host.textContent ?? '';
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
};
const buttonByText = (t: string, within: ParentNode = document) => Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === t);
const typeInto = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const checkboxOf = (label: string) => Array.from(host.querySelectorAll<HTMLLabelElement>('label.ds-checkbox')).find((l) => l.textContent?.includes(label))!.querySelector<HTMLInputElement>('input')!;
const sectionOf = (heading: string): HTMLElement | null => Array.from(host.querySelectorAll<HTMLElement>('section.ds-skill__section')).find((s) => s.querySelector('h2')?.textContent === heading) ?? null;
/** The line "Copy in <org>" under a skill's row. */
const lineOf = (name: string, title: string) => Array.from(rowOf(name).querySelectorAll<HTMLElement>('.ds-skills-copy')).find((l) => l.querySelector('.ds-skills-copy__title')?.textContent === title)!;
const openCopy = async (name: string, org: string) => {
  click(lineOf(name, `Copy in ${org}`).querySelector('.ds-skills-copy__main'));
  await flush();
};
const openDetail = async (name: string, source?: string) => {
  click(rowOf(name, source).querySelector('.ds-skills-row__main'));
  await flush();
};

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  // Reduced motion: the design system's lists and dialogs then add and remove their rows and panes at once.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  Element.prototype.scrollIntoView = vi.fn();
  (globalThis as { CSS?: unknown }).CSS = { escape: (s: string) => s.replace(/[|"\\]/g, '\\$&') };
  notify = vi.fn();
  close = vi.fn();
  createOrg = vi.fn();
  coa = {
    getSkill: vi.fn(async (sourceId: string, name: string) => detailOf(view(sourceId, name))),
    readSkillFile: vi.fn(async (_s: string, _n: string, relPath: string) => ({ ok: true, path: relPath, size: 20, binary: false, text: 'echo hi', truncated: false, file: { path: relPath, size: 20, isScript: true, binary: false } })),
    disconnectSkill: vi.fn(async () => ({ ok: true, ref: 'org/brand-review', removed: true, movedToDraft: 'brand-review', draftExists: false, agentFile: 'updated' })),
    connectSkill: vi.fn(async () => ({ ok: true, ref: 'org/brand-review', name: 'brand-review', createdCopy: false, reusedCopy: true, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'updated' })),
    addDraftToOrg: vi.fn(async () => ({ ok: true })),
    deleteDraftFromOrg: vi.fn(async () => ({ ok: true })),
    applySkillConnections: vi.fn(async () => []),
    openExternal: vi.fn(async () => undefined),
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

describe('the list', () => {
  it('shows every skill of every source with its source chip, check chip, fork markers and connections', async () => {
    await mount();
    expect(rowNames()).toHaveLength(6);
    expect(text()).toContain('6 skills');
    const personal = rowOf('brand-review', 'Personal area');
    expect(personal.textContent).toContain('Personal area (your account)');
    expect(personal.textContent).toContain('Yours');
    // the department is on the line of the copy it uses, not on the skill's row
    expect(personal.querySelector('.ds-skills-row__head .ds-avatar, .skills-stack')).toBeNull();
    expect(personal.querySelector('.ds-skills-row__aside button')?.textContent).toBe('Connect');
    const copy = lineOf('brand-review', 'Copy in ACME');
    expect(copy.querySelector('button')?.getAttribute('aria-label')).toBeNull();
    expect(copy.querySelector('button')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Copy in ACME The original changed Adapted by this org used by Lena');
    expect(copy.querySelectorAll('.ds-skills-copy__user')).toHaveLength(1);
    const pdf = rowOf('pdf-tools');
    expect(pdf.textContent).toContain('Needs a check');
    expect(pdf.textContent).toContain('Not connected');
    // a skill that needs a check offers "Check first" in place of Connect
    const blockedConnect = pdf.querySelector<HTMLButtonElement>('.ds-skills-row__aside button');
    expect(blockedConnect?.textContent).toBe('Check first');
    expect(blockedConnect?.disabled).toBe(false);
    expect(blockedConnect?.getAttribute('aria-label')).toBe('Check pdf-tools first');
    expect(rowOf('intake').textContent).toContain('Provider');
    expect(rowOf('onboarding-guide').textContent).toContain('Draft in ACME');
    expect(rowOf('onboarding-guide').querySelector('.ds-skills-row__aside button')).toBeNull(); // a draft is added to its org first
    expect(text()).not.toContain('bucket');
  });
  it('the account line names the account and says the personal area follows it; it is hidden for other sign-ins, with the plain reason', async () => {
    await mount();
    expect(host.querySelector('.ds-skills-area__account')?.textContent).toBe('Personal area: your Claude account me@example.com, ACME');
    expect(text()).toContain('Your personal skills follow this account.');
    act(() => root.unmount());
    root = createRoot(host);
    await mount(makeData({ account: { ok: false, reason: 'api-key' } }));
    expect(host.querySelector('.ds-skills-area__account')).toBeNull();
    expect(text()).toContain('this computer signs in with an API key');
  });
  it('rows are in a list, the name is the way in, and Enter or a click opens the detail', async () => {
    await mount();
    expect(host.querySelector('ul.ds-skills-list[aria-label="Skills"]')).toBeTruthy();
    expect(host.querySelectorAll('.ds-skills-row:not([inert])').length).toBe(6);
    click(rowOf('release-notes').querySelector('.ds-skills-row__main'));
    await flush();
    expect(host.querySelector('.ds-skill__title')?.textContent).toBe('release-notes');
  });
  it('filters, search and sort combine', async () => {
    await mount();
    click(checkboxOf('This computer'));
    expect(rowNames()).toEqual(['pdf-tools']);
    expect(text()).toContain('1 skill');
    click(checkboxOf('This computer'));
    typeInto(host.querySelector<HTMLInputElement>('input[type="search"]')!, 'logo');
    expect(rowNames()).toEqual(['brand-review']);
    typeInto(host.querySelector<HTMLInputElement>('input[type="search"]')!, '');
    click(host.querySelector<HTMLInputElement>('input[name="connected"][type="radio"]:nth-of-type(1)') ?? null);
    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[name="connected"]'));
    click(radios[1]); // connected somewhere
    expect(rowNames()).toEqual(['brand-review']);
    click(radios[2]); // not connected yet
    expect(rowNames()).not.toContain('onboarding-guide');
    expect(rowNames()).toContain('release-notes');
    click(radios[0]);
    click(checkboxOf('Needs a check, the original changed or has a problem'));
    expect(rowNames().sort()).toEqual(['brand-review', 'pdf-tools']); // the skill whose copy's original changed, and the skill that needs a check
    const select = host.querySelector<HTMLSelectElement>('.ds-skills-area__toolbar select')!;
    act(() => {
      select.value = 'connected';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(rowNames()[0]).toBe('brand-review');
  });
  it('the filter column has a count per source, a "Connected in" group per org, and Clear filters only while a filter is set', async () => {
    await mount();
    expect(checkboxOf('This computer').closest('.ds-skills-area__option')?.querySelector('.ds-skills-area__count')?.textContent).toBe('1');
    expect(checkboxOf('ACME').closest('.ds-skills-area__option')?.querySelector('.ds-skills-area__count')?.textContent).toBe('2');
    click(checkboxOf('This computer'));
    expect(rowNames()).toHaveLength(1);
    click(buttonByText('Clear filters'));
    expect(rowNames()).toHaveLength(6);
    // the "Connected in" group lists each org with its roles as child checkboxes
    const group = Array.from(host.querySelectorAll('fieldset.ds-skills-area__group')).find((g) => g.querySelector('legend')?.textContent === 'Connected in')!;
    expect(group.textContent).toContain('Lena');
    expect(group.querySelectorAll('.ds-skills-area__option.is-child').length).toBeGreaterThan(0);
    click(Array.from(group.querySelectorAll<HTMLInputElement>('input')).find((i) => i.closest('label')?.textContent === 'Lena'));
    expect(rowNames()).toEqual(['brand-review']);
  });
  it('empty states: no match, every skill connected, empty personal area, a source that could not be read', async () => {
    await mount();
    typeInto(host.querySelector<HTMLInputElement>('input[type="search"]')!, 'zzz');
    expect(text()).toContain('No skill matches. Try other words or clear the filters.');
    click(buttonByText('Clear filters'));
    expect(rowNames()).toHaveLength(6);

    act(() => root.unmount());
    root = createRoot(host);
    await mount(makeData({ lists: [['personal', [view('personal', 'a')]], ['org:ACME', []]], orgs: [acme({ roles: [roleSkills('cos', 'Chief of staff', [assigned('a', 'personal/a')])] })], sources: [SOURCES[0], SOURCES[4]] }));
    click(Array.from(host.querySelectorAll<HTMLInputElement>('input[name="connected"]'))[2]);
    expect(text()).toContain('Every skill here is connected somewhere.');

    act(() => root.unmount());
    root = createRoot(host);
    await mount(makeData({ lists: [['personal', []], ['personal-pending', []], ['computer', [view('computer', 'x')]]], sources: SOURCES.slice(0, 3), orgs: [] }));
    expect(text()).toContain('Your personal area is empty.');
    expect(text()).toContain('Skills you add on your account page appear here after the next sync.');
    // the empty personal area offers the two imports
    expect(host.querySelector('.ds-banner--neutral')?.textContent).toContain('Import from a folder…');
    expect(host.querySelector('.ds-banner--neutral')?.textContent).toContain('Import from a link…');
  });
  it('a source that fails shows a plate with Try again; the others still show', async () => {
    const data = makeData({ bySource: { ...bySource(...lists()), computer: { sourceId: 'computer', skills: [], error: 'unreadable' } } });
    await mount(data);
    expect(text()).toContain('Could not read This computer: the folder could not be read.');
    expect(rowNames()).toContain('brand-review');
    click(buttonByText('Try again'));
    expect(data.reloadSource).toHaveBeenCalledWith('computer');
  });
  it('while a source is still loading no row is drawn (rows never appear above others later); the loading view shows instead', async () => {
    const by = bySource(...lists());
    delete (by as Record<string, unknown>).computer;
    await mount(makeData({ bySource: by }));
    expect(rowNames()).toEqual([]);
    expect(host.querySelector('.ds-loading, [aria-busy="true"]')).toBeTruthy();
  });
  it('the first render with data is already in the final order (name sort), with no change after it', async () => {
    await mount();
    const first = rowNames();
    expect(first.length).toBeGreaterThan(3);
    expect(first).toEqual([...first].sort((a, b) => String(a).localeCompare(String(b))));
    await flush();
    expect(rowNames()).toEqual(first);
  });
  it('the Add skill menu: the two imports, writing a new skill, the draft request and the account page', async () => {
    await mount();
    click(buttonByText('Add skill'));
    await flush();
    const items = Array.from(document.querySelectorAll('[role="menuitem"]')).map((e) => e.textContent?.trim());
    expect(items).toEqual(['Import from a folder…', 'Import from a link…', 'Write a new skill…', 'Ask a chief of staff to draft one…', 'Open your account page']);
    click(document.querySelectorAll('[role="menuitem"]')[4]);
    expect(coa.openExternal).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/claude\.ai\//));
  });
  it('asking a chief of staff for a draft sends one message to that org and writes nothing', async () => {
    await mount();
    click(buttonByText('Add skill'));
    await flush();
    click(document.querySelectorAll('[role="menuitem"]')[3]);
    await flush();
    typeInto(document.querySelector<HTMLTextAreaElement>('textarea')!, 'How we review a pull request');
    click(buttonByText('Send'));
    await flush();
    expect(coa.send).toHaveBeenCalledTimes(1);
    expect(coa.send.mock.calls[0].slice(0, 2)).toEqual(['ACME', 'cos']);
    expect(coa.send.mock.calls[0][2]).toContain('How we review a pull request');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('Sent to Ada in ACME'));
  });

  it('the search input and its icon are both inside the search field box', async () => {
    await mount();
    const field = host.querySelector('input[type="search"]')!.closest('.ds-search');
    expect(field?.querySelector('.ds-search__icon')).toBeTruthy();
  });

  it('Back leaves the view; Escape leaves it; "/" focuses the search field', async () => {
    await mount();
    click(buttonByText('Back to app'));
    expect(close).toHaveBeenCalledTimes(1);
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(input);
    act(() => {
      input.blur();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe('the detail', () => {
  it('a skill opened from the org view goes back to the org view (Back and Escape close the view); from the list it says "All skills"', async () => {
    const data = makeData();
    const key = data.items.find((i) => i.skill.name === 'brand-review')!.key;
    act(() => root.render(<SkillsView open data={data} target={{ nonce: 1, key }} originOrgName="Acme" onClose={close as never} onNotify={notify as never} onCreateOrg={createOrg as never} />));
    await flush();
    expect(buttonByText('All skills')).toBeUndefined();
    expect(buttonByText('Back to app')).toBeUndefined();
    click(buttonByText('Back to Acme'));
    expect(close).toHaveBeenCalledTimes(1);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(close).toHaveBeenCalledTimes(2);
  });
  it('has the sections of the spec in order, and "All skills" keeps filters and search', async () => {
    await mount(makeData({ orgs: [acme(), orgData('BOLT', 'BOLT', orgSkills('BOLT'))] }));
    typeInto(host.querySelector<HTMLInputElement>('input[type="search"]')!, 'brand');
    click(checkboxOf('Personal area'));
    await openDetail('brand-review', 'Personal area');
    const heads = Array.from(host.querySelectorAll('.ds-skill__h2')).map((h) => h.textContent);
    expect(heads).toEqual(expect.arrayContaining(['When it is used', 'Connected to', 'Content', 'Files', 'About']));
    expect(heads.indexOf('When it is used')).toBeLessThan(heads.indexOf('Connected to'));
    expect(heads.indexOf('Connected to')).toBeLessThan(heads.indexOf('Content'));
    expect(heads.indexOf('Content')).toBeLessThan(heads.indexOf('Files'));
    expect(heads.indexOf('Files')).toBeLessThan(heads.indexOf('About'));
    expect(host.querySelector('.skills-conn')?.textContent).toContain('Lena');
    expect(host.querySelector('.skills-conn')?.textContent).toContain('Has an older version'); // the copy's state, under its original
    expect(text()).toContain('In your account'); // never the bucket path
    click(buttonByText('All skills'));
    expect(host.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('brand');
    expect(checkboxOf('Personal area').checked).toBe(true);
    expect(rowNames()).toEqual(['brand-review']);
  });
  it('an org copy shows its origin and fork state', async () => {
    await mount();
    await openCopy('brand-review', 'ACME');
    expect(text()).toContain('Copied from Personal area on 1 December 2026');
    expect(text()).toContain('The original changed');
    expect(text()).toContain('Adapted by this org');
    expect(buttonByText('Compare with the original')).toBeUndefined(); // the difference view comes in a later change
  });
  it('shows the content as markdown, "Show as text" switches to monospace text, links ask before they open', async () => {
    await mount();
    await openDetail('brand-review', 'Personal area');
    expect(host.querySelector('.skills-md strong')?.textContent).toBe('brand');
    expect(host.querySelector('dl.ds-skill__facts.is-boxed')?.textContent).toContain('brand-review');
    click(host.querySelector('.skills-md a'));
    await flush();
    expect(coa.openExternal).not.toHaveBeenCalled();
    expect(document.querySelector('.ds-dialog')?.textContent).toContain('https://example.com/rules');
    click(buttonByText('Open link'));
    expect(coa.openExternal).toHaveBeenCalledWith('https://example.com/rules');
    click(buttonByText('Show as text'));
    expect(host.querySelector('pre.ds-skill__code')?.textContent).toContain('# Brand review');
  });
  it('files: the tree marks scripts, a selected file is shown as read-only text', async () => {
    await mount();
    await openDetail('pdf-tools');
    const tree = host.querySelector('[role="tree"][aria-label="Files"]')!;
    expect(tree.textContent).toContain('Script');
    click(Array.from(tree.querySelectorAll<HTMLButtonElement>('button.ds-tree__row')).find((b) => b.textContent?.includes('run.sh')));
    await flush();
    expect(coa.readSkillFile).toHaveBeenCalledWith('computer', 'pdf-tools', 'scripts/run.sh');
    expect(host.querySelector('.ds-skill__fileview pre')?.textContent).toBe('echo hi');
    expect(host.querySelector('.ds-skill__fileview textarea')).toBeNull();
  });
  it('check: a skill that needs one shows why, the plain line about the account and the Run check button', async () => {
    await mount();
    await openDetail('pdf-tools');
    const section = host.querySelector('#skill-check')!;
    expect(host.querySelector('.ds-skill__chips')?.textContent).toContain('Needs a check');
    expect(section.textContent).toContain('scripts/convert.sh'.slice(0, 0) + 'It has scripts');
    expect(section.textContent).toContain('The check reads the skill with your account. It does not run it.');
    expect(buttonByText('Run check', section)).toBeTruthy();
    expect(buttonByText('Allow anyway', section)).toBeUndefined();
    const connect = host.querySelector<HTMLButtonElement>('.ds-skill__actions button[aria-label="Connect pdf-tools. Run the check first"]');
    expect(connect?.textContent).toBe('Connect'); // a blocked skill keeps Connect, disabled and not filled
    expect(connect?.disabled).toBe(true);
    expect(connect?.classList.contains('ds-button--primary')).toBe(false);    expect(Array.from(host.querySelectorAll('.ds-skill .ds-button--primary')).map((b) => b.textContent)).toEqual(['Run check']); // one filled button
  });
  it('check: a stored record shows the status, date, who checked, the summary and the findings', async () => {
    const checked = view('computer', 'pdf-tools', {
      check: { status: 'failed', reasons: needsCheck.reasons, blocks: true, record: { status: 'failed', date: '2026-12-05T10:00:00Z', by: 'app-check', fingerprint: 'x', summary: 'It converts files with a script.', findings: ['The script writes outside its folder.'] } },
    });
    await mount(makeData({ lists: [['computer', [checked]]], sources: SOURCES.slice(2, 3) }));
    await openDetail('pdf-tools');
    const section = host.querySelector('#skill-check')!;
    expect(host.querySelector('.ds-skill__chips')?.textContent).toContain('Check found problems');
    expect(section.textContent).toContain('Checked by the app on 2026-12-05.');
    expect(section.textContent).toContain('It converts files with a script.');
    expect(section.textContent).toContain('The script writes outside its folder.');
  });
  it('"Check first" on a skill that needs a check opens no connect dialog but its detail, at the Check section', async () => {
    await mount();
    click(rowOf('pdf-tools').querySelector('.ds-skills-row__aside button'));
    await flush();
    expect(document.querySelector('.ds-connect')).toBeNull(); // no dialog for a skill that is blocked
    expect(host.querySelector('.ds-skill')).toBeTruthy();
    expect(host.querySelector('#skill-check')).toBeTruthy();
  });
  it('needs tools is a warning with a request to the chief of staff, never a block', async () => {
    const org = acme({ roles: [roleSkills('cos', 'Chief of staff'), roleSkills('design-brand', 'Lena', [assigned('brand-review', 'personal/brand-review', { needsTools: ['Bash'] })])] });
    await mount(makeData({ orgs: [org] }));
    await openDetail('brand-review', 'Personal area');
    const section = sectionOf('Needs tools')!;
    expect(section.textContent).toContain('This skill needs Bash, which Lena in ACME does not have. It will stop at the step that uses it.');
    expect(host.querySelector('.ds-skill__actions .ds-button--primary')?.textContent).toBe('Connect'); // connecting stays possible
    click(buttonByText('Ask for these tools', section));
    await flush();
    expect(coa.send).toHaveBeenCalledTimes(1);
    expect(coa.send.mock.calls[0].slice(0, 2)).toEqual(['ACME', 'cos']);
    expect(coa.send.mock.calls[0][2]).toContain('`Bash`');
    expect(coa.send.mock.calls[0][2]).toContain('`lena`');
  });
  it('suggestions show their reason, are one click, and nothing is connected before the click', async () => {
    await mount();
    await openDetail('meeting-notes', 'Waiting');
    expect(coa.connectSkill).not.toHaveBeenCalled();
    const brand = [sectionOf('Suggested for')].filter(Boolean);
    expect(brand.length).toBe(0); // a generic skill gets no suggestion
    click(buttonByText('All skills'));
    await openDetail('brand-review', 'Personal area');
    const sug = sectionOf('Suggested for');
    expect(sug?.textContent).toMatch(/Suggested: mentions/);
    expect(coa.connectSkill).not.toHaveBeenCalled();
    click(sug!.querySelector('button'));
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledTimes(1);
    expect(coa.connectSkill.mock.calls[0][0]).toMatchObject({ sourceId: 'personal', name: 'brand-review' });
    expect(notify.mock.calls[0][0]).toMatch(/^Connected brand-review to /);
    expect(notify.mock.calls[0][1]).toMatchObject({ label: 'Undo' });
  });
  it('Disconnect is one click with no confirm and an Undo; the last disconnect says the copy was kept as a draft; Undo puts it back', async () => {
    await mount();
    await openCopy('brand-review', 'ACME');
    click(host.querySelector('button[aria-label="Disconnect from Lena in ACME"]'));
    await flush();
    expect(document.querySelector('.ds-dialog')).toBeNull(); // no confirm
    expect(coa.disconnectSkill).toHaveBeenCalledWith({ orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' });
    expect(notify).toHaveBeenCalledTimes(1);
    const [msg, undo] = notify.mock.calls[0];
    expect(msg).toBe('No one in ACME uses brand-review now. It was kept as a draft.');
    expect(undo.label).toBe('Undo');
    undo.run();
    await flush();
    expect(coa.addDraftToOrg).toHaveBeenCalledWith('ACME', 'brand-review');
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'ACME', roleId: 'design-brand', sourceId: 'org:ACME', name: 'brand-review' });
  });
  it('when other roles still use the copy, the toast names the role and Undo only connects again', async () => {
    coa.disconnectSkill.mockResolvedValueOnce({ ok: true, ref: 'org/brand-review', removed: true, movedToDraft: null, draftExists: false, agentFile: 'updated' });
    await mount();
    await openCopy('brand-review', 'ACME');
    click(host.querySelector('button[aria-label="Disconnect from Lena in ACME"]'));
    await flush();
    expect(notify.mock.calls[0][0]).toBe('Disconnected brand-review from Lena in ACME.');
    notify.mock.calls[0][1].run();
    await flush();
    expect(coa.addDraftToOrg).not.toHaveBeenCalled();
    expect(coa.connectSkill).toHaveBeenCalledTimes(1);
  });
  it('a draft: Add to this org, and Delete from this org asks first and removes only after the confirm', async () => {
    await mount();
    await openDetail('onboarding-guide');
    expect(buttonByText('Add to this org')).toBeTruthy();
    click(buttonByText('Delete from this org'));
    await flush();
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Delete the copy of onboarding-guide from this org?');
    expect(coa.deleteDraftFromOrg).not.toHaveBeenCalled();
    click(buttonByText('Cancel', dialog));
    await flush();
    expect(coa.deleteDraftFromOrg).not.toHaveBeenCalled();
    click(buttonByText('Delete from this org'));
    await flush();
    click(buttonByText('Delete from this org', document.querySelector('[role="alertdialog"]')!));
    await flush();
    expect(coa.deleteDraftFromOrg).toHaveBeenCalledWith('ACME', 'onboarding-guide');
    expect(notify).toHaveBeenCalledWith('Deleted the copy of onboarding-guide from ACME.');
  });
  it('Add to this org moves the draft and returns to the list', async () => {
    await mount();
    await openDetail('onboarding-guide');
    click(buttonByText('Add to this org'));
    await flush();
    expect(coa.addDraftToOrg).toHaveBeenCalledWith('ACME', 'onboarding-guide');
    expect(host.querySelector('.ds-skills-area')).toBeTruthy();
  });
  it('the actions of an org skill keep their order: Edit first, then Connect as the one filled button', async () => {
    await mount();
    await openCopy('brand-review', 'ACME');
    const labels = Array.from(host.querySelectorAll('.ds-skill__actions button')).map((b) => b.textContent);
    expect(labels.slice(0, 2)).toEqual(['Edit', 'Connect']);
    expect(host.querySelector('.ds-skill__actions .ds-button--primary')?.textContent).toBe('Connect');
    expect(host.querySelectorAll('.ds-skill__actions .ds-button--primary')).toHaveLength(1);
  });
  it('each role of the "Connected in" filter has "Open <role>\'s skills", the way to its panel', async () => {
    const onOpenRole = vi.fn();
    act(() => root.render(<SkillsView open data={makeData()} onClose={close as never} onNotify={notify as never} onCreateOrg={createOrg as never} onOpenRole={onOpenRole} />));
    await flush();
    click(host.querySelector('button[aria-label="Open Lena\'s skills"]'));
    expect(onOpenRole).toHaveBeenCalledWith('ACME', 'design-brand');
    click(host.querySelector('button[aria-label="Open the chief of staff\'s skills"]'));
    expect(onOpenRole).toHaveBeenLastCalledWith('ACME', 'cos');
  });
  it('the sort select is only on the list: Discover has no sort', async () => {
    await mount();
    expect(host.querySelector('.skills-view')?.getAttribute('data-tab')).toBe('list');
    expect(host.querySelector('.ds-skills-area__toolbar select')).toBeTruthy();
    coa.getDiscover = vi.fn(() => new Promise(() => undefined)); // the catalog never answers: only the tab is looked at
    click(Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]')).find((tab) => tab.textContent === 'Discover'));
    await flush();
    expect(host.querySelector('.skills-view')?.getAttribute('data-tab')).toBe('discover'); // the stylesheet hides the select for this tab
  });
  it('problems show as a plate; an org skill can ask the chief of staff to fix it', async () => {
    await mount(makeData({ lists: [['org:ACME', [view('org:ACME', 'bad', { problems: ['missingDescription'], check: { ...noCheck, status: 'trusted' } })]]], sources: SOURCES.slice(4, 5), orgs: [acme()] }));
    expect(rowOf('bad').textContent).toContain('Has a problem');
    // a skill with a problem keeps its Connect, disabled, as before (it is not hidden)
    const connect = rowOf('bad').querySelector<HTMLButtonElement>('.ds-skills-row__aside button');
    expect(connect?.textContent).toBe('Connect');
    expect(connect?.disabled).toBe(true);
    click(connect);
    expect(document.querySelector('.ds-dialog')).toBeNull();
    await openDetail('bad');
    expect(host.querySelector('.ds-banner--warning')?.textContent).toContain('SKILL.md has no description.');
    click(buttonByText('Ask the chief of staff to fix'));
    await flush();
    expect(coa.send.mock.calls[0].slice(0, 2)).toEqual(['ACME', 'cos']);
  });
});

describe('the connect dialog', () => {
  const openDialog = async (name = 'brand-review', source = 'Personal area') => {
    click(rowOf(name, source).querySelector('.ds-skills-row__aside button'));
    await flush();
  };
  const tree = () => document.querySelector('[role="tree"]')!;
  const itemOf = (label: string, nth = 0) => Array.from(tree().querySelectorAll<HTMLElement>('[role="treeitem"]')).filter((e) => e.querySelector('.ds-tree__name')?.textContent === label)[nth]!;

  it('is a tree with a tri-state org row, the current connections ticked, texts for every suffix and nothing pre-ticked', async () => {
    await mount();
    await openDialog();
    expect(document.querySelector('.ds-dialog__title')?.textContent).toBe('Connect brand-review');
    expect(tree().getAttribute('role')).toBe('tree');
    expect(itemOf('ACME').getAttribute('aria-checked')).toBe('mixed'); // Lena only
    expect(itemOf('Lena').getAttribute('aria-checked')).toBe('true');
    expect(itemOf('Max').getAttribute('aria-checked')).toBe('false');
    expect(itemOf('Lena').textContent).toContain('Connected');
    expect(itemOf('ACME').textContent).toContain('Has an adapted copy');
    expect(itemOf('BOLT').getAttribute('aria-checked')).toBe('false');
    expect(document.querySelector('.ds-connect__intro')?.textContent).toContain('Choose who gets this skill. Each org gets its own copy, which it can adapt.');
    expect(document.querySelector('.ds-connect__note')?.textContent).toContain("Saved in each org's folder. Each chief of staff sends it with the next changes. Applies to new chats.");
    expect(buttonByText('Apply')!.disabled).toBe(true); // nothing changed
    expect(document.querySelector('.ds-connect__summary')?.textContent).toBe('No changes yet');
  });
  it('a suggestion is shown as text and is not ticked', async () => {
    await mount();
    await openDialog();
    expect(itemOf('Lena').getAttribute('aria-checked')).toBe('true');
    const sugg = Array.from(tree().querySelectorAll('.skills-note.outline')).map((e) => e.textContent);
    expect(sugg.every((s) => s?.startsWith('Suggested: mentions'))).toBe(true);
    for (const row of Array.from(tree().querySelectorAll<HTMLElement>('.skills-tree-row.role'))) {
      if (row.querySelector('.skills-note.outline')) expect(row.getAttribute('aria-checked')).toBe('false');
    }
  });
  it('ticking roles and orgs updates the tri-state, the summary and Apply', async () => {
    await mount();
    await openDialog();
    click(itemOf('BOLT'));
    expect(itemOf('BOLT').getAttribute('aria-checked')).toBe('true');
    expect(itemOf('Chief of staff', 1).getAttribute('aria-checked')).toBe('true');
    click(itemOf('Lena')); // disconnect
    expect(document.querySelector('.ds-connect__summary')?.textContent).toBe('Connect to 3, disconnect from 1');
    expect(buttonByText('Apply')!.disabled).toBe(false);
    click(itemOf('BOLT')); // all off again
    expect(document.querySelector('.ds-connect__summary')?.textContent).toBe('Disconnect from 1');
  });
  it('the keyboard works: arrows move, Space ticks, Right and Left open and close an org', async () => {
    await mount();
    await openDialog();
    const press = (el: Element, key: string) => act(() => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    const ada = itemOf('Chief of staff');
    act(() => ada.focus());
    press(ada, ' ');
    expect(itemOf('Chief of staff').getAttribute('aria-checked')).toBe('true');
    press(itemOf('Chief of staff'), 'ArrowLeft'); // role: to its org row
    await flush();
    const acmeRow = itemOf('ACME');
    expect(acmeRow.getAttribute('aria-expanded')).toBe('true');
    press(acmeRow, 'ArrowLeft');
    expect(itemOf('ACME').getAttribute('aria-expanded')).toBe('false');
    expect(tree().querySelectorAll('.ds-tree__name').length).toBe(5); // ACME is closed: its three roles are gone
    press(itemOf('ACME'), 'ArrowRight');
    expect(tree().querySelectorAll('.ds-tree__name').length).toBe(8);
    expect(itemOf('ACME').getAttribute('tabindex')).toBeDefined();
  });
  it('a closed org is disabled with its reason; a full role cannot be ticked', async () => {
    const closed = orgData('BOLT', 'BOLT', orgSkills('BOLT', { closed: true }));
    const full = acme({ roles: [roleSkills('cos', 'Chief of staff'), roleSkills('engineering', 'Max', [], { full: true }), roleSkills('design-brand', 'Lena', [assigned('brand-review', 'personal/brand-review')])] });
    await mount(makeData({ orgs: [full, closed] }));
    await openDialog();
    expect(itemOf('BOLT').getAttribute('aria-disabled')).toBe('true');
    expect(itemOf('BOLT').textContent).toContain('Closed org');
    click(itemOf('Chief of staff'));
    click(itemOf('BOLT'));
    expect(itemOf('Chief of staff').getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('.ds-connect__summary')?.textContent).toBe('Connect to 1');
    expect(itemOf('Max').getAttribute('aria-disabled')).toBe('true');
    expect(itemOf('Max').textContent).toContain('Full (32 of 32)');
    click(itemOf('Max'));
    expect(itemOf('Max').getAttribute('aria-checked')).toBe('false');
  });
  it('Apply sends one plan per org; a failing org keeps the dialog open with its reason and the other stays applied', async () => {
    coa.applySkillConnections
      .mockResolvedValueOnce([
        { orgId: 'ACME', ok: true, disconnected: [], connected: [{ roleId: 'engineering', sourceId: 'personal', name: 'brand-review', result: { ok: true, ref: 'org/brand-review', name: 'brand-review', createdCopy: false, reusedCopy: true, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'updated' } }] },
        { orgId: 'BOLT', ok: false, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: false, reason: 'writeFailed' } }] },
      ])
      .mockResolvedValueOnce([{ orgId: 'BOLT', ok: true, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: true, ref: 'org/brand-review', name: 'brand-review', createdCopy: true, reusedCopy: false, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'none' } }] }]);
    const data = await mount();
    await openDialog();
    click(itemOf('Max')); // ACME: engineering
    click(itemOf('BOLT')); // BOLT: every role, trimmed to one below
    click(itemOf('Max', 1));
    click(itemOf('Lena', 1));
    click(buttonByText('Apply'));
    await flush();
    const plan = coa.applySkillConnections.mock.calls[0][0];
    expect(plan.map((p: { orgId: string }) => p.orgId)).toEqual(['ACME', 'BOLT']);
    expect(plan[0]).toEqual({ orgId: 'ACME', disconnect: [], connect: [{ roleId: 'engineering', sourceId: 'personal', name: 'brand-review' }] });
    expect(plan[1].connect).toEqual([{ roleId: 'cos', sourceId: 'personal', name: 'brand-review' }]);
    // the dialog stays open on the org that failed, and a plate in the dialog says why, with Try again (no toast)
    expect(document.querySelector('.ds-dialog')).toBeTruthy();
    expect(document.querySelector('.ds-connect [role="alert"]')?.textContent).toContain('Could not save in BOLT: The change could not be saved in the org folder.');
    expect(buttonByText('Try again', document.querySelector('.ds-connect')!)).toBeTruthy();
    expect(notify).not.toHaveBeenCalledWith('Could not save in BOLT: The change could not be saved in the org folder.');
    expect(notify).not.toHaveBeenCalledWith('Saved in the org folder. Your chief of staff sends it with your next changes.');
    expect(data.reloadOrg).toHaveBeenCalledWith('ACME');
    // ACME is now the baseline: the summary counts only BOLT
    expect(document.querySelector('.ds-connect__summary')?.textContent).toBe('Connect to 1');
    click(buttonByText('Apply'));
    await flush();
    const retry = coa.applySkillConnections.mock.calls[1][0];
    expect(retry.map((p: { orgId: string }) => p.orgId)).toEqual(['BOLT']);
    expect(notify).toHaveBeenCalledWith('Saved in the org folder. Your chief of staff sends it with your next changes.');
  });
  it('a name clash asks "Use the org\'s skill" or a copy under the suggested name', async () => {
    coa.applySkillConnections.mockResolvedValueOnce([{ orgId: 'BOLT', ok: false, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: false, reason: 'clash', name: 'brand-review', suggestedName: 'brand-review-2' } }] }]);
    await mount();
    await openDialog();
    click(itemOf('BOLT'));
    click(itemOf('Max') ?? null);
    // keep one role: Ada in BOLT
    await flush();
    const boltRoles = Array.from(tree().querySelectorAll<HTMLElement>('[role="treeitem"]'));
    expect(boltRoles.length).toBeGreaterThan(0);
    click(buttonByText('Apply'));
    await flush();
    const prompt = document.querySelector('.ds-connect')!;
    expect(prompt.textContent).toContain('This org already has a skill called brand-review. Use the org\'s skill, or copy this one as brand-review-2?');
    click(buttonByText('Copy as brand-review-2', prompt));
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'BOLT', roleId: 'cos', sourceId: 'personal', name: 'brand-review', targetName: 'brand-review-2' });
  });
  it('the name of a copy can be edited in the plate before it is sent; a bad name is refused under the field', async () => {
    coa.applySkillConnections.mockResolvedValueOnce([{ orgId: 'BOLT', ok: false, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: false, reason: 'clash', name: 'brand-review', suggestedName: 'brand-review-2' } }] }]);
    await mount();
    await openDialog();
    click(itemOf('BOLT'));
    click(buttonByText('Apply'));
    await flush();
    const nameLabel = Array.from(document.querySelectorAll<HTMLLabelElement>('.ds-connect label')).find((l) => l.textContent?.trim() === 'New name')!;
    const input = document.getElementById(nameLabel.htmlFor) as HTMLInputElement;
    expect(input.value).toBe('brand-review-2');
    typeInto(input, 'Not A Name');
    click(buttonByText('Copy as Not A Name'));
    await flush();
    expect(document.querySelector('.ds-connect')?.textContent).toContain('This is not a valid skill name.');
    expect(coa.connectSkill).not.toHaveBeenCalled();
    typeInto(input, 'brand-review-mine');
    click(buttonByText('Copy as brand-review-mine'));
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'BOLT', roleId: 'cos', sourceId: 'personal', name: 'brand-review', targetName: 'brand-review-mine' });
  });
  it('a copy over 5 MB asks in the dialog and Continue sends it again with the confirmation', async () => {
    coa.applySkillConnections
      .mockResolvedValueOnce([{ orgId: 'BOLT', ok: false, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: false, reason: 'large', bytes: 6 * 1024 * 1024 } }] }])
      .mockResolvedValueOnce([{ orgId: 'BOLT', ok: true, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: true, ref: 'org/brand-review', name: 'brand-review', createdCopy: true, reusedCopy: false, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'none' } }] }]);
    await mount();
    await openDialog();
    click(itemOf('BOLT'));
    click(buttonByText('Apply'));
    await flush();
    const dialog = document.querySelector('.ds-connect')!;
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('The org folder keeps it twice');
    expect(notify).not.toHaveBeenCalled();
    click(buttonByText('Continue', dialog));
    await flush();
    expect(coa.applySkillConnections.mock.calls[1][0][0].connect[0].confirmLarge).toBe(true);
  });
  it('"Use the org\'s skill" connects the org\'s own skill of that name', async () => {
    coa.applySkillConnections.mockResolvedValueOnce([{ orgId: 'BOLT', ok: false, disconnected: [], connected: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review', result: { ok: false, reason: 'clash', name: 'brand-review', suggestedName: 'brand-review-2' } }] }]);
    await mount();
    await openDialog();
    click(itemOf('BOLT'));
    click(buttonByText('Apply'));
    await flush();
    click(buttonByText("Use the org's skill"));
    await flush();
    expect(coa.connectSkill).toHaveBeenCalledWith({ orgId: 'BOLT', roleId: 'cos', sourceId: 'org:BOLT', name: 'brand-review' });
  });
  it('with no org the dialog says to create one first, with a button', async () => {
    await mount(makeData({ orgs: [] }));
    await openDialog();
    expect(document.querySelector('.ds-dialog')?.textContent).toContain('Create an org first to connect skills.');
    click(buttonByText('Create an org'));
    expect(createOrg).toHaveBeenCalledTimes(1);
  });
  it('a search field shows only with more than 5 orgs', async () => {
    const six = Array.from({ length: 6 }, (_, i) => orgData(`O${i}`, `Org ${i}`, orgSkills(`O${i}`)));
    await mount(makeData({ orgs: six }));
    await openDialog();
    expect(document.querySelector('input[aria-label="Find an org or role"]')).toBeTruthy();
    typeInto(document.querySelector<HTMLInputElement>('input[aria-label="Find an org or role"]')!, 'Org 3');
    expect(tree().querySelectorAll('[role="treeitem"]').length).toBeGreaterThan(0);
    expect(tree().textContent).toContain('Org 3');
    expect(tree().textContent).not.toContain('Org 4');
  });
});
