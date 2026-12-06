// @vitest-environment jsdom
// Skills in the org chart in a real DOM: the count label under every role (a button with its accessible name), the description of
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
let onShow: ReturnType<typeof vi.fn>;
let onOpenRole: ReturnType<typeof vi.fn>;
let onOpenSkill: ReturnType<typeof vi.fn>;
let onOpenOrg: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;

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
const pills = (): HTMLElement[] => qa('.oc-pill');
const pillNamed = (name: string): HTMLElement => pills().find((p) => p.getAttribute('aria-label') === `${name}, skill`)!;
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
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

describe('the count label under every role', () => {
  it('"N skills" for the chief of staff and each department, a button with the accessible name of the spec', () => {
    mount();
    const labels = qa('.oc-skill-count');
    expect(labels).toHaveLength(3);
    expect(q('[data-role="cos"]').getAttribute('aria-label')).toBe('1 skill for Chief of staff. Open skills.');
    expect(q('[data-role="engineering"]').getAttribute('aria-label')).toBe('2 skills for Max, one needs tools or plugin files. Open skills.');
    expect(q('[data-role="design-brand"]').getAttribute('aria-label')).toBe('1 skill for Lena, one needs a check. Open skills.');
    expect(q('[data-role="design-brand"]').textContent).toBe('1 skill');
  });

  it('says "No skills" when nothing is assigned, and counts assigned skills only', () => {
    mount({ org: orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max'), roleSkills('design-brand', 'Lena')], unassigned: ['loose-one'] }) });
    expect(q('[data-role="engineering"]').textContent).toBe('No skills');
    expect(q('[data-role="engineering"]').getAttribute('aria-label')).toBe('No skills for Max. Open skills.');
  });

  it('is shown whether or not "Show skills" is on, and opens the role panel', () => {
    mount({ show: false });
    expect(qa('.oc-pill')).toHaveLength(0);
    click(q('[data-role="design-brand"]'));
    expect(onOpenRole).toHaveBeenCalledWith('design-brand');
    click(q('[data-role="cos"]'));
    expect(onOpenRole).toHaveBeenLastCalledWith('cos');
  });

  it('the department treeitem gets aria-description with the count', () => {
    mount();
    const item = (id: string) => q(`[role="treeitem"][data-node="${id}"]`);
    expect(item('dept:engineering').getAttribute('aria-description')).toBe('2 skills');
    expect(item('dept:design-brand').getAttribute('aria-description')).toBe('1 skill');
    expect(item('cos').getAttribute('aria-description')).toBe('1 skill');
  });

  it('a department whose agent file is missing still shows the count from the record', () => {
    const chart = chartFor();
    chart.departments[1] = { ...chart.departments[1], agentFile: { found: false, name: null, model: null } };
    mount({}, chart);
    expect(q('[data-role="design-brand"]').textContent).toBe('1 skill');
  });

  it('no labels while the skills of the org are loading, and none at all without the skills prop', () => {
    mount({ org: null });
    expect(qa('.oc-skill-count')).toHaveLength(0);
    const p = props();
    delete p.skills;
    act(() => root.render(<OrgChartView {...p} />));
    expect(qa('.oc-skill-count')).toHaveLength(0);
    expect(host.querySelector('[role="switch"]')).toBeNull();
  });

  it('every label sits 4 px under its node (the layout reserves 20 px)', () => {
    mount();
    const node = q('[data-node="dept:engineering"]');
    const nodeY = Number(/translate\([\d.]+px, ([\d.]+)px\)/.exec(node.style.transform)![1]);
    const labelY = Number(/translate\([\d.]+px, ([\d.]+)px\)/.exec(q('[data-role="engineering"]').style.transform)![1]);
    expect(labelY - nodeY).toBe(72 + 4);
  });
});

describe('the "Show skills" switch', () => {
  it('is a switch right of "Back to chat", off by default', () => {
    mount();
    const sw = q('[role="switch"]');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.textContent).toBe('Show skills');
    const bar = q('.oc-back');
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
  it('draw each skill once as one group named after the org, placed after the tree', () => {
    mount({ show: true });
    const group = q('[role="group"][aria-label="Skills in ACME"]');
    expect(group).toBeTruthy();
    expect(pills()).toHaveLength(3);
    const tree = q('[role="tree"]');
    expect(tree.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pillNamed('brand-review')).toBeTruthy();
    expect(pillNamed('tools · intake')).toBeTruthy();
    expect(pillNamed('notes')).toBeTruthy();
  });

  it('the name is "<name>, skill" and the description lists the roles and what applies', () => {
    mount({ show: true });
    expect(pillNamed('brand-review').getAttribute('aria-description')).toBe('Used by Max and Lena. Adapted by this org. The original changed. Needs a check. Needs a tool Max lacks.');
    expect(pillNamed('notes').getAttribute('aria-description')).toBe('Used by the chief of staff.');
    expect(pillNamed('tools · intake').getAttribute('aria-description')).toBe('Used by Max.');
  });

  it('shows the plugin name as a prefix, markers with their shapes, and truncates by CSS with the full name in the tooltip text', () => {
    mount({ show: true });
    expect(pillNamed('tools · intake').textContent).toBe('tools · intake');
    expect(pillNamed('brand-review').querySelector('.oc-marker.attention')).toBeTruthy();
    expect(pillNamed('brand-review').querySelector('.oc-marker-dot')).toBeTruthy();
  });

  it('one tab stop: roving tabindex, arrows, Home and End', () => {
    mount({ show: true });
    expect(pills().filter((p) => p.tabIndex === 0)).toHaveLength(1);
    const first = pills().find((p) => p.tabIndex === 0)!;
    act(() => first.focus());
    press(first, 'End');
    const last = pills().find((p) => p.tabIndex === 0)!;
    expect(last).not.toBe(first);
    expect(document.activeElement).toBe(last);
    press(last, 'Home');
    expect(pills().find((p) => p.tabIndex === 0)).toBe(first);
    press(first, 'ArrowRight');
    expect(document.activeElement).not.toBe(first);
    expect(pills().filter((p) => p.tabIndex === 0)).toHaveLength(1);
  });

  it('click opens the skill detail in the Skills view (the org copy)', () => {
    mount({ show: true });
    click(pillNamed('brand-review'));
    expect(onOpenSkill).toHaveBeenCalledWith('org:ACME|brand-review', undefined);
  });

  it('the context menu opens with the Menu key and with Shift+F10: Open, a line per role, Check first', () => {
    mount({ show: true });
    const pill = pillNamed('brand-review');
    act(() => pill.focus());
    press(pill, 'ContextMenu');
    const items = () => qa('.oc-pill-wrap [role="menuitem"]').map((i) => i.textContent);
    expect(items()).toEqual(['Open', "Open Max's skills", "Open Lena's skills", 'Check first']);
    click(qa('[role="menuitem"]').find((i) => i.textContent === "Open Lena's skills")!);
    expect(onOpenRole).toHaveBeenCalledWith('design-brand');
    // again, with Shift+F10, and "Check first" opens the Check section
    press(pill, 'F10', { shiftKey: true });
    click(qa('[role="menuitem"]').find((i) => i.textContent === 'Check first')!);
    expect(onOpenSkill).toHaveBeenLastCalledWith('org:ACME|brand-review', { check: true });
  });

  it('the menu leaves out "Check first" when no check is needed and never offers Compare', () => {
    mount({ show: true });
    const pill = pillNamed('notes');
    act(() => pill.focus());
    press(pill, 'ContextMenu');
    const items = qa('.oc-pill-wrap [role="menuitem"]').map((i) => i.textContent);
    expect(items).toEqual(['Open', "Open the chief of staff's skills"]);
    expect(items.join('|')).not.toContain('Compare');
  });

  it('a plugin skill opens the Skills view item of its plugin when it is known', () => {
    const item = { key: 'plugin:tools|intake', source: { kind: 'plugin' }, skill: { ref: 'plugin/tools/intake' } } as never;
    mount({ show: true, items: [item] });
    click(pillNamed('tools · intake'));
    expect(onOpenSkill).toHaveBeenCalledWith('plugin:tools|intake', undefined);
  });
});

describe('hover and focus', () => {
  it('focusing a pill lights the roles that use it and dims everything else, only while it lasts', () => {
    mount({ show: true });
    const pill = pillNamed('notes');
    act(() => pill.focus());
    expect(q('.oc-stage').getAttribute('data-hot')).toBe('true');
    expect(q('[data-node="cos"]').getAttribute('data-lit')).toBe('true');
    expect(q('[data-node="dept:engineering"]').getAttribute('data-dim')).toBe('true');
    expect(q('[data-node="ceo"]').getAttribute('data-dim')).toBe('true');
    expect(pillNamed('brand-review').parentElement!.getAttribute('data-dim')).toBe('true');
    expect(pill.parentElement!.getAttribute('data-lit')).toBe('true');
    act(() => pill.blur());
    expect(q('.oc-stage').getAttribute('data-hot')).toBeNull();
    expect(q('[data-node="cos"]').getAttribute('data-lit')).toBeNull();
  });

  it('its links turn solid, the others are dimmed', () => {
    mount({ show: true });
    act(() => pillNamed('brand-review').focus());
    const on = qa('.oc-skill-link[data-on="true"]');
    expect(on.length).toBe(2);
    expect(qa('.oc-skill-link[data-dim="true"]').length).toBeGreaterThan(0);
  });

  it('focusing a department node lights its skills', () => {
    mount({ show: true });
    act(() => q('[data-node="dept:design-brand"]').focus());
    expect(pillNamed('brand-review').parentElement!.getAttribute('data-lit')).toBe('true');
    expect(pillNamed('notes').parentElement!.getAttribute('data-dim')).toBe('true');
    expect(q('[data-node="dept:design-brand"]').getAttribute('data-lit')).toBe('true');
  });

  it('without "Show skills" a node highlights nothing', () => {
    mount({ show: false });
    act(() => q('[data-node="dept:design-brand"]').focus());
    expect(q('.oc-stage').getAttribute('data-hot')).toBeNull();
  });
});

describe('the node menu', () => {
  it('has a "Skills" item for the chief of staff and each department that opens the panel', () => {
    mount();
    const dept = q('[data-node="dept:engineering"]');
    act(() => dept.focus());
    press(dept, 'ContextMenu');
    const item = qa('[role="menuitem"]').find((i) => i.textContent === 'Skills')!;
    expect(item).toBeTruthy();
    click(item);
    expect(onOpenRole).toHaveBeenCalledWith('engineering');
    const cos = q('[data-node="cos"]');
    act(() => cos.focus());
    press(cos, 'ContextMenu');
    expect(qa('[role="menuitem"]').some((i) => i.textContent === 'Skills')).toBe(true);
  });
});

describe('density pills', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => assigned(`own-skill-${i}`));
  it('a department with more than 5 of its own shows 4 and a "+N" pill that opens its panel', () => {
    mount({ show: true, org: orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max', many(7)), roleSkills('design-brand', 'Lena')] }) });
    expect(pills().filter((p) => p.dataset.kind === 'skill')).toHaveLength(4);
    const plus = pills().find((p) => p.dataset.kind === 'plus')!;
    expect(plus.textContent).toBe('+3');
    expect(plus.getAttribute('aria-label')).toBe('3 more skills for Max. Open skills.');
    click(plus);
    expect(onOpenRole).toHaveBeenCalledWith('engineering');
  });

  it('beyond 24 pills the least used fold into "+N more skills", which opens the Skills view of the org', () => {
    const both = Array.from({ length: 40 }, (_, i) => assigned(`s${i}`));
    mount({ show: true, org: orgSkills('ACME', { roles: [roleSkills('cos', 'Ada'), roleSkills('engineering', 'Max', both), roleSkills('design-brand', 'Lena', both)] }) });
    expect(pills().length).toBeLessThanOrEqual(24);
    const more = pills().find((p) => p.dataset.kind === 'more')!;
    expect(more.textContent).toMatch(/^\+\d+ more skills$/);
    click(more);
    expect(onOpenOrg).toHaveBeenCalled();
  });
});
