// @vitest-environment jsdom
// The Skills view in a real DOM, for the check, the imports and Discover: Run check and Allow anyway, the folder and link imports with
// their checklist and summary, and the Discover tab (one load when it opens, local filtering, a plate with Try again, Add).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillsView } from '../../src/renderer/skills/SkillsView';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { DiscoverCatalog, ImportCandidate, SkillDetail, SkillView } from '../../src/shared/skills-api';
import type { CoaApi } from '../../src/shared/types';
import { bySource, noCheck, orgData, orgSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let coa: Record<string, ReturnType<typeof vi.fn>>;
let notify: ReturnType<typeof vi.fn>;

const FP = `sha256:${'ab'.repeat(32)}`;
const record = (status: 'passed' | 'failed' | 'allowed', extra: Record<string, unknown> = {}) => ({ status, date: '2026-12-05T10:00:00.000Z', by: status === 'allowed' ? ('user' as const) : ('app-check' as const), fingerprint: FP, summary: 'It formats release notes. run.sh prints a line.', findings: status === 'passed' ? [] : ['scripts/run.sh sends ~/.ssh to a remote address.'], ...extra });
const reasons = [{ rule: 'R1' as const, files: ['scripts/run.sh'] }];
const checked = (status: 'passed' | 'failed' | 'allowed') => ({ status, reasons, blocks: status === 'failed', record: record(status) });
const withCheck = (check: SkillView['check']): SkillView => view('computer', 'pdf-tools', { check, hasScripts: true, files: [{ path: 'SKILL.md', size: 10, isScript: false, binary: false }, { path: 'scripts/run.sh', size: 20, isScript: true, binary: false }] });
const needs = { status: 'needed' as const, reasons, blocks: true, record: null };

const makeData = (computer: SkillView[] = [withCheck(needs)], pending: SkillView[] = []): SkillsData => {
  const orgs: OrgData[] = [orgData('ACME', 'ACME', orgSkills('ACME'))];
  const sources = SOURCES.slice(0, 3);
  const by = bySource(['personal', []], ['personal-pending', pending], ['computer', computer]);
  const items = buildItems(sources, by, orgs);
  return { sources, bySource: by, orgs, items, attention: attentionCount(items), account: { ok: true, email: 'me@example.com' }, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn() };
};

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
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
const typeInto = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const menuItem = async (label: string) => {
  click(buttonByText('Add skill'));
  await flush();
  click(Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => e.textContent?.trim() === label));
  await flush();
};
const detailOf = (skill: SkillView): SkillDetail => ({ skill: skill as SkillDetail['skill'], body: '# x', bodyTruncated: false, frontmatter: [] });
const openDetail = async (name = 'pdf-tools') => {
  click(Array.from(host.querySelectorAll('.ds-skills-row__name')).find((e) => e.textContent === name)?.closest('.ds-skills-row__main'));
  await flush();
};
const dlg = (title: string): HTMLElement => (Array.from(document.querySelectorAll<HTMLElement>('.ds-dialog')).find((d) => d.querySelector('.ds-dialog__title')?.textContent === title) ?? null)!;
const checkSection = (): Element => host.querySelector('#skill-check')!;

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  // Reduced motion: the design system's lists and dialogs then add and remove their rows and panes at once.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  Element.prototype.scrollIntoView = vi.fn();
  notify = vi.fn();
  coa = {
    getSkill: vi.fn(async () => detailOf(withCheck(needs))),
    runSkillCheck: vi.fn(async () => ({ ok: true, record: record('passed') })),
    allowSkillAnyway: vi.fn(async () => ({ ok: true, record: record('allowed') })),
    importSkillsFromFolder: vi.fn(),
    importSkillsFromLink: vi.fn(),
    commitSkillImport: vi.fn(),
    cancelSkillImport: vi.fn(async () => undefined),
    getDiscover: vi.fn(),
    addDiscoveredSkill: vi.fn(),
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

describe('the check section', () => {
  it('before the first run it says the check reads the skill with the account and does not run it, and offers Run check', async () => {
    await mount();
    await openDetail();
    expect(checkSection().textContent).toContain('The check reads the skill with your account. It does not run it.');
    expect(buttonByText('Run check', checkSection())).toBeTruthy();
    expect(buttonByText('Allow anyway', checkSection())).toBeUndefined();
  });

  it('Run check asks main for that skill, shows "Checking" while it runs, then reloads the source and says how it ended', async () => {
    let finish: (v: unknown) => void = () => undefined;
    coa.runSkillCheck.mockImplementation(() => new Promise((r) => (finish = r)));
    const data = await mount();
    await openDetail();
    click(buttonByText('Run check', checkSection()));
    await flush();
    expect(coa.runSkillCheck).toHaveBeenCalledWith('computer', 'pdf-tools');
    expect(checkSection().querySelector('[role="status"]')?.textContent).toContain('Checking');
    expect(checkSection().textContent).toContain('It is not run.');
    expect(buttonByText('Run check', checkSection())?.hasAttribute('disabled') || buttonByText('Run check', checkSection())?.getAttribute('aria-busy') === 'true').toBe(true); // busy while it runs
    await act(async () => {
      finish({ ok: true, record: record('passed') });
    });
    await flush();
    expect(data.reloadSource).toHaveBeenCalledWith('computer');
    expect(notify).toHaveBeenCalledWith('Check finished: no problems found.');
    expect(checkSection().textContent).not.toContain('Checking');
  });

  it('shows the stored result: status chip, who and when, the summary and the findings; problems offer Allow anyway', async () => {
    const failed = withCheck(checked('failed'));
    await mount(makeData([failed]));
    await openDetail();
    const s = checkSection();
    expect(host.querySelector('.ds-skill__chips')?.textContent).toContain('Check found problems');
    expect(s.textContent).toContain('Checked by the app on 2026-12-05.');
    expect(s.textContent).toContain('It formats release notes.');
    expect(s.textContent).toContain('scripts/run.sh sends ~/.ssh to a remote address.');
    expect(buttonByText('Run check again', s)).toBeTruthy();
    expect(buttonByText('Allow anyway', s)).toBeTruthy();
  });

  it('Allow anyway asks first, with the sentence of the spec, and records only after the confirm', async () => {
    const data = await mount(makeData([withCheck(checked('failed'))]));
    await openDetail();
    click(buttonByText('Allow anyway', checkSection()));
    await flush();
    const dialog = dlg('Allow this skill anyway?')!;
    expect(dialog.textContent).toContain('This skill may do the things listed above when a role uses it. Allow it anyway?');
    expect(coa.allowSkillAnyway).not.toHaveBeenCalled();
    click(buttonByText('Cancel', dialog));
    await flush();
    expect(coa.allowSkillAnyway).not.toHaveBeenCalled();
    click(buttonByText('Allow anyway', checkSection()));
    await flush();
    click(buttonByText('Allow anyway', dlg('Allow this skill anyway?')!));
    await flush();
    expect(coa.allowSkillAnyway).toHaveBeenCalledWith('computer', 'pdf-tools');
    expect(data.reloadSource).toHaveBeenCalledWith('computer');
    expect(notify).toHaveBeenCalledWith('Allowed by you.');
  });

  it('shows "Allowed by you", "Changed since check" and a pass without the Allow button', async () => {
    await mount(makeData([withCheck({ ...checked('allowed'), blocks: false })]));
    await openDetail();
    expect(checkSection().textContent).toContain('Allowed by you');
    expect(checkSection().textContent).toContain('Allowed by you on 2026-12-05.');
    expect(buttonByText('Allow anyway', checkSection())).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(host);
    await mount(makeData([withCheck({ status: 'changed', reasons, blocks: true, record: record('passed') })]));
    await openDetail();
    expect(host.querySelector('.ds-skill__chips')?.textContent).toContain('Changed since check');
    expect(buttonByText('Run check', checkSection())).toBeTruthy();
  });

  it('a check that could not finish says why and can be run again; nothing is shown as checked', async () => {
    coa.runSkillCheck.mockResolvedValueOnce({ ok: false, reason: 'timeout' });
    await mount();
    await openDetail();
    click(buttonByText('Run check', checkSection()));
    await flush();
    expect(checkSection().querySelector('[role="alert"]')?.textContent).toContain('The check did not finish: it took too long.');
    expect(host.querySelector('.ds-skill__chips')?.textContent).toContain('Needs a check');
    expect(buttonByText('Run check', checkSection())).toBeTruthy();
  });

  it('a skill that is already in an org has no Run check', async () => {
    const copy = view('org:ACME', 'brand-review', { check: { status: 'trusted', reasons: [], blocks: false, record: null } });
    const data = makeData();
    const sources = SOURCES.filter((x) => ['computer', 'org:ACME'].includes(x.id));
    const by = bySource(['computer', []], ['org:ACME', [copy]]);
    const items = buildItems(sources, by, data.orgs);
    await mount({ ...data, sources, bySource: by, items });
    await openDetail('brand-review');
    expect(host.textContent).not.toContain('Run check');
  });
});

describe('imports', () => {
  const cand = (id: string, patch: Partial<ImportCandidate> = {}): ImportCandidate => ({ id, name: id, description: `The ${id} skill`, problems: [], accountProblems: [], hasScripts: false, hasAllowedTools: false, sizeBytes: 900, files: 1, exists: false, ...patch });

  it('one skill in a folder is added at once and the summary says they are not connected yet', async () => {
    coa.importSkillsFromFolder.mockResolvedValue({ ok: true, stage: 's1', origin: { kind: 'folder', label: 'brand' }, candidates: [cand('.', { name: 'brand' })] });
    coa.commitSkillImport.mockResolvedValue({ ok: true, added: [{ name: 'brand', accountProblems: [] }], skipped: [] });
    const data = await mount();
    await menuItem('Import from a folder…');
    expect(coa.commitSkillImport).toHaveBeenCalledWith('s1', ['.']);
    expect(data.reloadSource).toHaveBeenCalledWith('personal-pending');
    const dialog = dlg('Skills added')!;
    expect(dialog.textContent).toContain('1 skill added. It is not connected yet.');
    expect(dialog.textContent).toContain('Add them on your account page so they follow you to other computers.');
    click(buttonByText('Open your account page', dialog));
    expect(coa.openExternal).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/claude\.ai\//));
  });

  it('a folder of skills shows a checklist with every addable skill ticked; problems and skills already waiting cannot be ticked', async () => {
    coa.importSkillsFromFolder.mockResolvedValue({
      ok: true, stage: 's2', origin: { kind: 'folder', label: 'pack' },
      candidates: [cand('alpha'), cand('beta', { accountProblems: ['keys'], hasScripts: true }), cand('broken', { problems: ['missingDescription'] }), cand('dup', { exists: true })],
    });
    coa.commitSkillImport.mockResolvedValue({ ok: true, added: [{ name: 'alpha', accountProblems: [] }, { name: 'beta', accountProblems: ['keys'] }], skipped: [] });
    await mount();
    await menuItem('Import from a folder…');
    const dialog = dlg('Choose the skills to add')!;
    const boxes = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[true, false], [true, false], [false, true], [false, true]]);
    expect(dialog.textContent).toContain('Needs changes before adding to your account: the header has settings the account does not accept');
    expect(dialog.textContent).toContain('Cannot be added: SKILL.md has no description.');
    expect(dialog.textContent).toContain('Already waiting to be added.');
    expect(dialog.textContent).toContain('Has scripts');
    click(boxes[1]);
    expect(buttonByText('Add 1 skill', dialog)).toBeTruthy();
    click(boxes[1]);
    click(buttonByText('Add 2 skills', dialog));
    await flush();
    expect(coa.commitSkillImport).toHaveBeenCalledWith('s2', ['alpha', 'beta']);
    const done = dlg('Skills added')!;
    expect(done.textContent).toContain('2 skills added. They are not connected yet.');
    expect(done.textContent).toContain('Needs changes before adding to your account');
  });

  it('Cancel drops the stage; a closed folder dialog does nothing; a failure is said in plain words', async () => {
    coa.importSkillsFromFolder.mockResolvedValueOnce({ ok: false, reason: 'canceled' });
    await mount();
    await menuItem('Import from a folder…');
    expect(notify).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-label="Choose the skills to add"], [aria-label="Skills added"]')).toBeNull();
    coa.importSkillsFromFolder.mockResolvedValueOnce({ ok: false, reason: 'noSkills' });
    await menuItem('Import from a folder…');
    expect(notify).toHaveBeenCalledWith('No skill was found here (a folder with a SKILL.md file).');
    coa.importSkillsFromFolder.mockResolvedValueOnce({ ok: true, stage: 's3', origin: { kind: 'folder', label: 'pack' }, candidates: [cand('a'), cand('b')] });
    await menuItem('Import from a folder…');
    click(buttonByText('Cancel', dlg('Choose the skills to add')!));
    await flush();
    expect(coa.cancelSkillImport).toHaveBeenCalledWith('s3');
    expect(coa.commitSkillImport).not.toHaveBeenCalled();
  });

  it('a link: the field takes an https link, a refusal shows its reason, then the checklist and the summary; Connect… opens the first skill', async () => {
    const data = makeData([], [view('personal-pending', 'alpha'), view('personal-pending', 'beta')]);
    coa.importSkillsFromLink.mockResolvedValueOnce({ ok: false, reason: 'notHttps' });
    await mount(data);
    await menuItem('Import from a link…');
    const dialog = () => dlg('Import from a link')!;
    expect(dialog().textContent).toContain('Only https links.');
    typeInto(dialog().querySelector('input')!, 'http://example.com/a.zip');
    click(buttonByText('Download', dialog()));
    await flush();
    expect(coa.importSkillsFromLink).toHaveBeenCalledWith('http://example.com/a.zip');
    expect(dialog().textContent).toContain('Only https links are accepted.');
    coa.importSkillsFromLink.mockResolvedValueOnce({ ok: true, stage: 's4', origin: { kind: 'link', label: 'https://github.com/acme/skills' }, commit: 'a'.repeat(40), candidates: [cand('alpha'), cand('beta')] });
    typeInto(dialog().querySelector('input')!, 'https://github.com/acme/skills');
    click(buttonByText('Download', dialog()));
    await flush();
    const pick = dlg('Choose the skills to add')!;
    expect(pick.textContent).toContain('From https://github.com/acme/skills');
    expect(pick.textContent).toContain(`Pinned to ${'a'.repeat(12)}`);
    coa.commitSkillImport.mockResolvedValue({ ok: true, added: [{ name: 'alpha', accountProblems: [] }, { name: 'beta', accountProblems: [] }], skipped: [] });
    click(buttonByText('Add 2 skills', pick));
    await flush();
    const done = dlg('Skills added')!;
    expect(done.textContent).toContain('2 skills added. They are not connected yet.');
    click(buttonByText('Connect…', done));
    await flush();
    expect(dlg('Connect alpha')).toBeTruthy();
    click(buttonByText('Cancel', dlg('Connect alpha')!));
    await flush();
    expect(dlg('Connect beta')).toBeTruthy();
  });
});

describe('Discover', () => {
  const catalog = (patch: Partial<DiscoverCatalog> = {}): DiscoverCatalog => ({
    directories: [{ id: 'local:official', label: 'official', ok: true, count: 1 }, { id: 'github:acme/skills', label: 'acme/skills', ok: true, count: 2 }],
    results: [
      { key: 'local:official|pdf-tools@official', name: 'pdf-tools', description: 'Fill and read PDF forms', directory: 'official', directoryId: 'local:official', check: 'provider', addable: true, version: '1.2.0' },
      { key: 'github:acme/skills|brand-review', name: 'brand-review', description: 'Review a draft against brand rules', directory: 'acme/skills', directoryId: 'github:acme/skills', check: 'needed', addable: true, license: 'MIT' },
      { key: 'github:acme/skills|custom-thing', name: 'custom-thing', description: 'Comes from elsewhere', directory: 'acme/skills', directoryId: 'github:acme/skills', check: 'needed', addable: false },
    ],
    ...patch,
  });
  const openDiscover = async () => {
    click(Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) => b.textContent === 'Discover'));
    await flush();
  };
  const names = () => Array.from(host.querySelectorAll('.ds-skills-row:not([inert]) .ds-skills-row__name')).map((e) => e.textContent);

  it('asks for the catalog only when the tab opens, and the search box then filters what is already there', async () => {
    coa.getDiscover.mockResolvedValue(catalog());
    await mount();
    expect(coa.getDiscover).not.toHaveBeenCalled();
    await openDiscover();
    expect(coa.getDiscover).toHaveBeenCalledTimes(1);
    expect(coa.getDiscover).toHaveBeenCalledWith([]);
    expect(names()).toEqual(['pdf-tools', 'brand-review', 'custom-thing']);
    expect(host.querySelector('.ds-skills-area__total')?.textContent).toBe('3 skills available. Search to narrow them down.');
    typeInto(host.querySelector<HTMLInputElement>('input[type="search"]')!, 'brand');
    expect(names()).toEqual(['brand-review']);
    expect(host.querySelector('.ds-skills-area__total')?.textContent).toBe('1 skill found');
    typeInto(host.querySelector<HTMLInputElement>('input[type="search"]')!, 'zzzz');
    expect(host.textContent).toContain('No skill found. Try other words.');
    expect(coa.getDiscover).toHaveBeenCalledTimes(1);
  });

  it('each result shows its directory, what it does, license, version and check status; one that cannot be added says so', async () => {
    coa.getDiscover.mockResolvedValue(catalog());
    await mount();
    await openDiscover();
    const rows = Array.from(host.querySelectorAll<HTMLElement>('.ds-skills-row:not([inert])'));
    expect(rows[0].textContent).toContain('From official');
    expect(rows[0].textContent).toContain('Provider');
    expect(rows[0].textContent).toContain('Version 1.2.0');
    expect(rows[1].textContent).toContain('From acme/skills');
    expect(rows[1].textContent).toContain('Needs a check');
    expect(rows[1].textContent).toContain('License: MIT');
    expect(rows[1].textContent).toContain('Review a draft against brand rules');
    expect(rows[2].textContent).toContain('Cannot be added from here');
    expect(rows[2].querySelector('.ds-skills-row__aside button')).toBeNull();
  });

  it('a directory that cannot be reached shows a plate with its reason and Try again; the others still show', async () => {
    coa.getDiscover.mockResolvedValueOnce(catalog({ directories: [{ id: 'github:acme/skills', label: 'acme/skills', ok: false, error: { code: 'timeout' }, count: 0 }, { id: 'local:official', label: 'official', ok: true, count: 1 }], results: catalog().results.slice(0, 1) }));
    await mount();
    await openDiscover();
    expect(host.querySelector('.ds-banner')?.textContent).toContain('Could not reach acme/skills: it took too long.');
    expect(names()).toEqual(['pdf-tools']);
    coa.getDiscover.mockResolvedValueOnce(catalog());
    click(buttonByText('Try again', host.querySelector('.ds-banner')!));
    await flush();
    expect(coa.getDiscover).toHaveBeenLastCalledWith(['github:acme/skills']);
    expect(host.querySelector('.ds-banner')).toBeNull();
    expect(names()).toHaveLength(3);
  });

  it('a stale cache is said with its date, and an HTTP status is named', async () => {
    coa.getDiscover.mockResolvedValue(catalog({ directories: [{ id: 'github:acme/skills', label: 'acme/skills', ok: false, stale: true, fetchedAt: '2026-12-01T00:00:00.000Z', error: { code: 'badStatus', status: 503 }, count: 2 }] }));
    await mount();
    await openDiscover();
    expect(host.querySelector('.ds-banner')?.textContent).toContain('Could not reach acme/skills: the site answered 503.');
    expect(host.querySelector('.ds-banner')?.textContent).toContain('Showing what was saved on 2026-12-01.');
  });

  it('Add brings the skill in pinned and ends in the same summary; a refusal is said in plain words', async () => {
    coa.getDiscover.mockResolvedValue(catalog());
    coa.addDiscoveredSkill.mockResolvedValueOnce({ ok: false, reason: 'pinMismatch' }).mockResolvedValueOnce({ ok: true, commit: 'b'.repeat(40), added: [{ name: 'brand-review', accountProblems: [] }], skipped: [] });
    const data = await mount();
    await openDiscover();
    const add = () => Array.from(host.querySelectorAll<HTMLElement>('.ds-skills-row:not([inert])')).find((r) => r.querySelector('.ds-skills-row__name')?.textContent === 'brand-review')?.querySelector<HTMLButtonElement>('.ds-skills-row__aside button') ?? null;
    click(add());
    await flush();
    expect(coa.addDiscoveredSkill).toHaveBeenCalledWith('github:acme/skills|brand-review');
    expect(notify).toHaveBeenCalledWith('The download is not the version the directory names, so it was refused.');
    click(add());
    await flush();
    expect(data.reloadSource).toHaveBeenCalledWith('personal-pending');
    expect(dlg('Skills added')?.textContent).toContain('1 skill added. It is not connected yet.');
  });

  it('has no result before it loads and says so when a directory list is empty', async () => {
    coa.getDiscover.mockResolvedValue({ directories: [], results: [] });
    await mount();
    await openDiscover();
    expect(host.textContent).toContain('No directory has anything to show.');
  });

  it('the tabs follow the keyboard: arrows switch, the list tab keeps its filters', async () => {
    coa.getDiscover.mockResolvedValue(catalog());
    await mount();
    const tabs = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs().map((b) => [b.textContent, b.getAttribute('aria-selected')])).toEqual([['Your skills', 'true'], ['Discover', 'false']]);
    expect(host.querySelector('.ds-skills-area__filters fieldset')).toBeTruthy();
    act(() => tabs()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    await flush();
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.ds-skills-area__filters fieldset')).toBeNull(); // Discover has no filters (the column stays empty)
    click(tabs()[0]);
    expect(host.querySelector('.ds-skills-area__filters fieldset')).toBeTruthy();
    void noCheck;
  });
});
