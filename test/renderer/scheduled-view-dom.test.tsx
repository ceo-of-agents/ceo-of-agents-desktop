// @vitest-environment jsdom
// The read-only Scheduled view: each state, the groups, what a row can do, keyboard and focus, and its wiring in App
// (nothing of it exists while the section is off). All data is invented.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { App } from '../../src/renderer/App';
import { CLAUDE_AI_SCHEDULED_URL, ScheduledView } from '../../src/renderer/ScheduledView';
import { FOCUSABLE } from '../../src/renderer/ui/hooks';
import type { ScheduledOwnTask, ScheduledTaskFacts, ScheduledViewData } from '../../src/shared/scheduled';
import type { AppEvent, OrgSummary, OrgView } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2027, 2, 10, 12, 0);
const at = (day: number, hour: number): string => new Date(2027, 2, day, hour, 0).toISOString();
const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), NOW);
const [first, second] = chart.departments;
const READ = at(10, 11);

const own = (id: string, name: string, facts: Partial<ScheduledOwnTask> = {}): ScheduledOwnTask => ({ id, name, owner: first.id, readAt: READ, cron: '0 9 * * *', enabled: true, nextRun: at(11, 9), ...facts });
const ended = (n: number): ScheduledOwnTask => own(`e${n}`, `Ended ${n}`, { cron: undefined, nextRun: undefined, enabled: false, once: at(n, 9), endedReason: 'run_once_fired', lastRun: { startedAt: at(n, 9), status: 'succeeded' } });
const full = (patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({
  account: 'sam@example.com',
  own: [
    own('a', 'Morning numbers', { lastRun: { startedAt: at(10, 9), status: 'succeeded' } }),
    own('b', 'Weekly review', { owner: second.id, enabled: false, nextRun: undefined }),
    ended(1), ended(2), ended(3), ended(4),
  ],
  others: [
    { id: 'o', name: 'Press review', cron: '30 7 * * *', enabled: true, nextRun: at(11, 7), lastRun: { startedAt: at(1, 7), status: 'succeeded' } },
    { id: 'c', name: 'Built in check', kind: 'built_in', cron: '0 18 * * *', enabled: true, nextRun: at(10, 18), lastRun: { startedAt: at(9, 18) } },
  ] satisfies ScheduledTaskFacts[],
  readAt: READ,
  reason: null,
  unreadable: 0,
  gone: [],
  ...patch,
});

let host: HTMLDivElement;
let root: Root;
const getScheduled = vi.fn<(orgId: string, force?: boolean) => Promise<ScheduledViewData>>();
const openExternal = vi.fn(async (_url: string) => undefined);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const text = () => (q('.ds-scheduled')?.textContent ?? '');
const button = (label: string) => all<HTMLButtonElement>('button').find((b) => b.getAttribute('aria-label') === label || b.textContent === label)!;
const click = (el: Element) => act(async () => void (el as HTMLElement).click());
// A row on its way out (the package's list motion) is inert.
const rows = () => all('.ds-scheduled-row:not([inert])');
const rowNamed = (name: string) => rows().find((r) => r.querySelector('.ds-scheduled-row__name')?.textContent === name)!;
const groups = () => all('.ds-scheduled-group__heading').map((h) => h.textContent);

const stubs = () => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  stubs();
  getScheduled.mockReset();
  openExternal.mockClear();
  (window as unknown as { coa: unknown }).coa = { getScheduled, openExternal };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const view = (orgId = 'o1', onBack = () => undefined) => <ScheduledView key={orgId} orgId={orgId} cosName="Ada" chart={chart} onBack={onBack} />;
let openings = 0;
/** Opens the view afresh (another org id, so another mount) on `data`. */
async function show(data: ScheduledViewData, orgId = `o${++openings}`) {
  getScheduled.mockResolvedValue(data);
  await act(async () => root.render(view(orgId)));
  await settle();
}

const RUN_BY = 'Claude runs these tasks, even with this computer off. For the ones of this org, the one in charge explains how they went.';
const READS = 'To show this list, Claude reads the names and instructions of all the tasks on your account.';
const ON_OPEN = 'The app checks only when you open this org and this page.';

/** Nothing of the parts that later work adds, and no filled button. */
function onlyReads() {
  expect(all('.ds-button--primary')).toHaveLength(0);
  const controls = all('button, [role="menuitem"]').map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');
  for (const label of controls) expect(label).not.toMatch(/^(New|Assign|Run now|Pause|Resume|Edit|Delete|Rename)\b/);
  expect(text()).not.toMatch(/Is one missing|Add it with its link|more belong|The app keeps nothing|Done(?![a-z])/);
  expect(all('.ds-scheduled-row--open')).toHaveLength(0);
}

describe('states', () => {
  it('loading: the head with the two notes and skeleton rows', async () => {
    getScheduled.mockReturnValue(new Promise(() => undefined));
    await act(async () => root.render(view()));
    expect(all('.ds-scheduled__skeleton')).toHaveLength(3);
    for (const line of [RUN_BY, READS, ON_OPEN]) expect(text()).toContain(line);
    expect(text()).not.toContain('Nothing scheduled yet');
    expect(button('Back to chat')).toBeTruthy();
    onlyReads();
  });

  it('a list: account, reading time, the groups in order and their rows', async () => {
    await show(full(), 'o1');
    expect(getScheduled).toHaveBeenCalledWith('o1', false);
    expect(q('.ds-scheduled h2')?.textContent).toBe('Scheduled');
    expect(text()).toContain('On your Claude account sam@example.com');
    expect(text()).toMatch(/Checked at 11:00/);
    expect(groups()).toEqual(['On', 'Paused', 'Ended', 'On this account, not part of this org2']);
    // A run Claude calls succeeded says that it finished, with the neutral mark: never that it was done.
    const morning = rowNamed('Morning numbers');
    expect(morning.querySelector('.ds-status-mark--unknown')?.textContent).toContain('Finished');
    expect(morning.textContent).toContain('Next: tomorrow at 09:00');
    expect(morning.querySelector('.ds-avatar')).not.toBeNull();
    expect(rowNamed('Weekly review').textContent).not.toContain('Next:');
    onlyReads();
  });

  it('Ended shows three rows, then all of them, and closes', async () => {
    await show(full());
    const names = () => rows().map((r) => r.querySelector('.ds-scheduled-row__name')!.textContent).filter((n) => n!.startsWith('Ended'));
    expect(names()).toEqual(['Ended 4', 'Ended 3', 'Ended 2']);
    await click(button('Show all'));
    expect(names()).toHaveLength(4);
    const toggle = all<HTMLButtonElement>('.ds-scheduled-group__toggle')[0];
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('the other tasks are closed with their count when the org has tasks; Claude’s own is last, with a chip and only the link', async () => {
    await show(full());
    const toggle = all<HTMLButtonElement>('.ds-scheduled-group__toggle')[1];
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await click(toggle);
    const names = rows().map((r) => r.querySelector('.ds-scheduled-row__name')!.textContent);
    expect(names.slice(-2)).toEqual(['Press review', 'Built in check']);
    const other = rowNamed('Press review');
    // Two planned times have passed since its last run: it says so.
    expect(other.querySelector('.ds-status-mark--unknown')?.textContent).toContain('later runs not confirmed');
    expect(other.textContent).not.toMatch(/Finished|Done/);
    expect(other.querySelector('.ds-avatar')).toBeNull();
    expect([...other.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['More actions']);
    const builtIn = rowNamed('Built in check');
    expect(builtIn.textContent).toContain('Made by Claude');
    expect(builtIn.querySelectorAll('button')).toHaveLength(1);
    expect(builtIn.querySelector('button')!.textContent).toBe('Open on Claude, opens in the browser');
    await click(builtIn.querySelector('button')!);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
  });

  it('the only item of a row’s menu opens Claude', async () => {
    await show(full());
    await click(rowNamed('Morning numbers').querySelector('button[aria-label="More actions"]')!);
    const items = all('[role="menuitem"]');
    expect(items.map((i) => i.textContent)).toEqual(['Open on Claude']);
    await click(items[0]);
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/scheduled');
  });

  it('only outside tasks: the title of the empty state with no body or button, and the group open', async () => {
    await show(full({ own: [] }));
    expect(q('.ds-empty__title')?.textContent).toBe('Nothing scheduled yet');
    expect(q('.ds-empty__body')).toBeNull();
    expect(q('.ds-empty button')).toBeNull();
    expect(all<HTMLButtonElement>('.ds-scheduled-group__toggle')[0].getAttribute('aria-expanded')).toBe('true');
    expect(text()).toContain(READS);
    expect(text()).toContain(RUN_BY);
    onlyReads();
  });

  it('empty with no other task: no group heading', async () => {
    await show(full({ own: [], others: [] }));
    expect(q('.ds-empty__title')?.textContent).toBe('Nothing scheduled yet');
    expect(groups()).toEqual([]);
    onlyReads();
  });

  it('failed with an earlier reading: a neutral banner, the old rows without a next run, never "nothing"', async () => {
    await show(full({ reason: 'timeout', readAt: at(9, 18) }), 'o1');
    expect(q('.ds-banner--neutral')?.textContent).toContain('We could not check your tasks on Claude');
    expect(text()).toMatch(/Last checked yesterday at (18:00|06:00 PM)/);
    expect(rowNamed('Morning numbers').textContent).not.toContain('Next:');
    expect(text()).not.toContain('Nothing scheduled yet');
    await click(all<HTMLButtonElement>('.ds-banner button').find((b) => b.textContent === 'Open on Claude')!);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
    await click(all<HTMLButtonElement>('.ds-banner button').find((b) => b.textContent === 'Try again')!);
    expect(getScheduled).toHaveBeenLastCalledWith('o1', true);
    onlyReads();
  });

  it('failed with nothing read: the tasks of the record, with no heading, next run or mark', async () => {
    const record: ScheduledOwnTask = { id: 'r', name: 'From the record', owner: 'cos', cron: '0 9 * * 1', readAt: null };
    await show(full({ own: [record], others: null, readAt: null, reason: 'commandFailed' }));
    expect(groups()).toEqual([]);
    const row = q('.scheduled-unread .ds-scheduled-row')!;
    expect(row.textContent).toContain('From the record');
    expect(row.textContent).toContain('Every week');
    expect(row.querySelector('.ds-status-mark')).toBeNull();
    expect(row.textContent).not.toContain('Next:');
    expect(text()).not.toContain('Nothing scheduled yet');
    expect(text()).not.toContain('Last checked');
    onlyReads();
  });

  it('a request that fails is a failed reading too', async () => {
    getScheduled.mockRejectedValue(new Error('no'));
    await act(async () => root.render(view()));
    await settle();
    expect(text()).toContain('We could not check your tasks on Claude');
    expect(text()).not.toContain('Nothing scheduled yet');
  });

  it.each([
    ['notSignedIn', 'Sign in to Claude to see your scheduled tasks'],
    ['unavailable', 'Scheduled tasks are not available on this account.'],
  ] as const)('%s: an error state with the back control and the title, nothing about reading', async (reason, title) => {
    await show(full({ reason, own: [], others: null, readAt: null, account: null }));
    expect(q('.ds-empty--error .ds-empty__title')?.textContent).toBe(title);
    expect(button('Back to chat')).toBeTruthy();
    expect(q('.ds-scheduled h2')?.textContent).toBe('Scheduled');
    for (const line of [RUN_BY, READS, ON_OPEN, 'Check now']) expect(text()).not.toContain(line);
    onlyReads();
  });

  it('a task that is on with later runs missing says so on its row, never a plain good result', async () => {
    await show(full({ own: [own('a', 'Quiet lately', { lastRun: { startedAt: at(1, 9), status: 'succeeded' } })] }));
    const mark = rowNamed('Quiet lately').querySelector('.ds-status-mark--unknown')!;
    expect(mark.textContent).toContain('later runs not confirmed');
    expect(rowNamed('Quiet lately').textContent).not.toContain('Finished');
  });

  it('says which task left the account', async () => {
    await show(full({ gone: ['Old report'] }));
    expect(q('.ds-banner--neutral')?.textContent).toContain('Old report is no longer on your Claude account, so it left the list.');
  });
});

describe('filter and search', () => {
  const many = Array.from({ length: 10 }, (_, i) => own(`t${i}`, `Task ${i}`, i === 0 ? { owner: second.id } : {}));
  const type = (el: HTMLInputElement | HTMLSelectElement, value: string, event: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event(event, { bubbles: true }));
    });

  it('filters the org’s tasks by who is in charge, from two owners on', async () => {
    await show(full());
    const select = q<HTMLSelectElement>('select[aria-label="In charge"]')!;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Anyone in charge', first.displayName, second.displayName]);
    await type(select, second.id, 'change');
    expect(rows().map((r) => r.querySelector('.ds-scheduled-row__name')!.textContent)).toEqual(['Weekly review', 'Press review', 'Built in check']);
    await show(full({ own: [own('a', 'Alone')] }));
    expect(q('select')).toBeNull();
  });

  it('searches by name from ten tasks of the org', async () => {
    await show(full({ own: many.slice(0, 9) }));
    expect(q('input')).toBeNull();
    await show(full({ own: many }));
    const search = q<HTMLInputElement>('input[aria-label="Search by name"]')!;
    await type(search, 'task 3', 'input');
    expect(rows().filter((r) => r.textContent!.includes('Task '))).toHaveLength(1);
    await type(search, 'zzz', 'input');
    expect(text()).toContain('No task with this name');
  });
});

describe('reading and focus', () => {
  it('focuses the heading on opening', async () => {
    await show(full());
    expect(document.activeElement).toBe(q('.ds-scheduled h2'));
  });

  it('the keyboard order is back, refresh, filter, rows, then the other tasks', async () => {
    await show(full());
    const order = all<HTMLElement>('.ds-scheduled button, .ds-scheduled select, .ds-scheduled input')
      .filter((el) => !el.closest('[hidden]'))
      .map((el) => el.getAttribute('aria-label') ?? el.textContent);
    expect(order.slice(0, 3)).toEqual(['Back to chat', 'Check now', 'In charge']);
    expect(order.slice(3, 5)).toEqual(['More actions', 'More actions']);
    expect(order[order.length - 1]).toBe('On this account, not part of this org2');
    expect(all('.ds-scheduled [tabindex]').every((el) => Number(el.getAttribute('tabindex')) <= 0)).toBe(true);
  });

  it('Tab walks back, refresh, search, filter, the rows’ menus, the group headings, then the other rows', async () => {
    const many = Array.from({ length: 8 }, (_, i) => own(`t${i}`, `Task ${i}`, i === 0 ? { owner: second.id } : {}));
    await show(full({ own: [...many, own('p', 'Held', { enabled: false, nextRun: undefined }), ended(1)] }));
    await click(all<HTMLButtonElement>('.ds-scheduled-group__toggle')[1]);
    // jsdom does not move focus on Tab: the focusable elements are walked in document order, the order Tab follows with no positive tabindex.
    expect(all('.ds-scheduled [tabindex]').every((el) => Number(el.getAttribute('tabindex')) <= 0)).toBe(true);
    const walk = all<HTMLElement>(`.ds-scheduled :is(${FOCUSABLE})`).filter((el) => el.getAttribute('tabindex') !== '-1' && !el.closest('[hidden], [inert]'));
    const stops = walk.map((el) => {
      el.focus();
      expect(document.activeElement).toBe(el);
      const row = el.closest('.ds-scheduled-row')?.querySelector('.ds-scheduled-row__name')?.textContent;
      const label = el.getAttribute('aria-label') ?? el.textContent;
      return row ? `${row}: ${label}` : label;
    });
    expect(stops).toEqual([
      'Back to chat',
      'Check now',
      'Search by name',
      'In charge',
      ...Array.from({ length: 8 }, (_, i) => `Task ${i}: More actions`),
      'Held: More actions',
      'Ended',
      'Ended 1: More actions',
      'On this account, not part of this org',
      'Press review: More actions',
      'Built in check: Open on Claude, opens in the browser',
    ]);
  });

  it('a rejected forced reading keeps the rows, shows the banner and says so politely', async () => {
    await show(full());
    getScheduled.mockReset();
    // The request fails in the same tick as another update of the view (a group closes), and `finally` follows at once.
    // React then has not run a state updater yet, so the announcement must not depend on one. A real promise does not
    // give this order on demand, so the request is a hand-made one with the same three steps.
    let fail: () => void = () => undefined;
    getScheduled.mockReturnValue({
      then: () => ({
        catch: (onError: (e: Error) => void) => ({
          finally: (onEnd: () => void) => {
            fail = () => {
              all<HTMLButtonElement>('.ds-scheduled-group__toggle')[0].click();
              onError(new Error('no'));
              onEnd();
            };
          },
        }),
      }),
    } as unknown as Promise<ScheduledViewData>);
    await click(button('Check now'));
    await act(async () => fail());
    await settle();
    expect(getScheduled).toHaveBeenCalledWith(expect.any(String), true);
    expect(rowNamed('Morning numbers')).toBeTruthy();
    expect(q('.ds-banner--neutral')?.textContent).toContain('We could not check your tasks on Claude');
    expect(q('[role="status"][aria-live="polite"].ds-visually-hidden')?.textContent).toBe('We could not check your tasks on Claude');
  });

  it.each([
    ['no last run and a planned time that passed', { nextRun: at(9, 9) }],
    ['a last run with an unknown status word', { lastRun: { startedAt: at(10, 9), status: 'exploded' } }],
  ] as const)('a history that cannot be read (%s) is "Not confirmed", never done, failed or not run', async (_case, facts) => {
    await show(full({ own: [own('a', 'Unclear', facts)], others: [] }));
    expect(rowNamed('Unclear').querySelector('.ds-status-mark--unknown')?.textContent).toContain('Not confirmed');
    expect(rowNamed('Unclear').querySelector('.ds-status-mark--failed')).toBeNull();
    const screen = host.textContent ?? '';
    expect(screen).not.toMatch(/\b(Done|Failed|Finished)\b/);
    expect(screen).not.toMatch(/did not run|didn’t run|didn't run|not run|never ran|missed|skipped/i);
  });

  it('a refresh keeps the rows and the focus, starts one call only and says when it is done', async () => {
    await show(full(), 'o1');
    let done: (d: ScheduledViewData) => void = () => undefined;
    getScheduled.mockReset();
    getScheduled.mockReturnValue(new Promise((r) => (done = r)));
    const refresh = button('Check now');
    refresh.focus();
    await click(refresh);
    await click(refresh);
    expect(getScheduled).toHaveBeenCalledTimes(1);
    expect(getScheduled).toHaveBeenCalledWith('o1', true);
    expect(rowNamed('Morning numbers')).toBeTruthy();
    await act(async () => done(full({ readAt: at(10, 12) })));
    await settle();
    expect(document.activeElement).toBe(button('Check now'));
    expect(q('[role="status"][aria-live="polite"].ds-visually-hidden')?.textContent).toMatch(/^Checked at 12:00/);
  });

  it('drops a late answer for another org', async () => {
    const answers: ((d: ScheduledViewData) => void)[] = [];
    getScheduled.mockImplementation(() => new Promise((r) => answers.push(r)));
    await act(async () => root.render(view('o1')));
    await act(async () => root.render(view('o2')));
    await act(async () => answers[1](full({ own: [own('b', 'Of the second org')] })));
    await act(async () => answers[0](full({ own: [own('a', 'Of the first org')] })));
    expect(text()).toContain('Of the second org');
    expect(text()).not.toContain('Of the first org');
  });
});

describe('in the app', () => {
  const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
  const orgView: OrgView = { org, departments: chart.departments.map((d) => ({ id: d.id, agent: d.agent, persona: d.displayName, role: d.displayName })), waiting: [], frameworkVersion: null, codePrefix: 'ACM' };
  const listeners = new Set<(e: AppEvent) => void>();

  async function mount(on: boolean) {
    getScheduled.mockResolvedValue(full());
    listeners.clear();
    const known: Record<string, unknown> = {
      listOrgs: async () => ({ orgs: [org], activeOrgId: 'o1' }),
      activateOrg: async () => orgView,
      getOrgChart: async () => ({ chart, live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} } }),
      listTabs: async () => [],
      getDispatches: async () => [],
      getTips: async () => null,
      getAbout: async () => ({ scheduledSection: on }),
      onEvent: (fn: (e: AppEvent) => void) => (listeners.add(fn), () => listeners.delete(fn)),
      getScheduled,
      openExternal,
    };
    (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => null) });
    await act(async () => root.render(<App />));
    await settle();
  }
  const menu = async (command: 'scheduled' | 'org-chart' | 'close-tab') => {
    await act(async () => listeners.forEach((fn) => fn({ type: 'menu', command })));
    await settle();
  };
  const esc = async () => {
    await act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await settle();
  };
  const toggle = () => q<HTMLButtonElement>('button[aria-label="Open scheduled tasks"]');
  const open = () => !!q('.ds-scheduled');

  it('with the section off there is no toggle, the menu command does nothing and nothing is asked', async () => {
    await mount(false);
    expect(toggle()).toBeNull();
    await menu('scheduled');
    expect(open()).toBe(false);
    expect(getScheduled).not.toHaveBeenCalled();
  });

  it('the top bar toggle opens and closes it, and focus goes back to the toggle', async () => {
    await mount(true);
    // Closed, the view asks for nothing.
    expect(getScheduled).not.toHaveBeenCalled();
    toggle()!.focus();
    await click(toggle()!);
    await settle();
    expect(open()).toBe(true);
    expect(toggle()!.getAttribute('aria-pressed')).toBe('true');
    await esc();
    expect(open()).toBe(false);
    expect(document.activeElement).toBe(toggle());
    for (const leave of [() => menu('close-tab'), () => click(button('Back to chat')), () => click(toggle()!)]) {
      toggle()!.focus();
      await click(toggle()!);
      await settle();
      await leave();
      await settle();
      expect(open()).toBe(false);
      expect(document.activeElement).toBe(toggle());
    }
  });

  it('Escape closes an open row menu first, then the view', async () => {
    await mount(true);
    await click(toggle()!);
    await settle();
    const more = () => rowNamed('Morning numbers').querySelector('button[aria-label="More actions"]')!;
    await click(more());
    expect(more().getAttribute('aria-expanded')).toBe('true');
    await esc();
    expect(more().getAttribute('aria-expanded')).toBe('false');
    expect(open()).toBe(true);
    await esc();
    expect(open()).toBe(false);
  });

  it('opened from the menu with nothing focused, closing goes to the composer', async () => {
    await mount(true);
    (document.activeElement as HTMLElement | null)?.blur();
    await menu('scheduled');
    expect(open()).toBe(true);
    await esc();
    expect(open()).toBe(false);
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it('the org chart and Scheduled exclude each other, and a chat tab closes the view', async () => {
    await mount(true);
    await menu('org-chart');
    await menu('scheduled');
    expect(open()).toBe(true);
    expect(q('[role="tree"]')).toBeNull();
    await menu('org-chart');
    expect(open()).toBe(false);
    expect(q('[role="tree"]')).not.toBeNull();
    await menu('scheduled');
    await click(q('.chat-tabs [role="tab"]')!);
    await settle();
    expect(open()).toBe(false);
  });
});
