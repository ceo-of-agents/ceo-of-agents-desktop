// @vitest-environment jsdom
// The skills list in a real DOM: one row per skill with a line under it for each org, the toggle for long lists, the keyboard order and the
// names read out. Invented orgs only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillsView } from '../../src/renderer/skills/SkillsView';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { AssignedSkill, OrgCopy, SkillView } from '../../src/shared/skills-api';
import type { SkillSource } from '../../src/shared/skills';
import type { CoaApi } from '../../src/shared/types';
import { bySource, copyOf, fork, orgData, orgSkills, roleSkills, source, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IDS = ['north', 'side', 'harbor', 'cedar', 'pine'] as const;
const NAMES: Record<string, string> = { north: 'North Studio', side: 'Side Project', harbor: 'Harbor Lab', cedar: 'Cedar Works', pine: 'Pine Office' };

const sources: SkillSource[] = [
  source('personal', 'personal', 'Personal area (your account)'),
  source('computer', 'computer', 'This computer'),
  source('plugin:kit', 'plugin', 'Plugin: Writing kit', { pluginId: 'kit' }),
  ...IDS.map((id) => source(`org:${id}`, 'org', `Org: ${NAMES[id]}`, { orgId: id })),
  source('org-draft:north', 'org-draft', 'Draft in North Studio', { orgId: 'north' }),
];

const uses = (folder: string, origin?: string): AssignedSkill => ({
  ref: `org/${folder}`, name: folder, kind: 'org', description: '', missing: false, tokenEstimate: 1, needsTools: [], problems: [],
  ...(origin ? { origin: { kind: 'personal', provider: 'claude', ref: origin, fingerprint: `sha256:${'0'.repeat(64)}` }, fork } : {}),
});

const org = (id: string, copies: OrgCopy[] = [], used: Record<string, AssignedSkill[]> = {}): OrgData =>
  orgData(id, NAMES[id], orgSkills(id, { copies, roles: [['cos', 'Chief of staff'], ['engineering', 'Max'], ['design-brand', 'Lena']].map(([r, n]) => roleSkills(r, n, used[r] ?? [])) }));

const same = `sha256:${'11'.repeat(32)}`;
const other = `sha256:${'22'.repeat(32)}`;
const plugin = (name: string) => `plugin/kit/${name}`;
const pluginView = (name: string) => view('plugin:kit', name, { ref: plugin(name) });

const ORGS = (): OrgData[] => [
  org(
    'north',
    [copyOf('weekly-report', plugin('weekly-report'), { fork: { ...fork, adapted: true } }), copyOf('outline', plugin('outline')), copyOf('seo', 'link/https://example.com/seo'), copyOf('tone', 'personal/tone'), copyOf('notes', plugin('notes'))],
    { engineering: [uses('weekly-report', plugin('weekly-report'))], 'design-brand': [uses('seo', 'link/https://example.com/seo')] },
  ),
  org('side', [copyOf('notes', plugin('notes')), copyOf('seo', 'link/https://example.com/seo')]),
  org('harbor', [copyOf('notes', plugin('notes'))], { cos: [uses('notes', plugin('notes'))] }),
  org('cedar', [copyOf('notes', plugin('notes'))]),
  org('pine', [copyOf('notes', 'org/north/notes')]),
];

const LISTS = (): Array<[string, SkillView[]]> => [
  ['personal', [view('personal', 'review'), view('personal', 'tone')]],
  ['computer', [view('computer', 'review')]],
  ['plugin:kit', ['weekly-report', 'outline', 'notes'].map(pluginView)],
  ['org:north', ['weekly-report', 'seo', 'tone', 'notes'].map((n) => view('org:north', n, { hash: same })).concat(view('org:north', 'outline', { hash: same }))],
  ['org:side', ['notes', 'seo'].map((n) => view('org:side', n))],
  ['org:harbor', [view('org:harbor', 'notes')]],
  ['org:cedar', [view('org:cedar', 'notes')]],
  ['org:pine', [view('org:pine', 'notes')]],
  // One draft that is the copy in use, one that is not.
  ['org-draft:north', [view('org-draft:north', 'weekly-report', { hash: same }), view('org-draft:north', 'outline', { hash: other })]],
];

const makeData = (): SkillsData => {
  const orgs = ORGS();
  const by = bySource(...LISTS());
  const items = buildItems(sources, by, orgs);
  return { sources, bySource: by, orgs, items, attention: attentionCount(items), account: { ok: true, email: 'me@example.com' }, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn() };
};

let host: HTMLDivElement;
let root: Root;
let getSkill: ReturnType<typeof vi.fn>;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const mount = async () => {
  act(() => root.render(<SkillsView open data={makeData()} onClose={vi.fn()} onNotify={vi.fn()} onCreateOrg={vi.fn()} />));
  await flush();
};
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  await flush();
};
const rows = () => Array.from(host.querySelectorAll<HTMLElement>('.ds-skills-row:not([inert])'));
const nameOf = (row: Element) => row.querySelector('.ds-skills-row__name')?.textContent;
const rowsNamed = (name: string) => rows().filter((r) => nameOf(r) === name);
const row = (name: string) => {
  expect(rowsNamed(name)).toHaveLength(1);
  return rowsNamed(name)[0];
};
const lines = (name: string) => Array.from(row(name).querySelectorAll<HTMLElement>('.ds-skills-copy'));
const titles = (name: string) => lines(name).map((l) => l.querySelector('.ds-skills-copy__title')!.textContent);
/** A line is named by its own content: no `aria-label`, so its text (the users as hidden words) is the name. */
const lineNames = (name: string) => lines(name).map((l) => l.querySelector('button')!).map((b) => b.getAttribute('aria-label') ?? b.textContent!.replace(/\s+/g, ' ').trim());
const connects = (name: string) => Array.from(row(name).querySelectorAll('button')).filter((b) => b.textContent === 'Connect');
const chips = (el: Element) => Array.from(el.querySelectorAll('.ds-chip')).map((c) => c.textContent);
const toggle = (name: string) => row(name).querySelector<HTMLButtonElement>('.ds-skills-row__toggle');
const count = () => host.querySelector('.ds-skills-area__toolbar [role="status"]')?.textContent ?? host.textContent!.match(/\d+ skills?/)?.[0];
const checkbox = (label: string) => Array.from(host.querySelectorAll<HTMLLabelElement>('label.ds-checkbox')).find((l) => l.textContent?.includes(label))!.querySelector<HTMLInputElement>('input')!;
const search = (value: string) => {
  const el = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  Element.prototype.scrollIntoView = vi.fn();
  (globalThis as { CSS?: unknown }).CSS = { escape: (s: string) => s.replace(/[|"\\]/g, '\\$&') };
  getSkill = vi.fn(async (sourceId: string, name: string) => ({ skill: view(sourceId, name), body: '', bodyTruncated: false, frontmatter: [] }));
  (window as unknown as { coa: Partial<CoaApi> }).coa = { getSkill, getRequiredPlugins: vi.fn(async () => []), openExternal: vi.fn() } as unknown as Partial<CoaApi>;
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

describe('one row per skill', () => {
  it('names a skill that an org uses as it is', async () => {
    const data = makeData();
    const used = org('harbor', [], { cos: [{ ...uses('outline'), ref: plugin('outline'), kind: 'plugin' }] });
    const orgs = [used];
    const by = bySource(...sources.map((s): [string, SkillView[]] => [s.id, s.id === 'plugin:kit' ? [pluginView('outline')] : []]));
    act(() => root.render(<SkillsView open data={{ ...data, orgs, bySource: by, items: buildItems(sources, by, orgs) }} onClose={vi.fn()} onNotify={vi.fn()} onCreateOrg={vi.fn()} />));
    await flush();
    expect(lineNames('outline')).toEqual(['Used in Harbor Lab used by Chief of staff']);
    // The chief of staff is drawn as itself (a circle), not as a department.
    expect(lines('outline')[0].querySelector('.ds-skills-copy__user')!.classList).toContain('ds-avatar--cos');
    await click(lines('outline')[0].querySelector('button'));
    expect(getSkill).toHaveBeenLastCalledWith('plugin:kit', 'outline');
  });

  it('a plugin skill copied into one org is one row with one line, with Connect once and the departments on the line only', async () => {
    await mount();
    expect(titles('weekly-report')).toEqual(['Copy in North Studio']);
    expect(connects('weekly-report')).toHaveLength(1);
    const head = row('weekly-report').querySelector('.ds-skills-row__head')!;
    expect(head.querySelector('.ds-avatar, .skills-stack')).toBeNull();
    expect(head.textContent).not.toContain('Not connected');
    expect(chips(head)).toEqual(['Plugin: Writing kit']);
    expect(lines('weekly-report')[0].querySelectorAll('.ds-skills-copy__user')).toHaveLength(1);
    expect(lineNames('weekly-report')).toEqual(['Copy in North Studio Adapted by this org used by Max']);
    expect(row('weekly-report').querySelector('ul')!.getAttribute('aria-label')).toBe('Copies of weekly-report');
  });

  it('an adapted copy says so, an equal one says nothing', async () => {
    await mount();
    expect(chips(lines('weekly-report')[0])).toEqual(['Adapted by this org']);
    expect(chips(lines('outline')[0])).toEqual([]);
    expect(lineNames('outline')[0]).toBe('Copy in North Studio Not connected');
  });

  it('a draft equal to the copy in use is not listed; a different one is a line that says so', async () => {
    await mount();
    expect(titles('weekly-report')).toEqual(['Copy in North Studio']);
    expect(titles('outline')).toEqual(['Copy in North Studio', 'Draft in North Studio']);
    expect(chips(lines('outline')[1])).toEqual(['Different from the copy in use']);
    expect(lineNames('outline')[1]).toBe('Draft in North Studio Different from the copy in use');
    expect(lines('outline')[1].textContent).not.toContain('Not connected');
  });

  it('two unrelated skills of one name are two rows', async () => {
    await mount();
    expect(rowsNamed('review')).toHaveLength(2);
    expect(rowsNamed('review').map((r) => r.querySelector('.ds-skills-row__not-connected')?.textContent)).toEqual(['Not connected', 'Not connected']);
  });

  it('a lone copy whose original is missing is a normal row with its org, its departments and Connect', async () => {
    await mount();
    const data = makeData();
    const items = buildItems(sources, bySource(['org:north', [view('org:north', 'seo')]]), data.orgs);
    act(() => root.render(<SkillsView open data={{ ...data, bySource: bySource(...sources.map((s): [string, SkillView[]] => [s.id, s.id === 'org:north' ? [view('org:north', 'seo')] : []])), items }} onClose={vi.fn()} onNotify={vi.fn()} onCreateOrg={vi.fn()} />));
    await flush();
    expect(lines('seo')).toHaveLength(0);
    expect(chips(row('seo'))).toContain('Org: North Studio');
    expect(row('seo').querySelector('.skills-stack')!.getAttribute('aria-label')).toBe('Connected to Lena in North Studio');
    expect(connects('seo')).toHaveLength(1);
  });

  it('two orgs with a copy of the same missing original give one row, with no Connect; the row opens the first copy', async () => {
    await mount();
    expect(chips(row('seo').querySelector('.ds-skills-row__head')!)).toEqual(['Original not available here']);
    expect(connects('seo')).toHaveLength(0);
    expect(row('seo').querySelector('.ds-skills-row__aside')).toBeNull();
    expect(titles('seo')).toEqual(['Copy in North Studio', 'Copy in Side Project']);
    await click(row('seo').querySelector('.ds-skills-row__main'));
    expect(getSkill).toHaveBeenLastCalledWith('org:north', 'seo');
  });

  it('the row opens the original and a line opens its copy', async () => {
    await mount();
    await click(row('weekly-report').querySelector('.ds-skills-row__main'));
    expect(getSkill).toHaveBeenLastCalledWith('plugin:kit', 'weekly-report');
    await click(Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('All skills')));
    await click(lines('weekly-report')[0].querySelector('button'));
    expect(getSkill).toHaveBeenLastCalledWith('org:north', 'weekly-report');
  });

  it('shows three lines and the rest behind a toggle, which stays open after a visit to a detail', async () => {
    await mount();
    expect(titles('notes')).toEqual(['Copy in Cedar Works', 'Copy in Harbor Lab', 'Copy in North Studio', 'Copy in Pine Office', 'Copy in Side Project']);
    expect(lineNames('notes')[3]).toBe('Copy in Pine Office Copied from North Studio Not connected');
    const folded = () => lines('notes').filter((l) => l.hasAttribute('inert')).length;
    expect(folded()).toBe(2);
    expect(toggle('notes')!.textContent).toBe('Show 2 more copies');
    expect(toggle('notes')!.getAttribute('aria-expanded')).toBe('false');
    await click(toggle('notes'));
    expect(folded()).toBe(0);
    expect(toggle('notes')!.textContent).toBe('Show fewer');
    await click(lines('notes')[4].querySelector('button'));
    await click(Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('All skills')));
    expect(folded()).toBe(0);
  });

  it('keeps the keyboard order: the skill, Connect, its lines, then the toggle', async () => {
    await mount();
    const stops = Array.from(row('notes').querySelectorAll<HTMLButtonElement>('button')).filter((b) => b.tabIndex >= 0 && !b.disabled);
    expect(stops.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'notesThe notes skillPlugin: Writing kit',
      'Connect',
      'Copy in Cedar Works Not connected',
      'Copy in Harbor Lab used by Chief of staff',
      'Copy in North Studio Not connected',
      'Show 2 more copies',
    ]);
    expect(stops.every((b) => !b.hasAttribute('tabindex') || b.tabIndex === 0)).toBe(true);
  });

  it('counts the rows on screen, with and without a search and filters', async () => {
    await mount();
    const agrees = () => expect(count()).toBe(rows().length === 1 ? '1 skill' : `${rows().length} skills`);
    expect(rows()).toHaveLength(7);
    agrees();
    search('notes');
    expect(rows()).toHaveLength(1);
    agrees();
    search('');
    await click(checkbox('This computer'));
    expect(rows().map(nameOf)).toEqual(['review']);
    agrees();
  });

  it('filtering by an org shows the skills with a copy in use there, whole', async () => {
    await mount();
    const options = Array.from(host.querySelectorAll<HTMLElement>('fieldset')).find((f) => f.querySelector('legend')?.textContent === 'Connected in')!;
    const tick = (label: string) => Array.from(options.querySelectorAll<HTMLLabelElement>('label.ds-checkbox')).find((l) => l.textContent === label)!.querySelector('input');
    await click(tick('Harbor Lab'));
    expect(rows().map(nameOf)).toEqual(['notes']);
    expect(lines('notes')).toHaveLength(5);
  });
});
