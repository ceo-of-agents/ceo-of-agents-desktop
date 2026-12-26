// @vitest-environment jsdom
// Pause, resume, a new time, delete and "Remove from this list" in the Scheduled view: what each row and the detail offer,
// the exact calls, what is said of each outcome, focus and Escape. The main process is a stub that keeps the list as it
// would after reading back. All data is invented.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { useScheduledCreate } from '../../src/renderer/scheduled-create';
import { CLAUDE_AI_SCHEDULED_URL, ScheduledView } from '../../src/renderer/ScheduledView';
import type { ScheduledActionError, ScheduledActionResult, ScheduledOwnTask, ScheduledProblem, ScheduledReapproval, ScheduledTaskViewResult, ScheduledTimeInput, ScheduledViewData } from '../../src/shared/scheduled';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2027, 2, 10, 12, 0);
const at = (day: number, hour: number, minute = 0): string => new Date(2027, 2, day, hour, minute).toISOString();
const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), NOW);
const [first] = chart.departments;

const own = (id: string, name: string, facts: Partial<ScheduledOwnTask> = {}): ScheduledOwnTask => ({
  id,
  name,
  owner: first.id,
  readAt: at(10, 11),
  cron: '30 8 * * 1',
  enabled: true,
  nextRun: at(15, 8, 30),
  time: { form: { kind: 'weekly', day: 1, at: '08:30' }, blocked: null },
  ...facts,
});
const off = { enabled: false, nextRun: undefined } as const;
const UNCONFIRMED = 'We could not confirm this change. Check the task on Claude.';
const RUN_UNCONFIRMED = 'This task may have started, but we could not confirm it. Check on Claude before you run it again. For 10 minutes, pressing again only checks.';
const done = (id: string, name: string, day: number): ScheduledOwnTask =>
  own(id, name, { ...off, cron: undefined, once: at(day, 9), lastRun: { startedAt: at(day, 9), status: 'succeeded' }, time: { form: null, blocked: 'ended' } });
const tasks = (): ScheduledOwnTask[] => [own('a', 'Numbers'), own('b', 'Review', off), done('e1', 'Old one', 1), done('e2', 'Old two', 2)];

let list: ScheduledOwnTask[];
let canChange: boolean;
const data = (): ScheduledViewData => ({ account: 'sam@example.com', own: list, others: [], readAt: at(10, 11), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], unrecorded: { count: 0, busy: false }, canChange });
const patch = (id: string, facts: Partial<ScheduledOwnTask>) => void (list = list.map((x) => (x.id === id ? { ...x, ...facts } : x)));
const drop = (id: string) => void (list = list.filter((x) => x.id !== id));

const ok = (running = false): ScheduledActionResult => ({ ok: true, running, recordSaved: true });
const no = (reason: ScheduledActionError): ScheduledActionResult => ({ ok: false, reason, running: false });

type One = (orgId: string, input: { id: string }) => Promise<ScheduledActionResult>;
const pauseScheduledTask = vi.fn<One>();
const resumeScheduledTask = vi.fn<One>();
const deleteScheduledTask = vi.fn<One>();
const dismissScheduledTask = vi.fn<One>();
const setScheduledTime = vi.fn<(orgId: string, input: ScheduledTimeInput) => Promise<ScheduledActionResult>>();
const getScheduledTask = vi.fn<(orgId: string, id: string) => Promise<ScheduledTaskViewResult>>();
const getScheduledStored = vi.fn(async () => data());
type Run = (orgId: string, input: { id: string; seenRunning?: string }) => Promise<ScheduledActionResult>;
const runScheduledTask = vi.fn<Run>();
const openExternal = vi.fn(async (_url: string) => undefined);
const withdrawScheduledApproval = vi.fn<One>();
const reapproveScheduledTask = vi.fn<(orgId: string, input: { id: string; token: string }) => Promise<ScheduledActionResult>>();
const getScheduledReapproval = vi.fn<(orgId: string, input: { id: string }) => Promise<ScheduledReapproval>>();

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const click = async (el: Element) => {
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const press = async (key: string) => {
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  await settle();
};
const rows = () => all('.ds-scheduled-row:not([inert])');
const rowNamed = (name: string) => rows().find((r) => r.querySelector('.ds-scheduled-row__name')?.textContent === name)!;
const groupOf = (name: string) => rowNamed(name).closest('.ds-scheduled-group')!.querySelector('.ds-scheduled-group__heading')!.textContent;
// A menu on its way out stays in the page for a moment.
const items = () => [...(all('[role="menu"]').at(-1)?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
const item = (label: string) => items().find((i) => i.querySelector('.ds-menu__label')?.textContent === label || i.textContent === label)!;
const more = (name: string) => rowNamed(name).querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
const menuOf = async (name: string) => {
  await click(more(name));
  return items().map((i) => i.querySelector('.ds-menu__label')?.textContent ?? i.textContent);
};
const choose = async (name: string, label: string) => {
  more(name).focus();
  await click(more(name));
  await click(item(label));
};
const status = () => all('.ds-scheduled > [role="status"]').map((s) => s.textContent).join('');
const banners = () => all('.ds-banner').map((b) => b.textContent);
const dialog = () => q('[role="dialog"], [role="alertdialog"]');
const inDialog = (label: string) => all<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button').find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!;
const field = (label: string) => {
  const found = all<HTMLLabelElement>('[role="dialog"] label').find((l) => l.textContent === label);
  return found ? (document.getElementById(found.htmlFor) as HTMLSelectElement) : null;
};
const fields = () => all('[role="dialog"] label').map((l) => l.textContent);
const pick = async (label: string, value: string) => {
  const select = field(label)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const detailButtons = () => all('.ds-scheduled-detail__actions button, .ds-scheduled-detail__more button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const detailButton = (label: string) => all<HTMLButtonElement>('.ds-scheduled-detail button').find((b) => b.textContent === label)!;
const openDetail = (name: string) => click(rowNamed(name).querySelector('.ds-scheduled-row__main')!);
const view = (id: string, task: Partial<ScheduledOwnTask> = {}): ScheduledTaskViewResult => ({
  ok: true,
  // These tasks cannot be compared, so "Edit" is the time alone; the form is in `scheduled-edit-dom.test.tsx`.
  detail: { task: { ...list.find((x) => x.id === id)!, connectors: [], repositories: [], ...task }, runs: [], approvedAccount: 'same', stated: {}, matches: true, canChange: true, edit: { ok: false, why: 'notComparable' } },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  list = tasks();
  canChange = true;
  vi.clearAllMocks();
  pauseScheduledTask.mockImplementation(async (_o, { id }) => (patch(id, off), ok()));
  resumeScheduledTask.mockImplementation(async (_o, { id }) => (patch(id, { enabled: true, nextRun: at(15, 8, 30) }), ok()));
  deleteScheduledTask.mockImplementation(async (_o, { id }) => (drop(id), ok()));
  dismissScheduledTask.mockImplementation(async (_o, { id }) => (drop(id), ok()));
  setScheduledTime.mockResolvedValue(ok());
  runScheduledTask.mockResolvedValue(ok(true));
  getScheduledTask.mockImplementation(async (_o, id) => view(id));
  (window as unknown as { coa: unknown }).coa = {
    getScheduled: async () => data(),
    getScheduledStored,
    getScheduledTask,
    pauseScheduledTask,
    resumeScheduledTask,
    deleteScheduledTask,
    dismissScheduledTask,
    setScheduledTime,
    runScheduledTask,
    openExternal,
    withdrawScheduledApproval,
    reapproveScheduledTask,
    getScheduledReapproval,
    onEvent: () => () => undefined,
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

/** Creating is on, as wherever "Edit" is offered. */
function Host({ orgId = 'o1' }: { orgId?: string }) {
  const plans = useScheduledCreate();
  return <ScheduledView orgId={orgId} cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} create={{ plans, onAsk: () => undefined, onOpenTask: () => undefined }} />;
}

async function open() {
  await act(async () => root.render(<Host />));
  await settle();
}

describe('what is offered', () => {
  it('a row that is on, paused or ended has its own menu', async () => {
    await open();
    expect(await menuOf('Numbers')).toEqual(['Pause', 'Edit', 'Delete', 'Open on Claude']);
    await press('Escape');
    expect(await menuOf('Review')).toEqual(['Resume', 'Edit', 'Delete', 'Open on Claude']);
    await press('Escape');
    expect(await menuOf('Old one')).toEqual(['Open', 'Open on Claude', 'Remove from this list']);
    expect(item('Remove from this list').textContent).toContain('It is off on Claude, which may delete it after 30 days.');
  });

  it('no Edit without a time that can be changed, no Resume in a closed org or for a time that has passed', async () => {
    canChange = false;
    list = [own('a', 'Numbers', { time: { form: null, blocked: 'closedOrg' } }), own('b', 'Review', { ...off, time: undefined }), own('c', 'Late once', { ...off, cron: undefined, once: at(9, 9) })];
    await open();
    expect(await menuOf('Numbers')).toEqual(['Pause', 'Delete', 'Open on Claude']);
    await press('Escape');
    expect(await menuOf('Review')).toEqual(['Delete', 'Open on Claude']);
    await press('Escape');
    canChange = true;
    await act(async () => root.render(<Host key="again" orgId="o2" />));
    await settle();
    expect(await menuOf('Late once')).toEqual(['Edit', 'Delete', 'Open on Claude']);
  });

  it('a task known from the record only keeps Open on Claude', async () => {
    list = [own('r', 'Recorded', { readAt: null, enabled: undefined })];
    await open();
    expect(await menuOf('Recorded')).toEqual(['Open on Claude']);
  });

  it('the detail has quiet buttons and its menu', async () => {
    await open();
    await openDetail('Numbers');
    expect(detailButtons()).toEqual(['Pause', 'Edit', 'More actions']);
    expect(all('.ds-scheduled .ds-button--primary')).toHaveLength(0);
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    expect(items().map((i) => i.textContent)).toEqual(['Open on Claude', 'Delete']);
    await press('Escape');
    expect(q('.ds-scheduled-detail')).not.toBeNull();
    await press('Escape');
    await openDetail('Old one');
    expect(detailButtons()).toEqual(['More actions']);
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    expect(items().map((i) => i.querySelector('.ds-menu__label')?.textContent ?? i.textContent)).toEqual(['Open on Claude', 'Remove from this list']);
  });
});

describe('what a task does, in words', () => {
  const texts = () => q('.ds-scheduled-detail')!.textContent!;
  const opened = async (facts: Partial<ScheduledOwnTask>) => {
    getScheduledTask.mockImplementation(async (_o, id) => view(id, facts));
    await open();
    await openDetail('Numbers');
  };

  it('one warning line for all the connectors, and the line about its repositories', async () => {
    await opened({ connectors: ['Chat', 'Mail'], repositories: ['acme/handbook'] });
    expect(all('.ds-scheduled-detail .ds-fact-list__warning').map((w) => w.textContent)).toEqual(['We could not check the connectors. If one is not connected, this task could stop.']);
    expect(texts()).toContain('Claude works from these instructions and from its repositories.');
    expect(texts()).not.toContain('Claude works from these instructions. What you write');
  });

  it('a time with no words is written as on Claude in the row and the head, never with the word cron', async () => {
    list = [own('a', 'Numbers', { cron: '*/20 * * * *', time: { form: null, blocked: null } })];
    await opened({});
    const line = 'As written on Claude: */20 * * * *';
    expect(q('.ds-scheduled-detail__when')!.textContent).toContain(line);
    expect(rowNamed('Numbers').textContent).toContain(line);
    expect(texts()).toContain('We could not put this time into words. Check it on Claude.');
    expect(document.body.textContent).not.toMatch(/\bcron\b/i);
  });

  it('a paused task with a known form is said in words, as one that is on', async () => {
    list = [own('a', 'Numbers', { enabled: false, nextRun: undefined, cron: '0 10 * * 3', time: { form: { kind: 'weekly', day: 3, at: '10:00' }, blocked: null } })];
    await opened({});
    for (const text of [rowNamed('Numbers').textContent, q('.ds-scheduled-detail__when')!.textContent, texts()]) {
      expect(text).toContain('Every Wednesday at 10:00');
      expect(text).not.toContain('As written on Claude');
    }
  });

  it('a time Claude did not say stays, as not known, under "Set on Claude"', async () => {
    await opened({ cron: undefined, once: undefined });
    const group = all('.ds-scheduled-detail .ds-fact-list')[0];
    expect(group.textContent).toContain('Set on Claude');
    expect(group.textContent).toContain('Not knownClaude did not tell us this. Check it on Claude.');
  });
});

describe('pause and resume', () => {
  it('moves the task only when the call has answered, says so and keeps the focus on the row', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    pauseScheduledTask.mockImplementation(() => new Promise((r) => (answer = r)));
    await open();
    await choose('Numbers', 'Pause');
    expect(pauseScheduledTask.mock.calls).toEqual([['o1', { id: 'a' }]]);
    expect(groupOf('Numbers')).toBe('On');
    // A second press sends nothing.
    await click(more('Numbers'));
    expect(item('Pause').getAttribute('aria-disabled')).toBe('true');
    await click(item('Pause'));
    await press('Escape');
    expect(pauseScheduledTask).toHaveBeenCalledTimes(1);
    patch('a', off);
    await act(async () => answer(ok()));
    await settle();
    expect(groupOf('Numbers')).toBe('Paused');
    expect(rowNamed('Numbers').textContent).not.toContain('Next:');
    expect(status()).toBe('Numbers is paused.');
    expect(document.activeElement).toBe(more('Numbers'));
    await choose('Numbers', 'Resume');
    expect(resumeScheduledTask.mock.calls).toEqual([['o1', { id: 'a' }]]);
    expect(groupOf('Numbers')).toBe('On');
    expect(status()).toBe('Numbers is on again.');
  });

  it('says that the run in progress will finish', async () => {
    pauseScheduledTask.mockImplementation(async (_o, { id }) => (patch(id, off), ok(true)));
    await open();
    await choose('Numbers', 'Pause');
    expect(banners()).toEqual(['NumbersThe run in progress will finish.']);
    expect(status()).toContain('The run in progress will finish.');
  });

  it.each(['notChanged', 'unconfirmed', 'readFailed'] as const)('keeps the old state on %s, with "Not confirmed" and the way to Claude', async (reason) => {
    pauseScheduledTask.mockResolvedValue(no(reason));
    await open();
    await choose('Numbers', 'Pause');
    expect(groupOf('Numbers')).toBe('On');
    expect(rowNamed('Numbers').querySelector('.ds-status-mark')!.textContent).toContain('Not confirmed');
    expect(banners()).toEqual([`NumbersCheck on Claude${UNCONFIRMED}`]);
    expect(status()).toBe(UNCONFIRMED);
    await click(all('.ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
  });

  it.each(['off', 'closedOrg', 'notFound', 'builtIn', 'otherAccount', 'account', 'notComparable', 'past', 'ended', 'writeFailed', 'changed'] as const)('has a sentence for %s', async (reason) => {
    resumeScheduledTask.mockResolvedValue(no(reason));
    await open();
    await choose('Review', 'Resume');
    const said = banners().join(' ');
    expect(said).not.toContain('scheduled.');
    expect(said.length).toBeGreaterThan(20);
    expect(status().length).toBeGreaterThan(20);
  });

  const NOT_CHOSEN = 'You have not yet chosen to share this org with Claude.';
  const orgChoice = () => {
    const chooseScheduledOrg = vi.fn(async () => ({ ok: true }));
    Object.assign((window as unknown as { coa: object }).coa, { chooseScheduledOrg, getScheduledOrgAccess: async () => ({ state: 'ready', repository: 'example/notes', visibility: 'private', account: 'sam@example.com' }) });
    return chooseScheduledOrg;
  };

  it.each(['list', 'detail'])('a resume refused for want of the choice offers it, and resumes nothing by itself (%s)', async (where) => {
    resumeScheduledTask.mockResolvedValue(no('orgNotChosen'));
    const chosen = orgChoice();
    await open();
    if (where === 'detail') {
      await openDetail('Review');
      await click(detailButton('Resume'));
    } else await choose('Review', 'Resume');
    expect(banners().join(' ')).toContain(NOT_CHOSEN);
    expect(status()).toBe(NOT_CHOSEN);
    await click(all<HTMLButtonElement>('.ds-banner button').find((b) => b.textContent === 'Choose')!);
    await click(inDialog('Use the whole org'));
    expect(chosen).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(banners().join(' ')).not.toContain(NOT_CHOSEN);
    expect(resumeScheduledTask).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('"Run now" refused for want of the choice says the same', async () => {
    list = [own('a', 'Numbers', { canRun: true })];
    runScheduledTask.mockResolvedValue(no('orgNotChosen'));
    orgChoice();
    await open();
    await choose('Numbers', 'Run now');
    expect(banners().join(' ')).toContain(NOT_CHOSEN);
    await click(all<HTMLButtonElement>('.ds-banner button').find((b) => b.textContent === 'Choose')!);
    await click(inDialog('Cancel'));
    // Closed without a choice: the message stays.
    expect(banners().join(' ')).toContain(NOT_CHOSEN);
  });

  it('a resume refused because the task changed opens its detail on the banner', async () => {
    resumeScheduledTask.mockResolvedValue(no('changed'));
    getScheduledTask.mockImplementation(async (_o, id) => {
      const result = view(id);
      if (result.ok) result.detail.change = { token: 't', instructions: { now: 'New text', approved: 'Old text' } };
      return result;
    });
    await open();
    await choose('Review', 'Resume');
    expect(q('.ds-scheduled-detail h2')!.textContent).toBe('Review');
    expect(banners().join(' ')).toContain('Changed on Claude since you approved it');
    expect(banners().join(' ')).toContain('This task is not as you approved it, so it was not resumed.');
  });

  it('the detail button stays, busy, and keeps the focus', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    pauseScheduledTask.mockImplementation(() => new Promise((r) => (answer = r)));
    await open();
    await openDetail('Numbers');
    detailButton('Pause').focus();
    await click(detailButton('Pause'));
    await click(all('.ds-scheduled-detail__actions button')[0]);
    expect(pauseScheduledTask).toHaveBeenCalledTimes(1);
    patch('a', off);
    await act(async () => answer(ok()));
    await settle();
    expect(detailButtons()[0]).toBe('Resume');
    expect(document.activeElement).toBe(detailButton('Resume'));
    expect(q('.ds-scheduled-detail__when')!.textContent).not.toContain('Next:');
  });

  it('"Changed on Claude" offers Pause, also when the change cannot be kept', async () => {
    let token: string | null = 't';
    getScheduledTask.mockImplementation(async (_o, id) => {
      const result = view(id);
      if (result.ok) result.detail.change = { token, instructions: { now: 'New text', approved: 'Old text' } };
      return result;
    });
    await open();
    await openDetail('Numbers');
    const offered = () => all('.ds-scheduled-detail .ds-banner__actions button').map((b) => b.textContent);
    expect(offered()).toEqual(['Keep the change', 'Pause']);
    await press('Escape');
    token = null;
    await openDetail('Numbers');
    expect(offered()).toEqual(['Pause']);
    await click(all('.ds-scheduled-detail .ds-banner__actions button')[0]);
    expect(pauseScheduledTask).toHaveBeenCalledWith('o1', { id: 'a' });
  });

  it('a task switched on again says so in the row and in the detail, with Delete', async () => {
    list = [own('a', 'Numbers', { switchedOn: true, lastRun: { startedAt: at(8, 8), status: 'succeeded' } })];
    await open();
    expect(rowNamed('Numbers').querySelector('.ds-status-mark--action')!.textContent).toContain('Switched on again on Claude');
    expect(rowNamed('Numbers').textContent).not.toContain('Finished');
    await openDetail('Numbers');
    const banner = all('.ds-scheduled-detail .ds-banner').find((b) => b.textContent!.includes('Switched on again'))!;
    await click(banner.querySelector('button')!);
    expect(dialog()!.textContent).toContain('Delete Numbers?');
  });
});

describe('edit', () => {
  const edit = async (name = 'Numbers') => {
    await open();
    await choose(name, 'Edit');
  };

  it('is prefilled, keeps the kind, and sends the time with what was seen', async () => {
    await edit();
    expect(dialog()!.textContent).toContain('Edit Numbers');
    expect(fields()).toEqual(['How often', 'Day', 'At']);
    expect([...field('How often')!.options].map((o) => o.textContent)).toEqual(['Every weekday', 'Every day', 'Every week', 'Every month', 'Every few hours']);
    expect(document.activeElement).toBe(field('How often'));
    expect([field('How often')!.value, field('Day')!.value, field('At')!.value]).toEqual(['weekly', '1', '08:30']);
    expect(field('At')!.options).toHaveLength(48);
    await pick('Day', '3');
    await pick('At', '10:00');
    await click(inDialog('Save'));
    expect(setScheduledTime.mock.calls).toEqual([['o1', { id: 'a', schedule: { kind: 'weekly', day: 3, at: '10:00' }, seen: { cron: '30 8 * * 1' } }]]);
    expect(dialog()).toBeNull();
    expect(status()).toBe('The new time is saved.');
    expect(document.activeElement).toBe(more('Numbers'));
  });

  it('offers the task’s own time when it is not a half hour, and days 1 to 28 with no last day', async () => {
    list = [own('a', 'Numbers', { cron: '45 8 5 * *', time: { form: { kind: 'monthly', day: 5, at: '08:45' }, blocked: null } })];
    await edit();
    expect(field('At')!.options).toHaveLength(49);
    expect(field('At')!.value).toBe('08:45');
    expect(field('Day')!.options).toHaveLength(28);
    expect(dialog()!.textContent).not.toContain('Last day');
  });

  it('counts the runs of every few hours and does not save a window with one', async () => {
    await edit();
    await pick('How often', 'hours');
    expect(fields()).toEqual(['How often', 'Every', 'From', 'To', 'Which days']);
    await pick('From', '9');
    await pick('To', '22');
    expect(q('[role="dialog"] [role="status"]')!.textContent).toBe('5 times a day');
    await pick('To', '10');
    expect(q('[role="dialog"] [role="status"]')!.textContent).toBe('Once a day');
    await click(inDialog('Save'));
    expect(setScheduledTime).not.toHaveBeenCalled();
    expect(dialog()!.textContent).toContain('Choose hours that give at least two runs a day.');
  });

  it('a one-time task has a day and a time only, and a past time sends nothing', async () => {
    list = [own('a', 'Numbers', { cron: undefined, once: at(11, 9), time: { form: { kind: 'once', date: '2027-03-11', at: '09:00' }, blocked: null } })];
    await edit();
    expect(fields()).toEqual(['Day', 'At']);
    expect(field('Day')!.options).toHaveLength(16);
    expect([...field('Day')!.options].slice(0, 2).map((o) => o.textContent)).toEqual(['Today', 'Tomorrow']);
    await pick('Day', '2027-03-10');
    await click(inDialog('Save'));
    expect(setScheduledTime).not.toHaveBeenCalled();
    expect(field('At')!.getAttribute('aria-invalid')).toBe('true');
    expect(dialog()!.textContent).toContain('This time has already passed.');
    await pick('At', '18:00');
    await click(inDialog('Save'));
    expect(setScheduledTime.mock.calls[0][1]).toEqual({ id: 'a', schedule: { kind: 'once', date: '2027-03-10', at: '18:00' }, seen: { once: at(11, 9) } });
  });

  it('a time that is not one of the shapes starts empty, with what is written', async () => {
    list = [own('a', 'Numbers', { cron: '*/5 * * * *', time: { form: null, blocked: null } })];
    await edit();
    expect(dialog()!.textContent).toContain('As written on Claude: */5 * * * *');
    expect(field('How often')!.value).toBe('');
    await click(inDialog('Save'));
    expect(setScheduledTime).not.toHaveBeenCalled();
    expect(dialog()!.textContent).toContain('Choose a value.');
    await pick('How often', 'daily');
    expect(field('At')!.value).toBe('');
  });

  it('more runs keep the dialog, with what was typed and the way to Claude', async () => {
    setScheduledTime.mockResolvedValue(no('moreRuns'));
    await edit();
    await pick('How often', 'daily');
    await click(inDialog('Save'));
    expect(field('How often')!.value).toBe('daily');
    expect(dialog()!.textContent).toContain('That needs a new approval, which the app cannot give.');
    await click(all<HTMLButtonElement>('[role="dialog"] .ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
  });

  it.each(['notChanged', 'changed', 'readFailed', 'zoneUnknown', 'badTime'] as const)('stays open on %s with a sentence', async (reason) => {
    setScheduledTime.mockResolvedValue(no(reason));
    await edit();
    await click(inDialog('Save'));
    expect(q('[role="dialog"] [role="alert"]')!.textContent).not.toContain('scheduled.');
  });

  it('unconfirmed closes it, with "Not confirmed" and the way to Claude', async () => {
    setScheduledTime.mockResolvedValue(no('unconfirmed'));
    await edit();
    await click(inDialog('Save'));
    expect(dialog()).toBeNull();
    expect(banners()).toEqual([`NumbersCheck on Claude${UNCONFIRMED}`]);
    expect(status()).toBe(UNCONFIRMED);
  });

  it('busy while saving: one request, and it cannot be cancelled', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    setScheduledTime.mockImplementation(() => new Promise((r) => (answer = r)));
    await edit();
    await click(inDialog('Save'));
    await click(all<HTMLButtonElement>('[role="dialog"] button[type="submit"]')[0]);
    expect(setScheduledTime).toHaveBeenCalledTimes(1);
    expect(inDialog('Cancel').disabled).toBe(true);
    await press('Escape');
    expect(dialog()).not.toBeNull();
    await act(async () => answer(ok()));
    await settle();
    expect(dialog()).toBeNull();
  });

  it('Escape closes the dialog, then the detail, and focus returns to Edit', async () => {
    await open();
    await openDetail('Numbers');
    detailButton('Edit').focus();
    await click(detailButton('Edit'));
    await press('Escape');
    expect(dialog()).toBeNull();
    expect(q('.ds-scheduled-detail')).not.toBeNull();
    expect(document.activeElement).toBe(detailButton('Edit'));
    await press('Escape');
    expect(q('.ds-scheduled-detail')).toBeNull();
  });
});

describe('delete', () => {
  const BODY = 'It will be switched off and leave this list. A copy and its past runs stay on Claude until they are deleted there. What it already changed stays.';
  const GONE = 'Numbers is off and no longer in this list. A copy and its past runs stay on Claude until they are deleted there.';

  it('asks first, with the focus on Cancel; Escape closes it and nothing is sent', async () => {
    await open();
    await choose('Numbers', 'Delete');
    expect(dialog()!.textContent).toContain('Delete Numbers?');
    expect(dialog()!.textContent).toContain(BODY);
    expect(dialog()!.textContent).not.toContain('The run in progress will finish.');
    expect(document.activeElement).toBe(inDialog('Cancel'));
    await press('Escape');
    expect(dialog()).toBeNull();
    expect(q('.ds-scheduled')).not.toBeNull();
    expect(document.activeElement).toBe(more('Numbers'));
    expect(deleteScheduledTask).not.toHaveBeenCalled();
  });

  it('adds the line about a run in progress', async () => {
    patch('a', { lastRun: { startedAt: at(10, 11), status: 'running' } });
    await open();
    await choose('Numbers', 'Delete');
    expect(dialog()!.textContent).toContain('The run in progress will finish.');
  });

  it('is busy while it runs, then says so in a banner that takes the focus', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    deleteScheduledTask.mockImplementation(() => new Promise((r) => (answer = r)));
    await open();
    await choose('Numbers', 'Delete');
    await click(inDialog('Delete'));
    const busy = all<HTMLButtonElement>('[role="alertdialog"] button').find((b) => b.textContent!.includes('Deleting'))!;
    await click(busy);
    expect(deleteScheduledTask.mock.calls).toEqual([['o1', { id: 'a' }]]);
    drop('a');
    await act(async () => answer(ok()));
    await settle();
    expect(dialog()).toBeNull();
    expect(rowNamed('Numbers')).toBeUndefined();
    const banner = q('.ds-scheduled__notices .ds-banner')!;
    expect(banner.textContent).toBe(`${GONE}Remove it from ClaudeClose`);
    expect(banner.className).toContain('ds-banner--neutral');
    expect(document.activeElement).toBe(banner);
    await click(all('.ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
    await click(all('.ds-banner button')[1]);
    expect(banners()).toEqual([]);
  });

  it('from the detail the view goes back to the list, on the banner', async () => {
    await open();
    await openDetail('Numbers');
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    await click(item('Delete'));
    await click(inDialog('Delete'));
    expect(q('.ds-scheduled-detail')).toBeNull();
    expect(document.activeElement).toBe(q('.ds-scheduled__notices .ds-banner'));
  });

  it('still on: the task stays, with an alert and Try again', async () => {
    deleteScheduledTask.mockResolvedValueOnce(no('stillOn'));
    await open();
    await choose('Numbers', 'Delete');
    await click(inDialog('Delete'));
    expect(rowNamed('Numbers')).toBeTruthy();
    const alert = q('.ds-scheduled [role="alert"]')!;
    expect(alert.textContent).toBe('We could not delete Numbers: it is still on.Try again');
    expect(alert.className).toContain('ds-banner--danger');
    await click(alert.querySelector('button')!);
    expect(deleteScheduledTask).toHaveBeenCalledTimes(2);
    expect(rowNamed('Numbers')).toBeUndefined();
  });

  it('not read back: the task stays, with "could not confirm" and the way to Claude; also in the detail', async () => {
    deleteScheduledTask.mockResolvedValue(no('unconfirmed'));
    await open();
    await openDetail('Numbers');
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    await click(item('Delete'));
    await click(inDialog('Delete'));
    expect(q('.ds-scheduled-detail')).not.toBeNull();
    expect(all('.ds-scheduled [role="alert"]').map((a) => a.textContent)).toEqual(['We could not confirm that Numbers is off. Check on Claude.Check on Claude']);
  });

  it('a late answer for a closed view is dropped', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    deleteScheduledTask.mockImplementation(() => new Promise((r) => (answer = r)));
    await open();
    await choose('Numbers', 'Delete');
    await click(inDialog('Delete'));
    await act(async () => root.render(<div />));
    getScheduledStored.mockClear();
    await act(async () => answer(ok()));
    await settle();
    expect(getScheduledStored).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe('');
  });
});

describe('remove from this list', () => {
  it('has no confirm; focus goes to the next row, else to the heading above', async () => {
    await open();
    await choose('Old two', 'Remove from this list');
    expect(dialog()).toBeNull();
    expect(dismissScheduledTask.mock.calls).toEqual([['o1', { id: 'e2' }]]);
    expect(document.activeElement).toBe(rowNamed('Old one').querySelector('.ds-scheduled-row__main'));
    await choose('Old one', 'Remove from this list');
    expect(document.activeElement).toBe(q('.ds-scheduled h2'));
  });

  it('the last row of the list, with others above, gives the focus to the Ended heading', async () => {
    await open();
    await choose('Old one', 'Remove from this list');
    expect(document.activeElement).toBe(all('.ds-scheduled-group__toggle')[0]);
  });

  it('a refusal keeps the row and says why', async () => {
    dismissScheduledTask.mockResolvedValue(no('notEnded'));
    await open();
    await choose('Old one', 'Remove from this list');
    expect(rowNamed('Old one')).toBeTruthy();
    expect(banners()).toEqual(['Old oneThis task has not ended, so it was not removed.']);
  });
});

describe('Run now', () => {
  const STARTED = at(10, 10);
  const busyTask = () => void (list = [own('a', 'Numbers', { canRun: true, lastRun: { startedAt: STARTED, status: 'running' } })]);
  const bar = () => q('.ds-confirm-bar');
  const inBar = (label: string) => all<HTMLButtonElement>('.ds-confirm-bar button').find((b) => b.textContent === label)!;
  const WARNING = 'It was running at 11:00 AM. Running again may add the same things twice.';
  const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

  beforeEach(() => void (list = [own('a', 'Numbers', { canRun: true })]));

  it('is in the menu after Edit and in the detail, only where main allows it', async () => {
    list = [own('a', 'Numbers', { canRun: true }), own('b', 'Review')];
    await open();
    expect(await menuOf('Numbers')).toEqual(['Pause', 'Edit', 'Run now', 'Delete', 'Open on Claude']);
    await press('Escape');
    expect(await menuOf('Review')).not.toContain('Run now');
    await press('Escape');
    await openDetail('Numbers');
    expect(detailButtons()).toEqual(['Pause', 'Edit', 'Run now', 'More actions']);
  });

  it('sends one request for two presses, is busy meanwhile, and says it started', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    runScheduledTask.mockReturnValue(new Promise((r) => (answer = r)));
    await open();
    await openDetail('Numbers');
    await click(detailButton('Run now'));
    const button = all<HTMLButtonElement>('.ds-scheduled-detail button').find((b) => b.textContent?.startsWith('Run now'))!;
    expect(button.getAttribute('aria-busy')).toBe('true');
    await click(button);
    expect(runScheduledTask.mock.calls).toEqual([['o1', { id: 'a' }]]);
    await act(async () => answer(ok(true)));
    await settle();
    expect(status()).toBe('Numbers has started.');
    expect(bar()).toBeNull();
  });

  it('asks first in the detail when a run was in progress; Cancel and Escape send nothing and return the focus', async () => {
    busyTask();
    await open();
    await openDetail('Numbers');
    detailButton('Run now').focus();
    await click(detailButton('Run now'));
    await wait();
    expect(q('.ds-confirm-bar__text')!.textContent!.replace(/\s/g, ' ')).toBe(WARNING);
    expect(document.activeElement).toBe(inBar('Cancel'));
    await click(inBar('Cancel'));
    await wait();
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(detailButton('Run now'));
    await click(detailButton('Run now'));
    await wait();
    await press('Escape');
    await wait();
    expect(bar()).toBeNull();
    expect(q('.ds-scheduled-detail')).not.toBeNull();
    expect(runScheduledTask).not.toHaveBeenCalled();
  });

  it('from the row menu opens the detail on the bar; Run again carries the run that was seen', async () => {
    busyTask();
    await open();
    await choose('Numbers', 'Run now');
    await wait();
    expect(document.activeElement).toBe(inBar('Cancel'));
    await click(inBar('Run again'));
    await wait();
    expect(runScheduledTask.mock.calls).toEqual([['o1', { id: 'a', seenRunning: STARTED }]]);
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(detailButton('Run now'));
  });

  it('shows the same bar when main is the one to find a run in progress', async () => {
    runScheduledTask.mockResolvedValue({ ok: false, reason: 'running', running: true, inProgress: { startedAt: STARTED, readAt: at(10, 11) } });
    await open();
    await choose('Numbers', 'Run now');
    await wait();
    expect(q('.ds-confirm-bar__text')!.textContent!.replace(/\s/g, ' ')).toBe(WARNING);
    expect(banners()).toEqual([]);
  });

  it('a run that is not confirmed says so with "Check on Claude", never "Try again"', async () => {
    runScheduledTask.mockResolvedValue(no('unconfirmed'));
    await open();
    await choose('Numbers', 'Run now');
    expect(banners()).toEqual([`NumbersCheck on Claude${RUN_UNCONFIRMED}`]);
    expect(status()).toBe(RUN_UNCONFIRMED);
    expect(all('.ds-banner button').map((b) => b.textContent)).toEqual(['Check on Claude']);
    expect(rowNamed('Numbers').textContent).toContain('Not confirmed');
  });

  it('a press under "not confirmed" only checks; the one after it is a normal press', async () => {
    runScheduledTask.mockResolvedValueOnce(no('unconfirmed')).mockResolvedValue(ok(true));
    await open();
    await choose('Numbers', 'Run now');
    await choose('Numbers', 'Run now');
    expect(status()).toBe('Numbers has started.');
    expect(banners()).toEqual([]);
    await choose('Numbers', 'Run now');
    expect(runScheduledTask.mock.calls.map(([, input]) => input)).toEqual([{ id: 'a' }, { id: 'a', onlyCheck: true }, { id: 'a' }]);
  });

  it.each([
    ['open', true],
    ['found', false],
  ] as const)('after a reading that says the attempt is %s, "not confirmed" stays: %s', async (runAttempt, stays) => {
    runScheduledTask.mockImplementation(async (_o, { id }) => (patch(id, { runAttempt: 'open' }), no('unconfirmed')));
    list = [own('a', 'Numbers', { canRun: true }), own('b', 'Review', off)];
    // Any action reads the list again; this one is on another task.
    resumeScheduledTask.mockImplementation(async () => (patch('a', { runAttempt }), ok()));
    await open();
    await choose('Numbers', 'Run now');
    expect(banners().join()).toContain(RUN_UNCONFIRMED);
    await choose('Review', 'Resume');
    expect(banners().join().includes(RUN_UNCONFIRMED)).toBe(stays);
    expect(rowNamed('Numbers').textContent!.includes('Not confirmed')).toBe(stays);
  });

  it.each([
    ['notStarted', 'The task was not started, and nothing was changed. Try again.'],
    ['readFailed', 'We could not check the task on Claude, so it was not started. Try again.'],
    ['oneTime', 'Only a repeating task can be run from here, so nothing was started.'],
    ['paused', 'This task is not on, so it was not started. Resume it first.'],
    ['switchedOn', 'This task was deleted here and then switched on again on Claude, so it was not started.'],
    ['changed', 'This task is not as you approved it, so it was not started. Check what changed first.'],
    ['notComparable', 'We could not compare this task with what you approved, so it was not started.'],
    ['writeFailed', 'We could not save this in the app, so the task was not started. Try again.'],
  ] as const)('says why on %s', async (reason, text) => {
    runScheduledTask.mockResolvedValue(no(reason));
    await open();
    await choose('Numbers', 'Run now');
    expect(banners().join()).toContain(text);
    expect(status()).toBe(text);
  });
});

describe('a change that is not saved in the org', () => {
  const NOT_SAVED = 'The change was made on Claude, but we could not save it in this org.';
  const saveScheduledTask = vi.fn(async (_o: string, { id }: { id: string }) => (patch(id, { notSaved: undefined }), true));
  beforeEach(() => void Object.assign((window as unknown as { coa: object }).coa, { saveScheduledTask }));

  it('is said at the top of the list under the task’s name, and “Try again” only saves', async () => {
    list = [own('a', 'Numbers', { ...off, notSaved: true })];
    await open();
    expect(banners().join()).toMatch(new RegExp(`^Numbers.*${NOT_SAVED}`));
    await click(all('.ds-banner button').find((b) => b.textContent === 'Try again')!);
    expect(saveScheduledTask.mock.calls).toEqual([['o1', { id: 'a' }]]);
    expect(banners().join()).not.toContain(NOT_SAVED);
    expect(pauseScheduledTask).not.toHaveBeenCalled();
  });

  it('is in the detail when it is open', async () => {
    list = [own('a', 'Numbers', { notSaved: true })];
    await open();
    await openDetail('Numbers');
    expect(all('.ds-banner').filter((b) => b.textContent!.includes(NOT_SAVED))).toHaveLength(1);
    expect(q('.ds-scheduled-detail')!.textContent).toContain(NOT_SAVED);
  });

  it('is said at once after a pause that could not be saved', async () => {
    pauseScheduledTask.mockImplementation(async (_o, { id }) => (patch(id, { ...off, notSaved: true }), { ok: true, running: false, recordSaved: false }));
    await open();
    await choose('Numbers', 'Pause');
    expect(status()).toBe(NOT_SAVED);
    expect(banners().join()).toContain(NOT_SAVED);
  });
});

describe('a message that says to check on Claude', () => {
  it.each(['account', 'writeFailed', 'unconfirmed'] as const)('has the button for it (%s)', async (reason) => {
    pauseScheduledTask.mockResolvedValue(no(reason));
    await open();
    await choose('Numbers', 'Pause');
    await click(all('.ds-banner button').find((b) => b.textContent === 'Check on Claude')!);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
  });

  it('has it in the time dialog too', async () => {
    setScheduledTime.mockResolvedValue(no('writeFailed'));
    await open();
    await choose('Numbers', 'Edit');
    await click(inDialog('Save'));
    expect(inDialog('Check on Claude')).toBeTruthy();
  });
});

describe('the problem in the detail', () => {
  const RUN_URL = 'https://claude.ai/code/session_1';
  const warn = async (problem: Partial<ScheduledProblem>, facts: Partial<ScheduledOwnTask> = {}) => {
    getScheduledTask.mockImplementation(async (_o, id) => {
      const read = view(id);
      if (read.ok) read.detail.problem = { taskId: id, kind: 'failed', key: 'k', owner: first.id, name: 'Numbers', ...problem };
      return read;
    });
    list = [own('a', 'Numbers', facts)];
    await open();
    await openDetail('Numbers');
  };
  const inBanner = () => all('.ds-scheduled-detail .ds-banner button').map((b) => b.textContent);

  it('a failed run has the words and actions of its card, with no “Open”', async () => {
    await warn({ runUrl: RUN_URL, action: 'run' });
    expect(all('.ds-scheduled-detail .ds-banner')).toHaveLength(1);
    expect(banners()[0]).toContain('Numbers: the last run failed');
    expect(inBanner()).toEqual(['Open the full run', 'Run again']);
    await click(all('.ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith(RUN_URL);
    await click(all('.ds-banner button')[1]);
    expect(runScheduledTask).toHaveBeenCalledWith('o1', { id: 'a' });
  });

  it('a pause made on Claude offers Resume', async () => {
    await warn({ kind: 'paused', action: 'resume' }, { ...off, pausedOnClaude: true });
    expect(banners()[0]).toContain('Numbers: paused on Claude');
    expect(inBanner()).toEqual(['Resume']);
  });

  it('leaves a change and a switching on to their own banners', async () => {
    await warn({ kind: 'switchedOn', action: 'delete' }, { switchedOn: true });
    expect(all('.ds-scheduled-detail .ds-banner')).toHaveLength(1);
    expect(banners()[0]).toContain('Switched on again on Claude');
  });
});

describe('a task deleted from a problem card', () => {
  it('has its banner at the top of the list, which takes no focus, and is closed once', async () => {
    const closed = vi.fn();
    await act(async () => root.render(<ScheduledView orgId="o1" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} deletedByCard={{ id: 'a', name: 'Numbers' }} onDeletedByCardClose={closed} />));
    await settle();
    expect(banners().join()).toContain('Numbers is off and no longer in this list.');
    expect(document.activeElement).toBe(q('.ds-scheduled h1, .ds-scheduled h2'));
    await click(all('.ds-banner button').find((b) => b.textContent === 'Close')!);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('what Claude did beside what was asked', () => {
  const UNASKED = 'Claude tried something the app did not ask for, and one of your tasks may have changed. Check your tasks on Claude.';
  const ALTERED = 'Something you did not ask for may also have changed in this task. Check on Claude whether it is on, and its time, instructions and connectors.';
  const alarm = () => all('.ds-banner--danger').map((b) => b.textContent);
  const mount = async () => {
    await act(async () => root.render(<ScheduledView orgId="o1" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} />));
    await settle();
  };

  it('is told in a danger banner although the pause worked, with Check on Claude, until closed', async () => {
    pauseScheduledTask.mockImplementation(async (_org, { id }) => (patch(id, off), { ok: true, running: false, recordSaved: true, reason: 'altered' }));
    await mount();
    await choose('Numbers', 'Pause');
    expect(groupOf('Numbers')).toBe('Paused');
    expect(alarm()).toEqual([expect.stringContaining(ALTERED)]);
    expect(status()).toContain(ALTERED);
    expect(status()).not.toContain('is paused');
    await click(all('.ds-banner--danger button').find((b) => b.textContent === 'Check on Claude')!);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
    await click(all('.ds-banner--danger button').find((b) => b.textContent === 'Close')!);
    expect(alarm()).toEqual([]);
  });

  it('is told beside "deleted", and after the view was closed and opened again', async () => {
    deleteScheduledTask.mockImplementation(async (_org, { id }) => (drop(id), { ok: true, running: false, recordSaved: true, reason: 'unasked' }));
    await mount();
    await choose('Numbers', 'Delete');
    await click(inDialog('Delete'));
    expect(alarm()).toEqual([expect.stringContaining(UNASKED)]);
    expect(banners().join()).toContain('Numbers is off');
    await act(async () => root.render(<></>));
    await mount();
    expect(alarm()).toEqual([expect.stringContaining(UNASKED)]);
  });
});


describe('an action started from the row menu', () => {
  const BUSY = 'Asking Claude';
  const scrolled: { element: HTMLElement; options: unknown }[] = [];
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    scrolled.length = 0;
    spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, options) {
      scrolled.push({ element: this as HTMLElement, options });
    });
    list = [own('a', 'Numbers', { canRun: true, lastRun: { startedAt: at(8, 8), status: 'succeeded' } }), own('b', 'Review', off)];
  });
  afterEach(() => spy.mockRestore());

  const textMark = (name: string) => rowNamed(name).querySelector('.ds-scheduled-row__mark--text')?.textContent ?? null;
  const accessible = (name: string) => rowNamed(name).querySelector('.ds-scheduled-row__main')!.getAttribute('aria-label')!;
  const held = (mock: { mockReturnValue(v: Promise<ScheduledActionResult>): unknown }) => {
    let answer!: (r: ScheduledActionResult) => void;
    mock.mockReturnValue(new Promise((r) => (answer = r)));
    return async (r: ScheduledActionResult) => {
      await act(async () => answer(r));
      await settle();
    };
  };
  const working = () => {
    expect(textMark('Numbers')).toBe(BUSY);
    expect(rowNamed('Numbers').querySelector('.ds-status-mark')).toBeNull();
    expect(accessible('Numbers')).toContain(BUSY);
    expect(accessible('Numbers')).not.toContain('Finished');
    expect(rowNamed('Review').textContent).not.toContain(BUSY);
    expect(accessible('Review')).not.toContain(BUSY);
  };
  const idle = () => {
    expect(document.body.textContent).not.toContain(BUSY);
    for (const row of rows()) expect(row.querySelector('.ds-scheduled-row__main')!.getAttribute('aria-label')).not.toContain(BUSY);
  };

  it.each([
    ['Pause', pauseScheduledTask],
    ['Run now', runScheduledTask],
  ] as const)('%s: the row says Claude is asked, then no more, on success', async (label, mock) => {
    const answer = held(mock);
    await open();
    await choose('Numbers', label);
    working();
    await answer(ok());
    idle();
    // Finished is a plain word, with no mark.
    expect(rowNamed('Numbers').querySelector('.ds-scheduled-row__mark--text')!.textContent).toBe('Finished');
    expect(rowNamed('Numbers').querySelector('.ds-status-mark')).toBeNull();
    expect(scrolled).toEqual([]);
  });

  it.each([
    ['Pause', pauseScheduledTask, 'unconfirmed', UNCONFIRMED],
    ['Pause', pauseScheduledTask, 'writeFailed', 'We could not save this in the app. Check the task on Claude.'],
    ['Run now', runScheduledTask, 'unconfirmed', RUN_UNCONFIRMED],
    ['Run now', runScheduledTask, 'readFailed', 'We could not check the task on Claude, so it was not started. Try again.'],
    ['Run now', runScheduledTask, 'notStarted', 'The task was not started, and nothing was changed. Try again.'],
  ] as const)('%s not done (%s %s): the row is free again and the message comes into view', async (label, mock, reason, text) => {
    const answer = held(mock);
    await open();
    await choose('Numbers', label);
    working();
    expect(scrolled).toEqual([]);
    await answer(no(reason));
    idle();
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0].element.classList.contains('ds-banner')).toBe(true);
    expect(scrolled[0].element.textContent).toContain(text);
    expect(scrolled[0].options).toEqual({ block: 'nearest', behavior: 'smooth' });
  });

  it('a call that fails frees the row too', async () => {
    pauseScheduledTask.mockRejectedValue(new Error('gone'));
    await open();
    await choose('Numbers', 'Pause');
    idle();
    expect(scrolled[0].element.textContent).toContain(UNCONFIRMED);
  });

  it('does not scroll smoothly with reduced motion', async () => {
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...before(query), matches: query.includes('reduce') })) as never;
    try {
      pauseScheduledTask.mockResolvedValue(no('unconfirmed'));
      await open();
      await choose('Numbers', 'Pause');
      expect(scrolled[0].options).toEqual({ block: 'nearest', behavior: 'instant' });
    } finally {
      window.matchMedia = before;
    }
  });

  it('a new time and a delete say so on the row while they run', async () => {
    const saved = held(setScheduledTime);
    await open();
    await choose('Numbers', 'Edit');
    await click(inDialog('Save'));
    working();
    await saved(no('unconfirmed'));
    idle();
    expect(scrolled.at(-1)!.element.textContent).toContain(UNCONFIRMED);
    const removed = held(deleteScheduledTask);
    await choose('Numbers', 'Delete');
    await click(inDialog('Delete'));
    working();
    await removed(no('stillOn'));
    idle();
    expect(scrolled.at(-1)!.element.textContent).toContain('We could not delete Numbers: it is still on.');
  });

  it('an action of the detail leaves the rows as they are', async () => {
    const answer = held(pauseScheduledTask);
    await open();
    await openDetail('Numbers');
    await click(detailButton('Pause'));
    expect(document.body.textContent).not.toContain(BUSY);
    await answer(no('unconfirmed'));
    expect(scrolled).toEqual([]);
  });

  it('"Remove from this list" asks nothing of Claude, so no row says it does', async () => {
    list = [done('e1', 'Old one', 1)];
    const answer = held(dismissScheduledTask);
    await open();
    await choose('Old one', 'Remove from this list');
    expect(document.body.textContent).not.toContain(BUSY);
    await answer(no('writeFailed'));
    expect(scrolled.at(-1)!.element.textContent).toContain('We could not save this in the app.');
  });

  it('another org opened meanwhile shows no busy row', async () => {
    held(pauseScheduledTask);
    await open();
    await choose('Numbers', 'Pause');
    await act(async () => root.render(<ScheduledView key="o2" orgId="o2" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} />));
    await settle();
    idle();
  });
});

describe('the tasks of no org', () => {
  const OTHER_BODY = 'This task is not part of this org. It will be switched off on Claude. A copy and its past runs stay on Claude until they are deleted there, so it can show here again, switched off. What it already changed stays.';
  const OTHER_GONE = 'Press is off. It was not part of this org. A copy and its past runs stay on Claude until they are deleted there.';
  const PAGE = 'https://claude.ai/code/routines/trig_press';
  const deleteOtherScheduledTask = vi.fn<One>();
  const readScheduledForAdd = vi.fn<(orgId: string, input: { id: string }) => Promise<unknown>>();
  let others: NonNullable<ScheduledViewData['others']>;
  let recordUnread: boolean;
  const listed = (): ScheduledViewData => ({ ...data(), others, canAdd: !recordUnread, recordUnread });
  const gone = (id: string) => void (others = others.filter((x) => x.id !== id));

  beforeEach(() => {
    others = [
      { id: 'trig_press', name: 'Press', cron: '30 7 * * *', enabled: true, lastRun: { startedAt: at(9, 7), status: 'succeeded' } },
      { id: 'trig_radio', name: 'Radio', cron: '0 8 * * *', enabled: true },
      { id: 'trig_sys', name: 'Zed', kind: 'built_in', cron: '0 18 * * *', enabled: true },
    ];
    recordUnread = false;
    list = [];
    deleteOtherScheduledTask.mockReset();
    deleteOtherScheduledTask.mockImplementation(async (_o, { id }) => (gone(id), ok()));
    readScheduledForAdd.mockReset();
    getScheduledStored.mockImplementation(async () => listed());
    Object.assign((window as unknown as { coa: object }).coa, { getScheduled: async () => listed(), deleteOtherScheduledTask, readScheduledForAdd });
  });
  afterEach(() => void getScheduledStored.mockImplementation(async () => data()));

  const assignOf = (name: string) => rowNamed(name).querySelector<HTMLButtonElement>('.ds-scheduled-row__actions > .ds-button')!;
  const state = (name: string) => ['aria-busy', 'aria-disabled', 'disabled'].map((a) => assignOf(name).getAttribute(a));

  it('Assign is busy while the task is read, the others wait, and focus stays after a failure', async () => {
    let answer!: (r: unknown) => void;
    readScheduledForAdd.mockImplementation(() => new Promise((r) => (answer = r)));
    await open();
    const button = assignOf('Press');
    button.focus();
    await click(button);
    expect(assignOf('Press')).toBe(button);
    expect([button.textContent, button.getAttribute('aria-label')]).toEqual(['Reading', 'Reading, Press']);
    expect(state('Press')).toEqual(['true', 'true', null]);
    expect(state('Radio')).toEqual([null, 'true', null]);
    // The button alone shows the reading: the row keeps its last run, here with the mark of what is not known.
    expect(button.querySelector('.ds-spinner, [class*="spinner"]')).not.toBeNull();
    expect(rowNamed('Press').querySelector('.ds-status-mark')!.textContent).toContain('later runs not confirmed');
    expect(rowNamed('Press').textContent).not.toContain('Asking Claude');
    await click(button);
    await click(assignOf('Radio'));
    expect(readScheduledForAdd.mock.calls).toEqual([['o1', { id: 'trig_press' }]]);
    await act(async () => answer({ kind: 'failed', reason: 'other' }));
    await settle();
    expect(assignOf('Press')).toBe(button);
    expect(document.activeElement).toBe(button);
    expect([button.textContent, button.getAttribute('aria-label')]).toEqual(['Assign', 'Assign Press']);
    for (const name of ['Press', 'Radio']) expect(state(name)).toEqual([null, null, null]);
    expect(rowNamed('Press').textContent).toContain('Last run');
  });

  it('offers Delete, but not on Claude’s own nor with a record that was not read', async () => {
    await open();
    expect(await menuOf('Press')).toEqual(['Delete', 'Open on Claude']);
    await press('Escape');
    expect(rowNamed('Zed').querySelector('button[aria-label="More actions"]')).toBeNull();
    recordUnread = true;
    await act(async () => root.render(<ScheduledView key="again" orgId="o2" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} />));
    await settle();
    // With no task of its own, the group is open.
    expect(await menuOf('Press')).toEqual(['Open on Claude']);
  });

  it('asks first, then says it is off, with the way to its own page', async () => {
    await open();
    await choose('Press', 'Delete');
    expect(dialog()!.textContent).toContain('Delete Press?');
    expect(dialog()!.textContent).toContain(OTHER_BODY);
    expect(deleteOtherScheduledTask).not.toHaveBeenCalled();
    await click(inDialog('Cancel'));
    expect(deleteOtherScheduledTask).not.toHaveBeenCalled();
    await choose('Press', 'Delete');
    await click(inDialog('Delete'));
    expect(deleteOtherScheduledTask.mock.calls).toEqual([['o1', { id: 'trig_press' }]]);
    expect(deleteScheduledTask).not.toHaveBeenCalled();
    expect(rowNamed('Press')).toBeUndefined();
    const banner = q('.ds-scheduled__notices .ds-banner')!;
    expect(banner.textContent).toBe(`${OTHER_GONE}Remove it from ClaudeClose`);
    expect(document.activeElement).toBe(banner);
    await click(all('.ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith(PAGE);
  });

  it('the row says Claude is asked, and can be neither assigned nor deleted again meanwhile', async () => {
    let answer!: (r: ScheduledActionResult) => void;
    deleteOtherScheduledTask.mockImplementation(() => new Promise((r) => (answer = r)));
    await open();
    await choose('Press', 'Delete');
    await click(inDialog('Delete'));
    expect(rowNamed('Press').querySelector('.ds-scheduled-row__mark--text')!.textContent).toBe('Asking Claude');
    expect(state('Press')).toEqual([null, 'true', null]);
    expect(state('Radio')).toEqual([null, null, null]);
    await click(assignOf('Press'));
    expect(readScheduledForAdd).not.toHaveBeenCalled();
    await act(async () => answer(no('readFailed')));
    await settle();
    expect(state('Press')).toEqual([null, null, null]);
  });

  it('Delete waits while the task is read for Assign', async () => {
    readScheduledForAdd.mockImplementation(() => new Promise(() => undefined));
    await open();
    await click(assignOf('Press'));
    await click(more('Press'));
    expect(item('Delete').getAttribute('aria-disabled')).toBe('true');
  });

  it('still on: Try again asks the same of a task of no org', async () => {
    deleteOtherScheduledTask.mockResolvedValueOnce(no('stillOn'));
    await open();
    await choose('Press', 'Delete');
    await click(inDialog('Delete'));
    const alert = q('.ds-scheduled [role="alert"]')!;
    expect(alert.textContent).toBe('We could not delete Press: it is still on.Try again');
    await click(alert.querySelector('button')!);
    expect(deleteOtherScheduledTask).toHaveBeenCalledTimes(2);
    expect(deleteScheduledTask).not.toHaveBeenCalled();
    expect(rowNamed('Press')).toBeUndefined();
  });

  it.each([
    ['unconfirmed', 'We could not confirm that Press is off. Check on Claude.Check on Claude'],
    ['inOrg', 'PressThis task is now part of an org in this app, so nothing was changed.'],
    ['orgsUnread', 'PressWe could not read the tasks of all your orgs, so we cannot tell if this one is part of them. Nothing was changed.'],
  ] as const)('%s is said', async (reason, text) => {
    deleteOtherScheduledTask.mockResolvedValue(no(reason));
    await open();
    await choose('Press', 'Delete');
    await click(inDialog('Delete'));
    expect(banners()).toEqual([text]);
  });

  it.each([
    ['trig_own', 'https://claude.ai/code/routines/trig_own'],
    ['own', CLAUDE_AI_SCHEDULED_URL],
  ])('a task of the org (%s) is removed from its own page only with an id that a link gives back', async (id, url) => {
    list = [own(id, 'Mine')];
    await open();
    await choose('Mine', 'Delete');
    await click(inDialog('Delete'));
    await click(all('.ds-banner button').find((b) => b.textContent === 'Remove it from Claude')!);
    expect(openExternal).toHaveBeenCalledWith(url);
  });
});

describe('a withdrawn approval', () => {
  const gone = { ...off, withdrawn: '2027-03-09' } as const;
  const summary = (mode: 'resume' | 'run' = 'resume', token = 't1'): ScheduledReapproval => ({
    ok: true,
    card: { token, mode, owner: first.id, what: 'Add the numbers.', instructions: 'Add the numbers.\n\nRules', reads: 'The sheet', knows: 'instructions', task: { id: 'b', name: 'Review', cron: '30 8 * * 1', enabled: mode === 'run', connectors: ['Chat'] }, account: 'sam@example.com' },
  });
  const card = () => q('.ds-schedule-plan');
  const cardButton = (label: string) => all<HTMLButtonElement>('.ds-schedule-plan button').find((b) => b.textContent === label)!;
  beforeEach(() => {
    list = [own('a', 'Numbers'), own('b', 'Review', gone)];
    getScheduledReapproval.mockResolvedValue(summary());
    reapproveScheduledTask.mockImplementation(async (_o, { id }) => (patch(id, { enabled: true, withdrawn: undefined }), ok()));
    withdrawScheduledApproval.mockImplementation(async (_o, { id }) => (patch(id, gone), ok()));
  });

  it('is withdrawn from the detail menu, after a confirmation', async () => {
    getScheduledTask.mockImplementation(async (_o, id) => {
      const answer = view(id);
      return answer.ok ? { ok: true, detail: { ...answer.detail, canWithdraw: true } } : answer;
    });
    await open();
    await openDetail('Numbers');
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    await click(item('Withdraw approval…'));
    expect(dialog()!.textContent).toContain('This pauses the task. It starts again only when you approve it again.');
    expect(withdrawScheduledApproval).not.toHaveBeenCalled();
    await click(inDialog('Withdraw approval'));
    expect(withdrawScheduledApproval).toHaveBeenCalledWith('o1', { id: 'a' });
    expect(dialog()).toBeNull();
    expect(banners().join()).toContain('You withdrew the approval on 9 March.');
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    expect(items().map((i) => i.textContent)).not.toContain('Withdraw approval…');
  });

  it('says when it could not be withdrawn', async () => {
    withdrawScheduledApproval.mockResolvedValue(no('unconfirmed'));
    getScheduledTask.mockImplementation(async (_o, id) => {
      const answer = view(id);
      return answer.ok ? { ok: true, detail: { ...answer.detail, canWithdraw: true } } : answer;
    });
    await open();
    await openDetail('Numbers');
    await click(q('.ds-scheduled-detail button[aria-label="More actions"]')!);
    await click(item('Withdraw approval…'));
    await click(inDialog('Withdraw approval'));
    expect(banners().join()).toContain('your approval was not withdrawn. It may still be running: switch it off on Claude.');
  });

  it('Resume on a row opens the summary, and only its button approves', async () => {
    await open();
    expect(await menuOf('Review')).toEqual(['Resume', 'Delete', 'Open on Claude']);
    await click(item('Resume'));
    expect(card()!.textContent).toContain('Add the numbers.');
    expect(card()!.textContent).toContain('The sheet');
    expect(card()!.textContent).toContain('Chat');
    expect(card()!.textContent).not.toContain('so it starts without the org');
    expect(card()!.textContent).toContain('so it works without the org');
    expect(resumeScheduledTask).not.toHaveBeenCalled();
    expect(reapproveScheduledTask).not.toHaveBeenCalled();
    await click(cardButton('Approve and resume'));
    expect(reapproveScheduledTask).toHaveBeenCalledWith('o1', { id: 'b', token: 't1' });
    expect(card()).toBeNull();
    expect(status()).toContain('Review is on again.');
  });

  it('stays on a new summary when the task had changed', async () => {
    reapproveScheduledTask.mockResolvedValue(no('changedSince'));
    await open();
    await openDetail('Review');
    expect(banners().join()).toContain('You withdrew the approval on 9 March.');
    expect(detailButtons()).toEqual(['Resume', 'More actions']);
    await click(detailButton('Resume'));
    await click(cardButton('Approve and resume'));
    expect(getScheduledReapproval).toHaveBeenCalledTimes(2);
    expect(card()!.textContent).toContain('nothing was sent');
  });

  it('on all the same, offers Pause and the approval, and "Run now" opens the summary', async () => {
    list = [own('b', 'Review', { withdrawn: '', canRun: true })];
    getScheduledReapproval.mockResolvedValue(summary('run'));
    await open();
    await openDetail('Review');
    const banner = all('.ds-banner').find((b) => b.textContent!.includes('running although'))!;
    expect([...banner.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Pause', 'Approve and run now']);
    await click(detailButton('Run now'));
    expect(cardButton('Approve and run now')).toBeDefined();
    expect(runScheduledTask).not.toHaveBeenCalled();
  });
});
