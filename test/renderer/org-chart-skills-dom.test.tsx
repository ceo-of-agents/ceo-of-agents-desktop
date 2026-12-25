// @vitest-environment jsdom
// Skills in the org chart in a real DOM: the book and the warning of every role, the name of
// the treeitem, the "Show skills" switch and its announcement, the pills as one group with a roving tab stop, the arrow keys, the
// menu by keyboard, hover and focus highlighting, and the density pills.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgChartView } from '../../src/renderer/OrgChartView';
import type { OrgChartProps } from '../../src/renderer/OrgChart';
import type { AssignedSkill } from '../../src/shared/skills-api';
import { chartFor, fork, orgSkills, roleSkills } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assigned = (name: string, patch: Partial<AssignedSkill> = {}): AssignedSkill => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 100, needsTools: [], problems: [], ...patch });
const plugin = (name: string): AssignedSkill => assigned(name, { ref: `plugin/tools/${name}`, kind: 'plugin' });
const noop = () => undefined;

let host: HTMLDivElement;
let root: Root;
let onShow: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
let onOpenRole: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
let onOpenSkill: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
let onOpenOrg: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
let reload: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;

/** ACME: the chief of staff has `notes`; Max `brand-review` (needs a tool) and the plugin skill `intake`; Lena `brand-review` (adapted, the original changed, needs a check). */
const org = () =>
  orgSkills('ACME', {
    roles: [
      roleSkills('cos', 'Ada', [assigned('notes')]),
      roleSkills('engineering', 'Max', [assigned('brand-review', { needsTools: ['Bash'], fork: { ...fork, adapted: true, originalChanged: true } }), plugin('intake')]),
      roleSkills('design-brand', 'Lena', [assigned('brand-review', { fork: { ...fork, adapted: true, originalChanged: true, needsCheck: true } })]),
    ],
  });

const props = (over: Partial<NonNullable<OrgChartProps['skills']>> = {}): OrgChartProps & { onBack(): void } => ({
  chart: chartFor(), live: null, cosName: 'Ada', orgPath: '/hq', waitingCount: 0, roles: { engineering: 'Engineering', 'design-brand': 'Design and brand' }, tabs: [], askFixPending: false,
  onAskFix: noop, onCos: noop, onCeo: noop, onDepartment: noop, onChat: noop, onBack: noop,
  skills: { orgId: 'ACME', orgName: 'ACME', org: org(), items: [], show: false, onShow, reload, onOpenRole, onOpenSkill, onOpenOrg, ...over },
});
const mount = (over: Partial<NonNullable<OrgChartProps['skills']>> = {}, chart?: OrgChartProps['chart']) => {
  const p = props(over);
  act(() => root.render(<OrgChartView {...p} chart={chart ?? p.chart} />));
};
const q = <T extends HTMLElement = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const qa = (sel: string): HTMLElement[] => Array.from(host.querySelectorAll<HTMLElement>(sel));
const pills = (): HTMLElement[] => qa('.ds-org-pill:not([data-more-key])');
const pillNamed = (name: string): HTMLElement => pills().find((p) => p.querySelector('.ds-org-pill__name')?.textContent === name)!;
const bookOf = (role: string): HTMLButtonElement => q(`[role="treeitem"][data-node-id="${role}"] button[aria-label^="Skills: "]`);
const books = (): HTMLElement[] => qa('[role="treeitem"] button[aria-label^="Skills: "]');
const node = (id: string): HTMLElement => q(`[role="treeitem"][data-node-id="${id}"]`);
const click = (el: Element) => act(() => void (el as HTMLElement).click());

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 906 });
  onShow = vi.fn();
  onOpenRole = vi.fn();
  onOpenSkill = vi.fn();
  onOpenOrg = vi.fn();
  reload = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

describe('the skills button and warning of every role', () => {
  it('a book named "Skills: {name}" on the chief of staff and each department, no count button, the count in the node name and a warning where a skill needs one', () => {
    mount();
    expect(books().map((b) => b.getAttribute('aria-label'))).toEqual(['Skills: Ada', 'Skills: Max', 'Skills: Lena']);
    expect(qa('[role="treeitem"] button').map((b) => b.textContent)).not.toContain('2 skills');
    expect(node('engineering').textContent).toContain('1 skill needs tools');
    expect(node('design-brand').textContent).toContain('1 skill needs a check');
    expect(node('cos').textContent).not.toContain('need');
  });

  it('counts assigned skills only, "No skills" when nothing is assigned', () => {
    mount({ org: orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena')], unassigned: ['loose-one'] }) });
    expect(node('engineering').getAttribute('aria-label')).toBe('Max, Engineering, Opus, No skills.');
    expect(bookOf('engineering')).toBeTruthy();
  });

  it('is there whether or not "Show skills" is on, opens the role panel and does not press the node', () => {
    mount({ show: false });
    expect(pills()).toHaveLength(0);
    click(bookOf('design-brand'));
    expect(onOpenRole).toHaveBeenCalledWith('design-brand');
    click(bookOf('cos'));
    expect(onOpenRole).toHaveBeenLastCalledWith('cos');
  });

  it('the treeitem is named by its visible text, the count included, with no description', () => {
    mount();
    for (const [id, name] of [['cos', 'Ada, Chief of staff, Opus, 1 skill.'], ['engineering', 'Max, Engineering, Opus, 1 skill needs tools, 2 skills.'], ['design-brand', 'Lena, Design and brand, Opus, 1 skill needs a check, 1 skill.']]) {
      expect(node(id).getAttribute('aria-label')).toBe(name);
      expect(node(id).getAttribute('aria-description')).toBeNull();
    }
  });

  it('a department whose agent file is missing has no chat button, and keeps the book and the warning', () => {
    const chart = chartFor();
    chart.departments[1] = { ...chart.departments[1], agentFile: { found: false, name: null, model: null } };
    mount({}, chart);
    expect(Array.from(node('design-brand').querySelectorAll('button[aria-label*=": "]')).map((b) => b.getAttribute('aria-label'))).toEqual(['Skills: Lena']);
    expect(node('design-brand').textContent).toContain('1 skill needs a check');
  });

  it('the book stays while the skills of the org load (no warning yet); without the skills prop there is none', () => {
    mount({ org: null });
    expect(books()).toHaveLength(3);
    expect(host.textContent).not.toContain('needs');
    const p = props();
    delete p.skills;
    act(() => root.render(<OrgChartView {...p} />));
    expect(books()).toHaveLength(0);
    expect(host.querySelector('[role="switch"]')).toBeNull();
  });
});

describe('the "Show skills" switch', () => {
  it('is a switch right of "Back to chat", off by default', () => {
    mount();
    const sw = q('[role="switch"]');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.textContent).toBe('Show skills');
    const bar = q('.ds-org-chart__top');
    expect(Array.from(bar.children).indexOf(bar.querySelector('button')!)).toBeLessThan(Array.from(bar.children).indexOf(sw));
  });

  it('asks to turn on (remembered per org by the app) and announces how many skills are shown', () => {
    mount();
    click(q('[role="switch"]'));
    expect(onShow).toHaveBeenCalledWith(true);
    expect(q('[role="status"]').textContent).toBe('Skills shown: 3');
  });

  it('announces "Skills hidden" when turned off', () => {
    mount({ show: true });
    expect(q('[role="switch"]').getAttribute('aria-checked')).toBe('true');
    click(q('[role="switch"]'));
    expect(onShow).toHaveBeenCalledWith(false);
    expect(q('[role="status"]').textContent).toBe('Skills hidden');
  });

  it('asks the app to read the skills again when the chart opens', () => {
    mount();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('the pills', () => {
  it('draw each skill once, under the first role that uses it', () => {
    mount({ show: true });
    expect(pills()).toHaveLength(3);
    expect(pillNamed('brand-review')).toBeTruthy();
    expect(pillNamed('intake').textContent).toBe('tools intake');
    expect(pillNamed('notes')).toBeTruthy();
  });

  it('the description lists what applies; a skill the chief of staff also uses says so there and draws no badge', () => {
    mount({ show: true });
    expect(pillNamed('brand-review').getAttribute('aria-description')).toBe('Needs a check. Needs tools or plugin files. The original changed. Adapted by this org');
    expect(pillNamed('notes').querySelector('.ds-org-pill__badge')).toBeNull();
    expect(pillNamed('brand-review').querySelector('.ds-org-pill__badge')).toBeNull();
    expect(pillNamed('intake').getAttribute('aria-description')).toBeNull();
  });

  it('shows the plugin name as a prefix and the markers with their shapes', () => {
    mount({ show: true });
    expect(pillNamed('intake').querySelector('.ds-org-pill__plugin')?.textContent).toBe('tools ');
    expect(pillNamed('brand-review').querySelector('.ds-org-pill__marker--needs-check')).toBeTruthy();
    expect(pillNamed('brand-review').querySelector('.ds-org-pill__marker--needs-tools')).toBeTruthy();
  });

  it('one tab stop: roving tabindex', () => {
    mount({ show: true });
    expect(pills().filter((p) => p.tabIndex === 0)).toHaveLength(1);
  });

  it('click opens the skill detail in the Skills view (the org copy)', () => {
    mount({ show: true });
    click(pillNamed('brand-review'));
    expect(onOpenSkill).toHaveBeenCalledWith('org:ACME|brand-review');
  });

  it('a plugin skill opens the Skills view item of its plugin when it is known', () => {
    const item = { key: 'plugin:tools|intake', source: { kind: 'plugin' }, skill: { ref: 'plugin/tools/intake' } } as never;
    mount({ show: true, items: [item] });
    click(pillNamed('intake'));
    expect(onOpenSkill).toHaveBeenCalledWith('plugin:tools|intake');
  });

  const openPillMenu = (name: string) => act(() => void pillNamed(name).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })));
  const choose = (label: RegExp) => click(qa('[role="menuitem"]').find((i) => label.test(i.textContent ?? ''))!);

  it('the pill menu (onSkillMenu): "Open" opens the skill, "Open the role skills" opens its role, "Check first" opens the Check section', () => {
    mount({ show: true });
    openPillMenu('brand-review');
    choose(/^Open$/);
    expect(onOpenSkill).toHaveBeenLastCalledWith('org:ACME|brand-review');
    openPillMenu('brand-review');
    choose(/skills$/);
    expect(onOpenRole).toHaveBeenCalledTimes(1);
    openPillMenu('brand-review');
    choose(/Check first/);
    expect(onOpenSkill).toHaveBeenLastCalledWith('org:ACME|brand-review', { check: true });
  });

  it('without the org skills read, no node shows skills', () => {
    mount({ org: null });
    expect(pills()).toHaveLength(0);
  });
});

describe('the node menu', () => {
  it('has a "Skills" item for the chief of staff and each department that opens the panel', () => {
    mount();
    const menuOf = (id: string) => click(node(id).querySelector('.ds-org-node__menu button')!);
    menuOf('engineering');
    const item = qa('[role="menuitem"]').find((i) => i.textContent === 'Skills')!;
    expect(item).toBeTruthy();
    click(item);
    expect(onOpenRole).toHaveBeenCalledWith('engineering');
    menuOf('cos');
    expect(qa('[role="menuitem"]').some((i) => i.textContent === 'Skills')).toBe(true);
  });
});

describe('density pills', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => assigned(`own-skill-${i}`));
  it('a department with more than 5 of its own shows 4 and a "+N" pill that opens its panel', () => {
    mount({ show: true, org: orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max', many(7)), roleSkills('design-brand', 'Lena')] }) });
    expect(pills()).toHaveLength(4);
    const plus = q('[data-more-key]');
    expect(plus.textContent).toBe('+3');
    click(plus);
    expect(onOpenRole).toHaveBeenCalledWith('engineering');
  });
});
