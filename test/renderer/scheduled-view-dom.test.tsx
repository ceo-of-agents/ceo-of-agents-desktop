// @vitest-environment jsdom
// The read-only Scheduled view: each state, the groups, what a row can do, keyboard and focus, and its wiring in App
// (nothing of it exists while the section is off). All data is invented.
import { t } from '../../src/shared/strings';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { App } from '../../src/renderer/App';
import { CLAUDE_AI_SCHEDULED_URL, ScheduledView } from '../../src/renderer/ScheduledView';
import { FOCUSABLE } from '../../src/renderer/ui/hooks';
import type { ScheduledOwnTask, ScheduledTaskFacts, ScheduledTaskView, ScheduledTaskViewResult, ScheduledViewData, ScheduledWriteResult } from '../../src/shared/scheduled';
import type { HeldReport, ReportWord, RunReport } from '../../src/shared/scheduled-report';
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
  otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], unrecorded: { count: 0, busy: false },
  canChange: true,
  ...patch,
});

let host: HTMLDivElement;
let root: Root;
const getScheduled = vi.fn<(orgId: string, force?: boolean) => Promise<ScheduledViewData>>();
const openExternal = vi.fn(async (_url: string) => undefined);
const getScheduledStored = vi.fn<(orgId: string) => Promise<ScheduledViewData>>();
const getScheduledTask = vi.fn<(orgId: string, id: string) => Promise<ScheduledTaskViewResult>>();
const getScheduledReports = vi.fn<(orgId: string, id: string) => Promise<void>>();
const keepScheduledChange = vi.fn<(orgId: string, input: { id: string; token: string }) => Promise<ScheduledWriteResult>>();
const appListeners = new Set<(e: AppEvent) => void>();
const onEvent = (fn: (e: AppEvent) => void) => (appListeners.add(fn), () => void appListeners.delete(fn));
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
  appListeners.clear();
  getScheduledStored.mockReset();
  getScheduledStored.mockResolvedValue(full());
  getScheduledTask.mockReset();
  keepScheduledChange.mockReset();
  getScheduledReports.mockReset();
  getScheduledReports.mockResolvedValue();
  (window as unknown as { coa: unknown }).coa = { getScheduled, openExternal, getScheduledStored, getScheduledTask, getScheduledReports, keepScheduledChange, onEvent };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const view = (orgId = 'o1', onBack = () => undefined) => <ScheduledView onAddCard={() => undefined} key={orgId} orgId={orgId} cosName="Ada" chart={chart} onBack={onBack} />;
let openings = 0;
/** Opens the view afresh (another org id, so another mount) on `data`. */
async function show(data: ScheduledViewData, orgId = `o${++openings}`) {
  getScheduled.mockResolvedValue(data);
  await act(async () => root.render(view(orgId)));
  await settle();
}

const RUN_BY = 'Claude runs these tasks, even with this computer off. Open one of this org to see what its runs reported, when the app can read it.';
const READS = 'To show this list, Claude reads the names and instructions of all the tasks on your account.';
const ON_OPEN = 'The app checks only when you open this org and this page.';

/** Nothing of the parts that later work adds, and no filled button. */
function onlyReads() {
  expect(all('.ds-button--primary')).toHaveLength(0);
  const controls = all('button, [role="menuitem"]').map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');
  for (const label of controls) expect(label).not.toMatch(/^(New|Assign|Run now|Pause|Resume|Edit|Delete|Rename)\b/);
  expect(text()).not.toMatch(/Is one missing|Add it with its link|more belong|The app keeps nothing|Done(?![a-z])/);
  // Only a task of the org opens: one with no picture is not the org's.
  for (const row of rows()) if (!row.querySelector('.ds-avatar')) expect(row.classList.contains('ds-scheduled-row--open')).toBe(false);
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
    // A run Claude calls succeeded says that it finished, in plain words with no mark: never that it was done.
    const morning = rowNamed('Morning numbers');
    expect(morning.querySelector('.ds-scheduled-row__mark--text')?.textContent).toBe('Finished');
    expect(morning.querySelector('.ds-status-mark')).toBeNull();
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

  it('the last item of a row’s menu opens Claude', async () => {
    await show(full());
    await click(rowNamed('Morning numbers').querySelector('button[aria-label="More actions"]')!);
    const items = all('[role="menuitem"]');
    // No "Edit" for a task whose time the app does not have a form for.
    expect(items.map((i) => i.textContent)).toEqual(['Pause', 'Delete', 'Open on Claude']);
    await click(items[2]);
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/code/routines');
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

  it.each([['unavailable', 'Scheduled tasks are not available on this account.']] as const)('%s: an error state with the back control and the title, nothing about reading', async (reason, title) => {
    await show(full({ reason, own: [], others: null, readAt: null, account: null }));
    expect(q('.ds-empty--error .ds-empty__title')?.textContent).toBe(title);
    expect(button('Back to chat')).toBeTruthy();
    expect(q('.ds-scheduled h2')?.textContent).toBe('Scheduled');
    for (const line of [RUN_BY, READS, ON_OPEN, 'Check now']) expect(text()).not.toContain(line);
    onlyReads();
  });

  it('notSignedIn: what is missing with "Sign in" as the one filled button, nothing about reading', async () => {
    await show(full({ reason: 'notSignedIn', own: [], others: null, readAt: null, account: null }));
    expect(text()).toContain('Sign in to Claude to see your scheduled tasks');
    expect(all('.ds-button--primary').map((b) => b.textContent)).toEqual(['Sign in']);
    expect(button('Back to chat')).toBeTruthy();
    expect(q('.ds-scheduled h2')?.textContent).toBe('Scheduled');
    for (const line of [RUN_BY, READS, ON_OPEN, 'Check now']) expect(text()).not.toContain(line);
  });

  it('a task that is on with later runs missing says so on its row, never a plain good result', async () => {
    await show(full({ own: [own('a', 'Quiet lately', { lastRun: { startedAt: at(1, 9), status: 'succeeded' }, missing: { first: at(2, 9), count: 2, after: at(1, 9) } })] }));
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
    expect(order[3]).toMatch(/^Morning numbers, In charge: /);
    expect(order[4]).toBe('More actions');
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
      ...Array.from({ length: 8 }, (_, i) => [expect.stringMatching(new RegExp(`^Task ${i}: Task ${i}, In charge: `)), `Task ${i}: More actions`]).flat(),
      expect.stringMatching(/^Held: Held, In charge: /),
      'Held: More actions',
      'Ended',
      expect.stringMatching(/^Ended 1: Ended 1, In charge: /),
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

describe('what the list says about what it could not show', () => {
  const nameless: ScheduledOwnTask = { id: 'trig_secret', owner: first.id, readAt: READ, cron: '0 9 * * *', enabled: true, nextRun: at(11, 9) };

  it('a task with no name says so everywhere, and its id is nowhere', async () => {
    await show(full({ own: [nameless], others: [{ id: 'trig_other', cron: '0 9 * * *', enabled: true }], gone: [null] }));
    expect(rowNamed('Task with no name')).toBeTruthy();
    expect(q('.ds-banner--neutral')?.textContent).toContain('Task with no name is no longer on your Claude account');
    expect(document.body.innerHTML).not.toContain('trig_');
  });

  it('unreadable entries are one neutral line in the head, before what is read, with the link', async () => {
    await show(full({ unreadable: 1 }));
    const notes = () => all('.ds-scheduled__note').map((n) => n.textContent);
    expect(notes()[1]).toContain('We could not read 1 task on your account. It may be missing from this list.');
    expect(notes()[2]).toBe(READS);
    await click(q('.ds-scheduled__note button')!);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
    await show(full({ unreadable: 3 }));
    expect(notes()[1]).toContain('We could not read 3 tasks on your account. They may be missing from this list.');
  });

  it('other orgs, another account and a record that cannot be read', async () => {
    await show(full({ otherOrgs: [{ org: 'Bolt', count: 1 }, { org: 'Kite', count: 2 }], otherAccount: true, recordUnread: true }));
    expect(text()).toContain('1 more belongs to Bolt');
    expect(text()).toContain('2 more belong to Kite');
    expect(all('.ds-banner--neutral').map((b) => b.textContent)).toEqual([
      'We could not read some tasks saved in this org, so you cannot add others for now.',
      'These tasks are on another Claude account.',
    ]);
  });

  it('a record that cannot be read is never "nothing scheduled"', async () => {
    await show(full({ own: [], others: [], recordUnread: true }));
    expect(text()).not.toContain('Nothing scheduled yet');
  });

  it('uses the record’s words when there is no schedule', async () => {
    await show(full({ own: [{ id: 'r', name: 'From the record', owner: 'cos', when: 'every Monday at 08:00', readAt: null }], others: null, readAt: null, reason: 'timeout' }));
    expect(rowNamed('From the record').textContent).toContain('every Monday at 08:00');
  });

  it('can start filtered on who is in charge', async () => {
    getScheduled.mockResolvedValue(full());
    await act(async () => root.render(<ScheduledView onAddCard={() => undefined} orgId="o1" cosName="Ada" chart={chart} onBack={() => undefined} initialOwner={second.id} />));
    await settle();
    expect(q<HTMLSelectElement>('select[aria-label="In charge"]')!.value).toBe(second.id);
    expect(rowNamed('Morning numbers')).toBeUndefined();
    expect(rowNamed('Weekly review')).toBeTruthy();
  });
});

const emit = (orgId: string) => act(async () => appListeners.forEach((fn) => fn({ type: 'scheduled', orgId })));
const named = (name: string) => rowNamed(name).querySelector<HTMLButtonElement>('.ds-scheduled-row__main')!;

describe('the record changes', () => {
  it('refreshes from what the app holds, for this org only, with no new reading', async () => {
    await show(full(), 'o1');
    getScheduled.mockClear();
    getScheduledStored.mockResolvedValue(full({ own: [own('a', 'Renamed')] }));
    await emit('other');
    expect(getScheduledStored).not.toHaveBeenCalled();
    await emit('o1');
    await settle();
    expect(rowNamed('Renamed')).toBeTruthy();
    expect(getScheduled).not.toHaveBeenCalled();
  });

  it('an older answer that comes late never replaces a newer one', async () => {
    await show(full(), 'o1');
    const answers: ((d: ScheduledViewData) => void)[] = [];
    getScheduledStored.mockImplementation(() => new Promise((r) => answers.push(r)));
    await emit('o1');
    await emit('o1');
    await act(async () => answers[1](full({ own: [own('a', 'Newest')] })));
    await act(async () => answers[0](full({ own: [own('a', 'Older')] })));
    expect(rowNamed('Newest')).toBeTruthy();
    // Nor over a later reading.
    await emit('o1');
    getScheduled.mockResolvedValue(full({ own: [own('a', 'Read now')] }));
    await click(button('Check now'));
    await settle();
    await act(async () => answers[2](full({ own: [own('a', 'Before the reading')] })));
    expect(rowNamed('Read now')).toBeTruthy();
  });

  it('a change during a reading is picked up when it ends', async () => {
    let done: (d: ScheduledViewData) => void = () => undefined;
    getScheduled.mockReturnValue(new Promise((r) => (done = r)));
    getScheduledStored.mockResolvedValue(full({ own: [own('a', 'After the change')] }));
    await act(async () => root.render(view('o1')));
    await emit('o1');
    expect(getScheduledStored).not.toHaveBeenCalled();
    await act(async () => done(full()));
    await settle();
    expect(rowNamed('After the change')).toBeTruthy();
  });
});

const view_ = (patch: Partial<ScheduledTaskView> = {}, task: Partial<ScheduledOwnTask> = {}): ScheduledTaskViewResult => ({
  ok: true,
  detail: {
    task: own('a', 'Morning numbers', { connectors: [], repositories: [], lastRun: { startedAt: at(10, 9), status: 'succeeded', url: 'https://claude.ai/code/session_1' }, ...task }),
    runs: [{ startedAt: at(10, 9), status: 'succeeded', url: 'https://claude.ai/code/session_1' }, { startedAt: at(9, 9), status: 'failed', url: 'https://example.com/run' }],
    approvedOn: '2027-03-01',
    approvedAccount: 'same',
    stated: { reads: 'The numbers page', never: 'Delete' },
    instructions: 'Read **this** <a href="https://example.com">page</a>.',
    matches: true,
    canChange: true,
    ...patch,
  },
});
async function open(result: ScheduledTaskViewResult, data: Partial<ScheduledViewData> = {}) {
  getScheduledTask.mockResolvedValue(result);
  await show(full(data), `d${++openings}`);
  named('Morning numbers').focus();
  await click(named('Morning numbers'));
  await settle();
}
const detailText = () => q('.ds-scheduled-detail')?.textContent ?? '';
const labels = () => all('.ds-scheduled-detail .ds-fact-list__row > dt').map((d) => d.textContent);
const esc = () => act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));

describe('one task opened', () => {
  it.each(['read', 'notKnown', 'before', 'asIs'] as const)('says under the one in charge what the task knows of that department: %s', async (ownerRules) => {
    await open(view_({ ownerRules }));
    expect(detailText()).toContain(t(`scheduled.owner.${ownerRules}`, { owner: first.displayName }));
  });

  it('says nothing of it with no word from the app', async () => {
    await open(view_());
    for (const rules of ['read', 'notKnown', 'before', 'asIs']) expect(detailText()).not.toContain(t(`scheduled.owner.${rules}`, { owner: first.displayName }));
  });

  it('head, runs and what it does; the heading has the focus and only the actions that exist are offered', async () => {
    await open(view_());
    expect(getScheduledTask).toHaveBeenCalledWith(expect.any(String), 'a');
    const h = q('.ds-scheduled-detail h2')!;
    expect(h.textContent).toBe('Morning numbers');
    expect(document.activeElement).toBe(h);
    expect(detailText()).toContain(`In charge: ${first.displayName}`);
    expect(q('.ds-scheduled-detail__owner')!.parentElement!.textContent).not.toContain('explains the result');
    expect(detailText()).toContain('Next: tomorrow at 09:00');
    expect(detailText()).toContain('This list may be missing some runs.');
    expect(all('.ds-run').map((r) => r.querySelector('.ds-run__status .ds-status-mark__label')!.textContent)).toEqual(['Finished', 'Failed']);
    // Only a claude.ai address is a link.
    expect(all<HTMLAnchorElement>('.ds-scheduled-detail a').map((a) => a.href)).toEqual(['https://claude.ai/code/session_1']);
    await click(q('.ds-run a')!);
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/code/session_1');
    expect(labels()).toEqual(['Runs on', 'Knows', 'When', 'Can use', 'Claude account', 'Reads', 'Must not']);
    expect(detailText()).toContain('The instructions you approved, not the org');
    expect(detailText()).toContain("No connector, only Claude's own tools");
    expect(detailText()).toContain('sam@example.com');
    expect(detailText()).toContain('These are requests, not locks.');
    expect(detailText()).toContain('Claude works from these instructions.');
    expect(detailText()).toContain('Approved on 1 Mar 2027');
    expect(detailText()).not.toContain('It uses your accounts');
    expect(q('.ds-plain-text')!.textContent).toBe('Read **this** <a href="https://example.com">page</a>.');
    const controls = all('.ds-scheduled-detail button').map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');
    expect(controls).toContain('Pause');
    // What later work adds is not drawn.
    for (const label of controls) expect(label).not.toMatch(/^(Resume|Edit|Delete|Rename|Run now|Schedule again)/);
    expect(all('.ds-scheduled .ds-button--primary')).toHaveLength(0);
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    expect(all('[role="menuitem"]').map((i) => i.textContent)).toEqual(['Open on Claude', 'Delete']);
  });

  it.each([
    ['no words can say it', { cron: '*/5 * * * *' }, ['As written on Claude: */5 * * * *'], true],
    ['the words carry no time', { cron: '0 9 * * 1-5', nextRun: undefined }, ['Every weekday', 'As written on Claude: 0 9 * * 1-5'], true],
    ['there is no schedule', { cron: undefined, once: undefined }, ['Not known'], false],
    ['the one time cannot be read', { cron: undefined, once: 'soon' }, ['Not known'], false],
  ])('always says when: %s', async (_name, facts, texts, late) => {
    await open(view_({}, facts));
    const row = all('.ds-scheduled-detail .ds-fact-list__row').find((r) => r.querySelector('dt')!.textContent === 'When')!;
    const dd = row.querySelector('dd')!.textContent!;
    for (const s of texts) expect(dd).toContain(s);
    expect(dd.includes("It can start a few minutes late.")).toBe(late);
  });

  it('a task with the org says so, with what it works from', async () => {
    await open(view_({ orgRepo: true }, { repositories: ['example/notes'] }));
    expect(labels()).toContain('Knows');
    expect(detailText()).toContain('The whole org, up to date at every run');
    expect(detailText()).toContain('As of the last sync of this org.');
    expect(detailText()).toContain("Claude works from these instructions and the org's rules.");
    expect(detailText()).toContain('It could also reveal information about the org.');
    expect(detailText()).not.toContain('from its repositories');
    expect(detailText()).not.toContain('Information about the org could end up');
  });

  it('warns when a task with the org has a connector', async () => {
    await open(view_({ orgRepo: true }, { repositories: ['example/notes'], connectors: ['mail'] }));
    expect(detailText()).toContain('Information about the org could end up where this task writes, and others could see it.');
  });

  it('a change that gives it the org asks for the choice, and is then kept', async () => {
    const change = { token: 't1', repositories: { now: ['example/notes'], approved: [] } };
    const chooseScheduledOrg = vi.fn(async () => ({ ok: true }));
    Object.assign((window as unknown as { coa: object }).coa, { chooseScheduledOrg, getScheduledOrgAccess: async () => ({ state: 'ready', repository: 'example/notes', visibility: 'private', account: 'sam@example.com' }) });
    await open(view_({ matches: false, change, orgRepo: true, orgChosen: false }, { repositories: ['example/notes'] }));
    expect(detailText()).toContain('You have not yet chosen to share this org with Claude.');
    getScheduledTask.mockResolvedValue(view_({ matches: false, change, orgRepo: true, orgChosen: true }, { repositories: ['example/notes'] }));
    await click(button('Choose'));
    await click(button('Use the whole org'));
    await settle();
    expect(chooseScheduledOrg).toHaveBeenCalled();
    expect(detailText()).not.toContain('You have not yet chosen');
    keepScheduledChange.mockResolvedValue({ ok: true });
    await click(button('Keep the change'));
    expect(keepScheduledChange).toHaveBeenCalledWith(expect.any(String), { id: 'a', token: 't1' });
  });

  it('a task with the org says what is not synced; "Sync now" syncs and reads it again', async () => {
    const sync = vi.fn(async (_org: string) => undefined as void);
    Object.assign((window as unknown as { coa: object }).coa, { sync });
    const SAID = 'Some changes are not synced yet: the next run will not see them.';
    await open(view_({ orgRepo: true, unsynced: true }, { repositories: ['example/notes'] }));
    expect(detailText()).toContain(SAID);
    // A sync that fails says nothing new: the line stays.
    sync.mockRejectedValueOnce(new Error('offline'));
    await click(button('Sync now'));
    await settle();
    expect(detailText().split(SAID)).toHaveLength(2);
    getScheduledTask.mockClear();
    getScheduledTask.mockResolvedValue(view_({ orgRepo: true, unsynced: false }, { repositories: ['example/notes'] }));
    await click(button('Sync now'));
    await settle();
    expect(sync).toHaveBeenLastCalledWith(expect.any(String));
    expect(getScheduledTask).toHaveBeenCalled();
    expect(detailText()).not.toContain(SAID);
  });

  it.each([null, undefined, false])('says nothing of syncing when that is %s', async (unsynced) => {
    await open(view_({ orgRepo: true, unsynced }, { repositories: ['example/notes'] }));
    expect(detailText()).not.toContain('not synced');
  });

  it('a change refused for want of the choice says so once, with the way to choose', async () => {
    await open(view_({ matches: false, change: { token: 't1', instructions: { now: 'New', approved: 'Old' } } }));
    keepScheduledChange.mockResolvedValue({ ok: false, error: 'orgNotChosen' });
    await click(button('Keep the change'));
    await settle();
    expect(detailText().split('You have not yet chosen to share this org with Claude.')).toHaveLength(2);
    expect(button('Choose')).toBeTruthy();
  });

  it('connectors are read only, "Not known", with what they can reach', async () => {
    await open(view_({ approvedAccount: 'other' }, { connectors: ['mail'] }));
    expect(labels()).toEqual(['Runs on', 'Knows', 'When', 'Claude account', 'Can use', 'Reads', 'Must not']);
    expect(all('.ds-fact-list__line').map((l) => l.textContent)).toEqual(['mailNot known']);
    expect(q('.ds-scheduled-detail input')).toBeNull();
    expect(detailText()).toContain('Another Claude account');
    expect(detailText()).not.toContain('sam@example.com');
    expect(detailText()).toContain('It uses your accounts');
    expect(detailText()).toContain('If it reads what other people wrote');
    expect(detailText()).toContain('it could also reach the other connectors');
  });

  it('names the repositories it has, where "Knows" would be', async () => {
    await open(view_({}, { repositories: ['o/r', 'o/s'] }));
    expect(labels()).toEqual(['Runs on', 'Repositories', 'When', 'Can use', 'Claude account', 'Reads', 'Must not']);
    expect(detailText()).toContain('o/r');
    expect(detailText()).toContain('o/s');
    expect(detailText()).not.toContain('The instructions you approved, not the org');
  });

  it('connectors and repositories the read did not give are "Not known", with the lines of a task with connectors', async () => {
    await open(view_({}, { connectors: undefined, repositories: undefined }));
    expect(labels()).toEqual(['Runs on', 'When', 'Claude account', 'Can use', 'Repositories', 'Reads', 'Must not']);
    const values = all('.ds-scheduled-detail .ds-fact-list__row').filter((r) => ['Can use', 'Repositories'].includes(r.querySelector('dt')!.textContent!)).map((r) => r.querySelector('dd')!.textContent);
    // Each says, on its own line, that Claude did not tell us.
    expect(values).toEqual(Array(2).fill('Not knownClaude did not tell us this. Check it on Claude.'));
    expect(detailText()).toContain('It uses your accounts');
    expect(detailText()).toContain('If it reads what other people wrote');
    expect(detailText()).toContain('it could also reach the other connectors');
    expect(detailText()).not.toContain("No connector, only Claude's own tools");
  });

  it.each([
    ['does not match', { matches: false }, {}],
    ['cannot be compared', { matches: null }, {}],
    ['has a repository', {}, { repositories: ['o/r'] }],
  ] as const)('says nothing about what it knows when it %s', async (_case, patch, facts) => {
    await open(view_(patch, facts as Partial<ScheduledOwnTask>));
    expect(labels()).not.toContain('Knows');
  });

  it('a run that is not confirmed says so with the link to Claude, never that it did not run', async () => {
    await open(view_({ runs: [] }, { lastRun: undefined, nextRun: at(9, 9) }));
    expect(all('.ds-run')).toHaveLength(1);
    expect(q('.ds-run')!.textContent).toMatch(/Not confirmed.*We cannot confirm it ran at .*09:00( AM)?\.Check on Claude/);
    expect(detailText()).not.toMatch(/did not run|not run|never ran|missed/i);
    await click(all<HTMLButtonElement>('.ds-run button')[0]);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
  });

  it('no run yet, and ten runs before "Show earlier runs"', async () => {
    await open(view_({ runs: [] }, { lastRun: undefined }));
    expect(detailText()).toContain('No run found yet.');
    getScheduledTask.mockResolvedValue(view_({ runs: Array.from({ length: 12 }, (_, i) => ({ startedAt: at(10 - (i % 9), 9 - (i > 8 ? 1 : 0)), status: 'succeeded' })) }));
    await emit(`d${openings}`);
    await settle();
    expect(all('.ds-run')).toHaveLength(10);
    await click(button('Show earlier runs'));
    expect(all('.ds-run')).toHaveLength(12);
  });

  const lately = (missing: ScheduledOwnTask['missing']) => ({ own: [own('a', 'Morning numbers', { canRun: true, missing })] });
  const MISSING = { first: at(10, 9), count: 1 };

  it('a run not found has its banner with the words of the card, from the list', async () => {
    await open(view_(), lately(MISSING));
    const banner = q('.ds-scheduled-detail .ds-banner')!;
    expect(banner.textContent).toContain('Morning numbers: no run found for today at 09:00');
    expect(banner.textContent).toContain('It was due then, but we found no run on Claude.');
    await click([...banner.querySelectorAll('button')].find((b) => b.textContent === 'Check on Claude')!);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('more than one planned time after a known run says since when', async () => {
    await open(view_(), lately({ first: at(2, 9), count: 2, after: at(1, 9) }));
    const banner = q('.ds-scheduled-detail .ds-banner')!;
    expect(banner.textContent).toContain('Morning numbers: no run found after 1 March');
    expect(banner.textContent).toContain('It was due more than once since then');
  });

  it('"Run now" asks first, with focus on Cancel, and sends nothing on Cancel', async () => {
    const runScheduledTask = vi.fn(async () => ({ ok: true, running: false, recordSaved: true }));
    (window as unknown as { coa: Record<string, unknown> }).coa.runScheduledTask = runScheduledTask;
    await open(view_({}, { canRun: true }), lately(MISSING));
    await click(button('Run now'));
    await settle();
    const bar = q('.ds-scheduled-detail .ds-confirm-bar')!;
    expect(bar.textContent).toMatch(/We found no run for today at 09:00( AM)?, but there may have been one\. Running now may do the same things twice\./);
    expect(document.activeElement?.textContent).toBe('Cancel');
    await click(document.activeElement!);
    await settle();
    expect([q('.ds-confirm-bar'), runScheduledTask.mock.calls]).toEqual([null, []]);
    await click(button('Run now'));
    await settle();
    await click([...q('.ds-confirm-bar')!.querySelectorAll('button')].find((b) => b.textContent === 'Run now')!);
    expect(runScheduledTask.mock.calls).toEqual([[expect.any(String), { id: 'a' }]]);
  });

  const change = { token: 't1', instructions: { now: 'New text', approved: 'Old text' }, connectors: { now: ['mail'], approved: ['mail'], address: true as const }, when: { now: { cron: '0 9 * * *', nextRun: at(11, 9) }, approved: { cron: '0 7 * * *' } } };

  it('shows each change and keeps it, then reads again and moves focus to the heading', async () => {
    await open(view_({ matches: false, change }));
    const banner = () => q('.ds-scheduled-detail .ds-banner');
    expect(banner()!.textContent).toContain('Changed on Claude since you approved it');
    expect(all('.ds-fact-list__change dd').map((d) => d.textContent)).toEqual(['New text', 'Old text', expect.stringMatching(/^Every day at (09:00|9:00)/), expect.stringMatching(/^Every day at (07:00|7:00)/), 'mail', 'mail']);
    expect(banner()!.textContent).toContain('A connector has the same name but another address.');
    keepScheduledChange.mockResolvedValue({ ok: true });
    getScheduledStored.mockResolvedValue(full());
    getScheduledTask.mockResolvedValue(view_());
    await click(button('Keep the change'));
    await settle();
    expect(keepScheduledChange).toHaveBeenCalledWith(expect.any(String), { id: 'a', token: 't1' });
    expect(banner()).toBeNull();
    expect(document.activeElement).toBe(q('.ds-scheduled-detail h2'));
    expect(q('[role="status"].ds-visually-hidden')!.textContent).toBe('The change is kept.');
  });

  it('cannot be kept without a token', async () => {
    await open(view_({ matches: false, change: { ...change, token: null } }));
    expect(button('Keep the change')).toBeUndefined();
  });

  it('busy while keeping, and one call only', async () => {
    await open(view_({ matches: false, change }));
    let done: (r: ScheduledWriteResult) => void = () => undefined;
    keepScheduledChange.mockReturnValue(new Promise((r) => (done = r)));
    await click(button('Keep the change'));
    const pressed = all<HTMLButtonElement>('.ds-banner button')[0];
    expect(pressed.getAttribute('aria-busy')).toBe('true');
    await click(pressed);
    expect(keepScheduledChange).toHaveBeenCalledTimes(1);
    await act(async () => done({ ok: true }));
  });

  it.each(['changed', 'closedOrg', 'recordUnread', 'readFailed', 'writeFailed', 'orgRepo', 'builtIn', 'cut', 'noInstructions', 'thrown'] as const)('a failure (%s) is said in a sentence, and nothing is approved again', async (error) => {
    await open(view_({ matches: false, change }));
    if (error === 'thrown') keepScheduledChange.mockRejectedValue(new Error('no'));
    else keepScheduledChange.mockResolvedValue({ ok: false, error });
    getScheduledTask.mockResolvedValue(view_({ matches: false, change: { ...change, token: 't2' } }));
    await click(button('Keep the change'));
    await settle();
    // The sentence, without the button a refused task also has.
    const said = q('.ds-banner--danger')!.textContent!.replace(/Check on Claude$/, '');
    expect(said).toMatch(/^[A-Z].+\.$/);
    expect(said).not.toContain('scheduled.');
    expect(keepScheduledChange).toHaveBeenCalledTimes(1);
    expect(getScheduledTask).toHaveBeenCalledTimes(2);
  });

  it('a task that cannot be approved as it is offers Check on Claude', async () => {
    await open(view_({ matches: false, change }));
    keepScheduledChange.mockResolvedValue({ ok: false, error: 'builtIn' });
    await click(button('Keep the change'));
    await settle();
    openExternal.mockClear();
    await click([...q('.ds-banner--danger')!.querySelectorAll('button')].find((b) => b.textContent === 'Check on Claude')!);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('a change that could not be written has no button', async () => {
    await open(view_({ matches: false, change }));
    keepScheduledChange.mockResolvedValue({ ok: false, error: 'writeFailed' });
    await click(button('Keep the change'));
    await settle();
    expect(q('.ds-banner--danger button')).toBeNull();
  });

  it('loading, then a failure with Try again', async () => {
    let done: (r: ScheduledTaskViewResult) => void = () => undefined;
    getScheduledTask.mockReturnValue(new Promise((r) => (done = r)));
    await show(full());
    await click(named('Morning numbers'));
    expect(q('.ds-scheduled-detail h2')?.textContent).toBe('Morning numbers');
    expect(q('.ds-scheduled-detail [aria-busy="true"]')).not.toBeNull();
    expect(q('.ds-run')).toBeNull();
    await act(async () => done({ ok: false, reason: 'timeout' }));
    expect(q('.ds-banner')!.textContent).toContain('We could not check your tasks on Claude');
    getScheduledTask.mockResolvedValue(view_());
    await click(button('Try again'));
    await settle();
    expect(q('.ds-banner')).toBeNull();
    expect(all('.ds-run')).toHaveLength(2);
  });

  it('a late answer for another task is ignored', async () => {
    const answers: ((r: ScheduledTaskViewResult) => void)[] = [];
    getScheduledTask.mockImplementation(() => new Promise((r) => answers.push(r)));
    await show(full());
    await click(named('Morning numbers'));
    await click(button('All scheduled tasks'));
    await click(named('Weekly review'));
    await act(async () => answers[0](view_()));
    expect(q('.ds-scheduled-detail h2')?.textContent).toBe('Weekly review');
    expect(q('.ds-run')).toBeNull();
  });

  it('Back and Escape return to the row; an open menu closes first', async () => {
    await open(view_());
    await click(button('All scheduled tasks'));
    expect(q('.ds-scheduled-detail')).toBeNull();
    expect(document.activeElement).toBe(named('Morning numbers'));
    await click(named('Morning numbers'));
    await settle();
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    await act(async () => void q('[role="menuitem"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(q('.ds-scheduled-detail')).not.toBeNull();
    q<HTMLElement>('.ds-scheduled-detail h2')!.focus();
    await esc();
    await settle();
    expect(q('.ds-scheduled-detail')).toBeNull();
    expect(document.activeElement).toBe(named('Morning numbers'));
  });

  it('a task that leaves the list takes its detail with it, and focus goes to the heading', async () => {
    await open(view_());
    getScheduledStored.mockResolvedValue(full({ own: [], gone: ['Morning numbers'] }));
    await emit(`d${openings}`);
    await settle();
    expect(q('.ds-scheduled-detail')).toBeNull();
    expect(document.activeElement).toBe(q('.ds-scheduled > div h2'));
  });
});

describe('what a run reported', () => {
  const HOSTILE = '**bold** <img src=x onerror=alert(1)> [link](https://example.com) <button>Run</button>';
  const REPORT: RunReport = { outcome: 'done', read: 1, period: { from: '2027-03-09', to: '2027-03-10T08:00' }, changed: 2, skipped: 1, unsure: 0, marker: 'none', where: 'https://example.com/page', proposes: HOSTILE, summary: HOSTILE };
  const url = 'https://claude.ai/code/session_1';
  const ran = (word: ReportWord | null, held: HeldReport, status = 'succeeded') => ({ startedAt: at(10, 9), status, url, session: 'cse_1', report: { word, held } });
  const show_ = (run: ScheduledTaskView['runs'][number]) => open(view_({ runs: [run] }, { lastRun: run }));
  const label = () => q('.ds-run .ds-status-mark__label')!.textContent;
  const unfold = () => click(q('.ds-run__toggle')!);

  it.each([
    ['done', 'Done', 'fine'],
    ['nothing', 'Nothing to do', 'fine'],
    ['check', 'Check this', 'action'],
    ['failed', 'Failed', 'failed'],
  ] as const)('says %s', async (word, text_, tone) => {
    await show_(ran(word, { kind: 'report', report: REPORT }));
    expect(label()).toBe(text_);
    expect(q(`.ds-run .ds-status-mark--${tone}`)).not.toBeNull();
  });

  it('shows the report with every text of the run as written, and only the run’s own link', async () => {
    await show_(ran('done', { kind: 'report', report: REPORT }));
    await unfold();
    const body = q('.ds-run__body')!;
    expect(body.textContent).toContain('What the run reported');
    expect(body.textContent).toMatch(/1 item, from 9 Mar 2027 to 10 Mar, 08:00/);
    for (const line of ['2 changes', 'https://example.com/page', 'Left alone', '1 item', 'Unsure about', 'Nothing', 'What it asks', HOSTILE]) expect(body.textContent).toContain(line);
    expect(q('.ds-run')!.textContent).toContain(HOSTILE);
    expect(all('.ds-run img, .ds-run__body button, .ds-run strong')).toHaveLength(0);
    expect(all<HTMLAnchorElement>('.ds-run a').map((a) => a.href)).toEqual([url]);
    expect(body.querySelector('a')!.textContent).toContain('Open the full run');
  });

  it('says the word on the row of the list too, and later runs missing win over a good one only', async () => {
    const report: HeldReport = { kind: 'report', report: REPORT };
    const old = (word: ReportWord) => ({ ...ran(word, report), startedAt: at(1, 9) });
    const missing = { first: at(2, 9), count: 2, after: at(1, 9) };
    await show(full({ own: [own('a', 'Fresh', { lastRun: ran('done', report) }), own('b', 'Old', { lastRun: old('done'), missing }), own('c', 'Old check', { lastRun: old('check'), missing })] }));
    expect(rowNamed('Fresh').textContent).toContain('Done');
    expect(rowNamed('Old').textContent).toContain('later runs not confirmed');
    expect(rowNamed('Old check').textContent).toContain('Check this');
  });

  it('shows a moment no clock has as written', async () => {
    await show_(ran('done', { kind: 'report', report: { ...REPORT, period: { from: '2027-03-09T08:00:99', to: '2027-03-10' } } }));
    await unfold();
    expect(q('.ds-run__body')!.textContent).toContain('from 2027-03-09T08:00:99 to 10 Mar 2027');
  });

  it('quotes a text with no report, and says when only part of it is shown', async () => {
    await show_(ran(null, { kind: 'quote', text: HOSTILE, cut: true }));
    expect(label()).toBe('Finished');
    await unfold();
    expect(q('.ds-run__quote')!.textContent).toBe(HOSTILE);
    expect(all('.ds-run img, .ds-run__body button')).toHaveLength(0);
    expect(q('.ds-run__recorded')!.textContent).toBe('Only part of it is shown. For the rest, choose “Open the full run”.');
    expect(all<HTMLAnchorElement>('.ds-run a').map((a) => a.href)).toEqual([url]);
  });

  it('says a report could not be read, and keeps the link', async () => {
    await show_(ran(null, { kind: 'unread' }));
    expect(q('.ds-run__toggle')).toBeNull();
    expect(q('.ds-run')!.textContent).toContain('We could not read the report of this run.');
    expect(q<HTMLAnchorElement>('.ds-run a')!.href).toBe(url);
  });

  it('says nothing is done without a report, and "Not known" for a run that exists in an unknown state', async () => {
    await show_({ startedAt: at(10, 9), status: 'archived', url, session: 'cse_1' });
    expect(label()).toBe('Not known');
    expect(q('.ds-run')!.textContent).not.toContain('We could not read');
    expect(q<HTMLAnchorElement>('.ds-run a')!.href).toBe(url);
    expect(detailText()).not.toMatch(/Done(?![a-z])/);
  });

  it('asks for the reports once, after the task, with a quiet line while they are read', async () => {
    let done = () => undefined as void;
    getScheduledReports.mockReturnValue(new Promise<void>((r) => (done = r)));
    await open(view_());
    expect(getScheduledReports).toHaveBeenCalledTimes(1);
    expect(detailText()).toContain('Reading what the runs reported');
    await act(async () => done());
    expect(detailText()).not.toContain('Reading what the runs reported');
    await emit(`d${openings}`);
    await settle();
    expect(getScheduledReports).toHaveBeenCalledTimes(1);
  });
});

describe('results in the org', () => {
  const url = 'https://claude.ai/code/session_1';
  const api_ = () => (window as unknown as { coa: Record<string, unknown> }).coa;
  const ran = (facts: Partial<ScheduledTaskView['runs'][number]> = {}) => ({ startedAt: at(10, 9), status: 'succeeded', url, session: 'cse_1', recorded: { at: at(10, 10) }, ...facts });
  const show_ = (run: ScheduledTaskView['runs'][number]) => open(view_({ runs: [run] }, { lastRun: run }));
  const unfold = () => click(q('.ds-run__toggle')!);
  const quote = (cut?: true): HeldReport => ({ kind: 'quote', text: 'Words.', ...(cut ? { cut } : {}) });

  it('says a run is recorded, with when, and opens the note; a failure to open is said', async () => {
    const openScheduledNote = vi.fn(async () => true);
    api_().openScheduledNote = openScheduledNote;
    await show_(ran({ report: { word: null, held: quote() } }));
    await unfold();
    expect(q('.ds-run__recorded')!.textContent).toMatch(/^Recorded in the org 10 Mar.*10:00( AM)?Open the note$/);
    await click(button('Open the note'));
    expect(openScheduledNote).toHaveBeenCalledWith(expect.any(String), 'a');
    expect(detailText()).not.toContain('could not be opened');
    openScheduledNote.mockResolvedValue(false);
    await click(button('Open the note'));
    await settle();
    expect(detailText()).toContain('The note could not be opened.');
    expect(all('[role="status"]').some((x) => x.textContent === 'The note could not be opened.')).toBe(true);
  });

  it('keeps the line of a cut quote beside it, and says it with no time', async () => {
    await show_(ran({ recorded: {}, report: { word: null, held: quote(true) } }));
    await unfold();
    expect(q('.ds-run__recorded')!.textContent).toBe('Only part of it is shown. For the rest, choose “Open the full run”. Recorded in the orgOpen the note');
  });

  it('says it on a row that does not open, with the note when there is no link to the run', async () => {
    await show_(ran({ recorded: {} }));
    expect(q('.ds-run')!.textContent).toContain('Recorded in the org');
    expect(q<HTMLAnchorElement>('.ds-run a')!.href).toBe(url);
    await show_(ran({ url: undefined, recorded: {} }));
    expect(q('.ds-run button')!.textContent).toBe('Open the note');
  });

  it('says nothing of a run that is not recorded', async () => {
    await show_(ran({ recorded: undefined, report: { word: null, held: quote() } }));
    await unfold();
    expect(detailText()).not.toContain('Recorded in the org');
  });

  const waiting = (count: number, busy = false) => full({ unrecorded: { count, busy } });
  const banner = () => all('.ds-banner').find((b) => b.textContent!.includes('recorded in the org yet'));
  const tryAgain = () => banner()!.querySelector('button')!;

  it('says how many results are not recorded, and nothing when all are', async () => {
    await show(waiting(1));
    expect(banner()!.textContent).toContain('1 result is not recorded in the org yet.');
    await show(waiting(3));
    expect(banner()!.textContent).toContain('3 results are not recorded in the org yet.');
    await show(waiting(0));
    expect(banner()).toBeUndefined();
  });

  it('has no button in a closed org, and a busy one while an attempt runs', async () => {
    await show({ ...waiting(2), canChange: false });
    expect(banner()!.querySelector('button')).toBeNull();
    const record = vi.fn(async () => true);
    api_().recordScheduledResults = record;
    await show(waiting(2, true));
    await click(tryAgain());
    expect(record).not.toHaveBeenCalled();
  });

  it('keeps the banner and its focus while trying again, once, and says a failure', async () => {
    let end = (_done: boolean) => undefined as void;
    const record = vi.fn(() => new Promise<boolean>((resolve) => (end = resolve)));
    api_().recordScheduledResults = record;
    await show(waiting(2));
    getScheduledStored.mockResolvedValue(waiting(0, true));
    tryAgain().focus();
    await click(tryAgain());
    await emit(`o${openings}`);
    await settle();
    await click(tryAgain());
    expect(record).toHaveBeenCalledTimes(1);
    expect(banner()!.textContent).toContain('2 results');
    expect(document.activeElement).toBe(tryAgain());
    getScheduledStored.mockResolvedValue(waiting(2));
    await act(async () => end(false));
    await settle();
    expect(banner()).toBeTruthy();
    expect(document.activeElement).toBe(tryAgain());
    expect(all('[role="status"]').some((x) => x.textContent === '2 results are not recorded in the org yet.')).toBe(true);
    getScheduledStored.mockResolvedValue(waiting(0));
    await click(tryAgain());
    await act(async () => end(true));
    await settle();
    expect(banner()).toBeUndefined();
    expect(document.activeElement).toBe(q('.ds-scheduled h1, .ds-scheduled h2'));
  });
});

describe('in the app', () => {
  const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
  const orgView: OrgView = { org, departments: chart.departments.map((d) => ({ id: d.id, agent: d.agent, persona: d.displayName, role: d.displayName })), waiting: [], frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: [] };
  const listeners = new Set<(e: AppEvent) => void>();

  async function mount(on: boolean, more: Record<string, unknown> = {}) {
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
      getScheduledTask,
      ...more,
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

  it('the line that says results were recorded opens the section; with the section off it is only a line', async () => {
    const line = { id: 'e1', kind: 'system', author: '', text: '1 result recorded in the org', time: NOW.toISOString(), action: 'openScheduled' };
    const thread = { orgId: 'o1', threadId: 'cos', busy: false, handoffsWaiting: 0, activity: null, model: 'opus', effort: 'high', runChoice: { model: null, effort: null }, runDefaults: { model: 'opus', effort: 'high' }, modelTiers: ['opus'], permissionMode: 'default', title: 'Ada', speaker: 'Ada', entries: [line], streaming: '' };
    const link = () => all('button').find((b) => b.textContent === 'Open in Scheduled');
    const stubbed = { getThread: async () => thread, getModels: async () => ({ models: null, loading: true }) };
    await mount(false, stubbed);
    expect(document.body.textContent).toContain(line.text);
    expect(link()).toBeUndefined();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(true, stubbed);
    await click(link()!);
    await settle();
    expect(open()).toBe(true);
  });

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

  it('Escape closes the detail, then the view', async () => {
    getScheduledTask.mockResolvedValue({ ok: false, reason: 'timeout' });
    await mount(true);
    await click(toggle()!);
    await settle();
    await click(named('Morning numbers'));
    await settle();
    await esc();
    await settle();
    expect(q('.ds-scheduled-detail')).toBeNull();
    expect(open()).toBe(true);
    await esc();
    await settle();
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
