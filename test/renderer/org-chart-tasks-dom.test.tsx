// @vitest-environment jsdom
// The tasks under the nodes of the org chart in a real DOM: how many are drawn, "Show all", "Show skills", a missing agent
// file, the three icons and the keyboard path. All data is invented.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgChart, type OrgChartProps } from '../../src/renderer/OrgChart';
import type { ScheduledOwnTask, ScheduledViewData } from '../../src/shared/scheduled';
import { chartFor, orgSkills } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const own = (count: number, owner = 'engineering'): ScheduledOwnTask[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${owner}-${i}`, name: `Task ${String(i).padStart(2, '0')}`, owner, readAt: null, when: 'Every day at 08:30' }));
const data = (tasks: ScheduledOwnTask[]): ScheduledViewData => ({
  account: null, own: tasks, others: null, readAt: null, reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false },
});

let host: HTMLDivElement;
let root: Root;
const onOpen = vi.fn();
const onOpenTask = vi.fn();
const onChat = vi.fn();
const onDepartment = vi.fn();

const render = (tasks: ScheduledOwnTask[], patch: Partial<OrgChartProps> = {}, show = false) =>
  act(() =>
    root.render(
      <OrgChart
        chart={chartFor()} live={null} cosName="Ada" orgPath="/hq" waitingCount={0} roles={{}} tabs={[]} askFixPending={false}
        onAskFix={noop} onCos={noop} onCeo={noop} onDepartment={onDepartment} onChat={onChat}
        scheduled={{ data: data(tasks), problems: [], onOpen, onOpenTask }}
        skills={{ orgId: 'ACME', orgName: 'ACME', org: orgSkills('ACME'), items: [], show, onShow: noop, reload: noop, onOpenRole: noop, onOpenSkill: noop, onOpenOrg: noop }}
        {...patch}
      />,
    ),
  );
const qa = (sel: string): HTMLElement[] => Array.from(host.querySelectorAll<HTMLElement>(sel));
const node = (id: string): HTMLElement => host.querySelector<HTMLElement>(`.ds-org-node[data-node-id="${id}"]`)!;
const items = () => qa('.ds-org-tasks [role="treeitem"]');
const names = () => qa('.ds-org-task__name').map((e) => e.textContent);
const showAll = () => items().find((e) => e.textContent?.startsWith('Show all'));
const icons = (id: string) => Array.from(node(id).querySelectorAll<HTMLButtonElement>('.ds-role-actions button'));
const press = (key: string, shiftKey = false) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })));

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  for (const fn of [onOpen, onOpenTask, onChat, onDepartment]) fn.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('how many tasks a node draws', () => {
  it.each([
    [0, 0, null],
    [1, 1, null],
    [3, 3, null],
    [4, 3, 'Show all 4'],
    [12, 3, 'Show all 12'],
  ])('with %i on: %i items', (count, drawn, all) => {
    render(own(count));
    expect(names()).toHaveLength(drawn);
    expect(showAll()?.textContent ?? null).toBe(all);
    expect(node('engineering').getAttribute('aria-label')?.includes(`${count} scheduled`)).toBe(count > 0);
    // The legend says it only while a task is drawn.
    expect(host.textContent?.includes('Scheduled tasks that are on.')).toBe(count > 0);
  });

  it('"Show all" opens the section filtered by the owner, and a task opens that task', () => {
    render(own(5));
    expect(showAll()!.getAttribute('aria-label')).toBe('Show all 5 scheduled tasks of Max');
    act(() => showAll()!.click());
    expect(onOpen).toHaveBeenCalledWith('engineering');
    act(() => items()[1].click());
    expect(onOpenTask).toHaveBeenCalledWith('engineering', 'engineering-1');
    expect(onDepartment).not.toHaveBeenCalled();
  });
});

describe('the three icons', () => {
  it('are clock, book and bubble on the chief of staff and every department, none on the CEO, each pressing only itself', () => {
    render([]);
    expect(icons('ceo')).toHaveLength(0);
    for (const [id, name] of [['cos', 'Ada'], ['engineering', 'Max'], ['design-brand', 'Lena']]) {
      expect(icons(id).map((b) => b.getAttribute('aria-label'))).toEqual([`Scheduled: ${name}`, `Skills: ${name}`, `Chat: ${name}`]);
      expect(icons(id).map((b) => b.textContent)).toEqual(['', '', '']);
    }
    act(() => icons('engineering')[0].click());
    expect(onOpen).toHaveBeenCalledWith('engineering');
    act(() => icons('engineering')[2].click());
    expect(onChat).toHaveBeenCalledWith('max');
    expect(onDepartment).not.toHaveBeenCalled();
  });

  it('leaves out the bubble for a missing agent file, and the clock everywhere with the section off', () => {
    const chart = chartFor();
    chart.departments[1] = { ...chart.departments[1], agentFile: { found: false, name: null, model: null } };
    render([], { chart });
    expect(icons('design-brand').map((b) => b.getAttribute('aria-label'))).toEqual(['Scheduled: Lena', 'Skills: Lena']);
    render([], { scheduled: undefined });
    expect(icons('engineering').map((b) => b.getAttribute('aria-label'))).toEqual(['Skills: Max', 'Chat: Max']);
  });
});

describe('"Show skills"', () => {
  it('draws no task while it is on, keeps the icons, and brings the tasks back when off', () => {
    render(own(2), {}, true);
    expect(names()).toHaveLength(0);
    expect(icons('engineering')).toHaveLength(3);
    render(own(2), {}, false);
    expect(names()).toHaveLength(2);
  });
});

describe('keyboard', () => {
  it('one tab stop for the tree, the icons of that node only; Down and Up walk the tasks, Left goes to the owner', () => {
    render([...own(2, 'cos'), ...own(4)]);
    const stops = () => qa('[role="tree"] [tabindex="0"], [role="tree"] button:not([tabindex="-1"])');
    expect(qa('[role="treeitem"][tabindex="0"]')).toEqual([node('cos')]);
    expect(stops().filter((e) => e.tagName === 'BUTTON').every((e) => node('cos').parentElement!.contains(e))).toBe(true);
    expect(icons('engineering').every((b) => b.tabIndex === -1)).toBe(true);
    expect(items().every((e) => e.tabIndex === -1)).toBe(true);
    // The tasks are one level below their owner.
    expect(items().map((e) => e.getAttribute('aria-level'))).toEqual(['3', '3', '4', '4', '4', '4']);

    act(() => node('cos').focus());
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    press('ArrowUp');
    press('ArrowUp');
    expect(document.activeElement).toBe(node('cos'));
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(node('engineering'));
    press('ArrowDown');
    press('ArrowLeft');
    expect(document.activeElement).toBe(node('engineering'));
  });
});
