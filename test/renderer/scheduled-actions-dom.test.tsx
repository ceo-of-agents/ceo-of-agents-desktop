// @vitest-environment jsdom
// Pause, resume, a new time, delete and "Remove from this list" in the Scheduled view: what each row and the detail offer,
// the exact calls, what is said of each outcome, focus and Escape. The main process is a stub that keeps the list as it
// would after reading back. All data is invented.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { ScheduledView } from '../../src/renderer/ScheduledView';
import type { ScheduledActionError, ScheduledActionResult, ScheduledOwnTask, ScheduledTaskViewResult, ScheduledTimeInput, ScheduledViewData } from '../../src/shared/scheduled';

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
const done = (id: string, name: string, day: number): ScheduledOwnTask =>
  own(id, name, { ...off, cron: undefined, once: at(day, 9), lastRun: { startedAt: at(day, 9), status: 'succeeded' }, time: { form: null, blocked: 'ended' } });
const tasks = (): ScheduledOwnTask[] => [own('a', 'Numbers'), own('b', 'Review', off), done('e1', 'Old one', 1), done('e2', 'Old two', 2)];

let list: ScheduledOwnTask[];
let canChange: boolean;
const data = (): ScheduledViewData => ({ account: 'sam@example.com', own: list, others: [], readAt: at(10, 11), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, canChange });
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
const openExternal = vi.fn(async (_url: string) => undefined);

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
  detail: { task: { ...list.find((x) => x.id === id)!, connectors: [], repositories: [], ...task }, runs: [], approvedAccount: 'same', stated: {}, matches: true, canChange: true },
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
    openExternal,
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

async function open() {
  await act(async () => root.render(<ScheduledView orgId="o1" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} />));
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
    await act(async () => root.render(<ScheduledView key="again" orgId="o2" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} />));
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
    expect(banners()).toEqual(['NumbersCheck on ClaudeNot confirmed']);
    await click(all('.ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/scheduled');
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
    expect(dialog()!.textContent).toContain('That needs a new approval, which the app cannot give yet.');
    await click(all<HTMLButtonElement>('[role="dialog"] .ds-banner button')[0]);
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/scheduled');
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
    expect(banners()).toEqual(['NumbersCheck on ClaudeNot confirmed']);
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
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/scheduled');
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
