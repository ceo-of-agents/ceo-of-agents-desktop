// @vitest-environment jsdom
// The skill editor (Edit button, file text, Save, the changed-on-disk message, the live header checks) and the "Write a new skill" form
// in a real DOM. The backend is a set of mocks; its rules are tested in test/skills/edit.test.ts.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillsView } from '../../src/renderer/skills/SkillsView';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { SkillDetail } from '../../src/shared/skills-api';
import type { CoaApi } from '../../src/shared/types';
import { bySource, noCheck, orgData, orgSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let coa: Record<string, ReturnType<typeof vi.fn>>;
let notify: ReturnType<typeof vi.fn>;

const FILES = [
  { path: 'SKILL.md', size: 90, isScript: false, binary: false },
  { path: 'ref/rules.md', size: 20, isScript: false, binary: false },
  { path: 'logo.png', size: 400, isScript: false, binary: true },
];
const SKILL_MD = '---\nname: brand-review\ndescription: Review a draft\n---\nBody\n';

const makeData = (closed = false): SkillsData => {
  const orgs: OrgData[] = [orgData('ACME', 'ACME', orgSkills('ACME', { closed }))];
  const by = bySource(
    ['personal', [view('personal', 'brand-review')]],
    ['personal-pending', [view('personal-pending', 'meeting-notes', { files: FILES })]],
    ['computer', [view('computer', 'pdf-tools')]],
    ['plugin:tools', [view('plugin:tools', 'intake', { check: { ...noCheck, status: 'trusted' } })]],
    ['org:ACME', [view('org:ACME', 'brand-review', { files: FILES, check: { ...noCheck, status: 'trusted' } })]],
    ['org-draft:ACME', []],
    ['org:BOLT', []],
  );
  const items = buildItems(SOURCES, by, orgs);
  return { sources: SOURCES, bySource: by, orgs, items, attention: attentionCount(items), account: { ok: true, email: 'me@example.com' }, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn() };
};

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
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
const typeInto = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const openDetail = async (name: string, source: string) => {
  const row = Array.from(host.querySelectorAll<HTMLElement>('.ds-skills-row:not([inert])')).find((r) => r.querySelector('.ds-skills-row__name')?.textContent === name && r.textContent?.includes(source));
  click(row?.querySelector('.ds-skills-row__main'));
  await flush();
};
const box = (): HTMLTextAreaElement => host.querySelector<HTMLTextAreaElement>('textarea.ds-skill__editor')!;
const text = () => host.textContent ?? '';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  // Reduced motion: the design system's lists and dialogs then add and remove their rows and panes at once.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  Element.prototype.scrollIntoView = vi.fn();
  (globalThis as { CSS?: unknown }).CSS = { escape: (s: string) => s.replace(/[|"\\]/g, '\\$&') };
  notify = vi.fn();
  coa = {
    getSkill: vi.fn(async (sourceId: string, name: string) => ({ skill: view(sourceId, name), body: 'Body', bodyTruncated: false, frontmatter: [] }) as SkillDetail),
    getRequiredPlugins: vi.fn(async () => [] as string[]),
    readSkillFileForEdit: vi.fn(async (_s: string, _n: string, p: string) => ({ ok: true, path: p, text: p === 'SKILL.md' ? SKILL_MD : 'Rules one\n', version: `sha256:v-${p}` })),
    saveSkillFile: vi.fn(async () => ({ ok: true, version: 'sha256:new' })),
    writeNewSkill: vi.fn(async (req: { name: string }) => ({ ok: true, name: req.name })),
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

describe('the Edit button', () => {
  it('is the first action for an org skill and for a skill waiting to be added; other sources have none', async () => {
    await mount();
    await openDetail('brand-review', 'Org: ACME');
    const actions = host.querySelector('.ds-skill__actions')!;
    expect(Array.from(actions.querySelectorAll('button')).map((b) => b.textContent)).toContain('Edit');
    click(buttonByText('Back to the skill') ?? buttonByText('All skills'));
    for (const [name, src] of [['brand-review', 'Personal area'], ['pdf-tools', 'This computer'], ['intake', 'Plugin']] as const) {
      act(() => root.unmount());
      root = createRoot(host);
      await mount();
      await openDetail(name, src);
      expect(buttonByText('Edit'), `${name} in ${src}`).toBeUndefined();
    }
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    await openDetail('meeting-notes', 'Waiting');
    expect(buttonByText('Edit')).toBeTruthy();
  });
  it('is off for a closed org', async () => {
    await mount(makeData(true));
    await openDetail('brand-review', 'Org: ACME');
    expect(buttonByText('Edit')!.disabled).toBe(true);
  });
});

describe('the editor', () => {
  const openEditor = async (name = 'brand-review', src = 'Org: ACME') => {
    const data = await mount();
    await openDetail(name, src);
    click(buttonByText('Edit'));
    await flush();
    return data;
  };

  it('lists the text files only, opens SKILL.md first and shows its text in a plain box', async () => {
    await openEditor();
    const names = Array.from(host.querySelectorAll('.ds-skill__filelist .ds-skill__file')).map((b) => b.textContent?.trim());
    expect(names).toEqual(['SKILL.md', 'ref/rules.md']);
    expect(coa.readSkillFileForEdit).toHaveBeenCalledWith('org:ACME', 'brand-review', 'SKILL.md');
    expect(box().value).toBe(SKILL_MD);
    expect(box().getAttribute('aria-label')).toBe('Text of SKILL.md');
    expect(buttonByText('Save')!.disabled).toBe(true);
  });

  it('Save sends the text with the version the file was opened with, then says where it went and reads the lists again', async () => {
    const data = await openEditor();
    click(host.querySelectorAll('.ds-skill__filelist .ds-skill__file')[1]);
    await flush();
    expect(box().value).toBe('Rules one\n');
    typeInto(box(), 'Rules two\n');
    expect(host.querySelector('.ds-skill__filelist .ds-skill__file.is-selected')!.textContent).toContain('Not saved');
    click(buttonByText('Save'));
    await flush();
    expect(coa.saveSkillFile).toHaveBeenCalledWith('org:ACME', 'brand-review', 'ref/rules.md', 'Rules two\n', 'sha256:v-ref/rules.md');
    expect(notify).toHaveBeenCalledWith('Saved in the org folder. Your chief of staff sends it with your next changes.');
    expect(data.reloadSource).toHaveBeenCalledWith('org:ACME');
    expect(data.reloadOrg).toHaveBeenCalledWith('ACME');
    expect(buttonByText('Save')!.disabled).toBe(true);
    // the next save uses the new token
    typeInto(box(), 'Rules three\n');
    click(buttonByText('Save'));
    await flush();
    expect(coa.saveSkillFile).toHaveBeenLastCalledWith('org:ACME', 'brand-review', 'ref/rules.md', 'Rules three\n', 'sha256:new');
  });

  it('a file that changed on disk shows the plain message with Reload, which reads the file again', async () => {
    await openEditor();
    typeInto(box(), 'Mine\n');
    coa.saveSkillFile.mockResolvedValueOnce({ ok: false, error: 'changed' });
    click(buttonByText('Save'));
    await flush();
    expect(text()).toContain('This file changed on disk since you opened it.');
    expect(box().value).toBe('Mine\n'); // the user's text is not dropped before they choose
    coa.readSkillFileForEdit.mockResolvedValueOnce({ ok: true, path: 'SKILL.md', text: 'From disk\n', version: 'sha256:fresh' });
    click(buttonByText('Reload'));
    await flush();
    expect(box().value).toBe('From disk\n');
    expect(text()).not.toContain('This file changed on disk since you opened it.');
    typeInto(box(), 'Mine again\n');
    click(buttonByText('Save'));
    await flush();
    expect(coa.saveSkillFile).toHaveBeenLastCalledWith('org:ACME', 'brand-review', 'SKILL.md', 'Mine again\n', 'sha256:fresh');
  });

  it('another refusal is said in plain words', async () => {
    await openEditor();
    typeInto(box(), 'x');
    coa.saveSkillFile.mockResolvedValueOnce({ ok: false, error: 'closedOrg' });
    click(buttonByText('Save'));
    await flush();
    // told under the text, in the editor (not in a toast)
    expect(host.querySelector('.ds-skill__fileview [role="alert"]')?.textContent).toBe('This org is closed, so nothing can be changed.');
    expect(notify).not.toHaveBeenCalled();
  });

  it('the checks show for SKILL.md and the account checks only for a skill waiting to be added', async () => {
    await openEditor();
    expect(text()).toContain('No problems found in the header.');
    expect(text()).not.toContain('For your account'); // an org skill has no account checks
    click(buttonByText('ref/rules.md', host));
    await flush();
    expect(text()).not.toContain('No problems found in the header.'); // another file has no header checks
  });

  it('SKILL.md has a live preview of the header checks; a name that no longer equals the folder is a problem and nothing is renamed', async () => {
    await openEditor();
    expect(text()).toContain('No problems found in the header.');
    typeInto(box(), '---\nname: other-name\ndescription: x\n---\nBody\n');
    expect(host.querySelector('.ds-skill--editor section.ds-skill__section')!.textContent).toContain('The name in SKILL.md is not the name of the folder.');
    typeInto(box(), '---\nname: [broken\n---\n');
    expect(host.querySelector('.ds-skill--editor section.ds-skill__section')!.textContent).toContain('The header of SKILL.md is not valid.');
    expect(coa.saveSkillFile).not.toHaveBeenCalled();
  });

  it('for a skill waiting to be added the preview also runs the account checks', async () => {
    coa.readSkillFileForEdit.mockResolvedValueOnce({ ok: true, path: 'SKILL.md', text: '---\nname: meeting-notes\ndescription: Notes\n---\nBody\n', version: 'sha256:p' });
    await openEditor('meeting-notes', 'Waiting');
    expect(text()).toContain('For your account');
    expect(text()).toContain('Meets the account rules.');
    typeInto(box(), `---\nname: claude-notes\ndescription: ${'d'.repeat(201)}\nargument-hint: x\n---\n`);
    const checks = host.querySelector('.ds-skill--editor section.ds-skill__section')!.textContent!;
    expect(checks).toContain('The name must not contain "anthropic" or "claude".');
    expect(checks).toContain('The name must be the same as the folder name (meeting-notes).');
    expect(checks).toContain('The description must be at most 200 characters (now 201).');
    expect(checks).toContain('the account does not accept: argument-hint');
    click(buttonByText('Save'));
    await flush();
    expect(coa.saveSkillFile.mock.calls[0][0]).toBe('personal-pending');
    expect(notify).toHaveBeenCalledWith('Saved.');
  });

  it('leaving with changes that are not saved asks first; without changes it just leaves', async () => {
    await openEditor();
    // the top strip holds the one way back while editing; it reads "Back to the skill" instead of "All skills"
    expect(buttonByText('Back to the skill', host.querySelector('.skills-frame-strip')!)).toBeTruthy();
    expect(buttonByText('All skills')).toBeUndefined();
    typeInto(box(), 'changed');
    click(buttonByText('Back to the skill'));
    expect(text()).toContain('You have changes that are not saved.');
    expect(host.querySelector('.ds-skill--editor')).toBeTruthy();
    click(buttonByText('Keep editing'));
    expect(text()).not.toContain('You have changes that are not saved.');
    click(buttonByText('Back to the skill'));
    click(buttonByText('Leave without saving'));
    await flush();
    expect(host.querySelector('.ds-skill--editor')).toBeNull();
    expect(host.querySelector('.ds-skill__title')?.textContent).toBe('brand-review');
    click(buttonByText('Edit'));
    await flush();
    click(buttonByText('Back to the skill'));
    expect(host.querySelector('.ds-skill--editor')).toBeNull();
  });

  it('a file that cannot be opened is explained', async () => {
    coa.readSkillFileForEdit.mockResolvedValueOnce({ ok: false, error: 'tooLarge' });
    await openEditor();
    expect(text()).toContain('would be too large to save');
    expect(host.querySelector('textarea.ds-skill__editor')).toBeNull();
  });
});

describe('Write a new skill', () => {
  const openForm = async () => {
    const data = await mount();
    click(buttonByText('Add skill'));
    await flush();
    click(Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => e.textContent?.trim() === 'Write a new skill…'));
    await flush();
    return data;
  };
  const dialog = () => (Array.from(document.querySelectorAll<HTMLElement>('.ds-dialog')).find((d) => d.querySelector('.ds-dialog__title')?.textContent === 'Write a new skill') ?? null)!;
  const field = (label: string) => {
    const l = Array.from(dialog().querySelectorAll<HTMLLabelElement>('label')).find((x) => x.textContent?.startsWith(label))!;
    return document.getElementById(l.htmlFor) as HTMLInputElement;
  };
  const create = () => buttonByText('Create skill', dialog())!;

  it('the Add menu has it; Create stays off until the form is valid, and the problems are shown as you type', async () => {
    await openForm();
    expect(dialog()).toBeTruthy();
    expect(create().disabled).toBe(true);
    typeInto(field('Name'), 'Brand Review');
    expect(dialog().textContent).toContain('The name must use lower case letters, digits and single hyphens, at most 64 characters.');
    typeInto(field('Name'), 'claude-notes');
    expect(dialog().textContent).toContain('The name must not contain "anthropic" or "claude".');
    typeInto(field('Name'), 'brand-review');
    expect(create().disabled).toBe(true); // still no "What it does"
    typeInto(field('What it does'), 'd'.repeat(250));
    expect(dialog().textContent).toContain('The description must be at most 200 characters');
    expect(create().disabled).toBe(true);
    typeInto(field('What it does'), 'Reviews a draft');
    typeInto(field('When to use it'), 'a draft is ready');
    expect(dialog().textContent).toContain('Reviews a draft. Use it when a draft is ready.');
    expect(create().disabled).toBe(false);
  });

  it('the body has a preview that renders Markdown', async () => {
    await openForm();
    typeInto(dialog().querySelector<HTMLTextAreaElement>('textarea')!, '# Steps\n\nRead the **draft**.');
    click(buttonByText('Preview', dialog()));
    expect(dialog().querySelector('textarea')?.closest('[hidden]')).toBeTruthy(); // the write pane is hidden
    expect(dialog().querySelector('[aria-label="Preview"] strong')?.textContent).toBe('draft');
    click(buttonByText('Write', dialog()));
    expect(dialog().querySelector('textarea')!.value).toBe('# Steps\n\nRead the **draft**.');
  });

  it('Create sends the form, then says "1 skill added. It is not connected yet." and reads the waiting list again', async () => {
    const data = await openForm();
    typeInto(field('Name'), 'brand-review');
    typeInto(field('What it does'), 'Reviews a draft.');
    typeInto(field('When to use it'), 'a draft is ready');
    typeInto(dialog().querySelector<HTMLTextAreaElement>('textarea')!, '# Steps');
    click(create());
    await flush();
    expect(coa.writeNewSkill).toHaveBeenCalledWith({ name: 'brand-review', whatItDoes: 'Reviews a draft.', whenToUse: 'a draft is ready', body: '# Steps' });
    expect(notify).toHaveBeenCalledWith('1 skill added. It is not connected yet.');
    expect(data.reloadSource).toHaveBeenCalledWith('personal-pending');
    expect(dialog()).toBeNull();
  });

  it('a name that already exists keeps the form open with an editable alternative', async () => {
    coa.writeNewSkill.mockResolvedValueOnce({ ok: false, error: 'exists', suggestion: 'brand-review-2' });
    await openForm();
    typeInto(field('Name'), 'brand-review');
    typeInto(field('What it does'), 'Reviews a draft.');
    click(create());
    await flush();
    expect(dialog()).toBeTruthy();
    expect(field('Name').value).toBe('brand-review-2');
    expect(dialog().textContent).toContain('A skill called brand-review is already waiting to be added. Use another name, for example brand-review-2.');
    expect(notify).not.toHaveBeenCalled();
    typeInto(field('Name'), 'brand-notes');
    click(create());
    await flush();
    expect(coa.writeNewSkill).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'brand-notes' }));
    expect(dialog()).toBeNull();
  });

  it('a write failure is said in plain words', async () => {
    coa.writeNewSkill.mockResolvedValueOnce({ ok: false, error: 'writeFailed' });
    await openForm();
    typeInto(field('Name'), 'brand-review');
    typeInto(field('What it does'), 'Reviews a draft.');
    click(create());
    await flush();
    expect(dialog().textContent).toContain('The skill could not be saved on this computer.');
  });
});
