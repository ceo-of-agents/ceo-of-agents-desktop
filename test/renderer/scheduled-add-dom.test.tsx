// @vitest-environment jsdom
// Adding a task of the account to the org: "Assign", the add-by-link dialog, the card at the end of a chat, the org
// chart's tasks and icons, and the section opened from them. Keyboard, focus, late answers and what never leaves the card. All data is invented.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { App } from '../../src/renderer/App';
import { draftText } from '../../src/renderer/draft-text';
import { threadKey } from '../../src/renderer/logic';
import type { ScheduledAddCard, ScheduledAddRead, ScheduledViewData, ScheduledWriteResult } from '../../src/shared/scheduled';
import type { AppEvent, OrgSummary, OrgView, ThreadInfo } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2027, 2, 10, 12, 0);
const at = (day: number, hour: number): string => new Date(2027, 2, day, hour, 0).toISOString();
const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), NOW);
const [dep, dep2] = chart.departments;

const SECRET = 'Read the zebra channel and post a walrus summary.';
const NAME = 'Zebra digest';

const data = (patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({
  account: 'sam@example.com',
  own: [
    { id: 'a', name: 'Morning numbers', owner: dep.id, readAt: at(10, 11), cron: '0 9 * * *', enabled: true },
    { id: 'b', name: 'Weekly review', owner: dep2.id, readAt: at(10, 11), cron: '0 9 * * 1', enabled: true },
  ],
  others: [
    { id: 'o', name: NAME, cron: '30 7 * * *', enabled: true },
    { id: 'n', cron: '30 8 * * *', enabled: true },
    { id: 'c', name: 'Built in check', kind: 'built_in', cron: '0 18 * * *', enabled: true },
  ],
  readAt: at(10, 11),
  reason: null,
  unreadable: 0,
  gone: [],
  otherOrgs: [],
  otherAccount: false,
  canAdd: true,
  recordUnread: false, late: [], unrecorded: { count: 0, busy: false },
  canChange: true,
  ...patch,
});

const card = (patch: Partial<ScheduledAddCard> = {}): ScheduledAddCard => ({
  token: 't1',
  task: { id: 'o', name: NAME, cron: '30 7 * * *', enabled: true, connectors: [], repositories: [] },
  instructions: SECRET,
  account: 'sam@example.com',
  orgRepo: false,
  ...patch,
});

const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
const org2: OrgSummary = { ...org, id: 'o2', path: '/hq2', name: 'Bolt' };
const viewOf = (o: OrgSummary): OrgView => ({ org: o, departments: chart.departments.map((d) => ({ id: d.id, agent: d.agent, persona: d.displayName, role: d.displayName })), waiting: [], frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: [] });
const thread = (orgId: string, threadId: string): ThreadInfo => ({ orgId, threadId: threadId as ThreadInfo['threadId'], busy: false, handoffsWaiting: 0, title: '', speaker: 'Ada', entries: [], streaming: '' });

const getScheduled = vi.fn<(orgId: string) => Promise<ScheduledViewData>>();
const read = vi.fn<(orgId: string, source: { id?: string; link?: string }) => Promise<ScheduledAddRead>>();
const add = vi.fn<(orgId: string, input: { id: string; token: string; owner: string }) => Promise<ScheduledWriteResult>>();
const stored = vi.fn<(orgId: string) => Promise<ScheduledViewData>>();
const startTab = vi.fn(async (orgId: string, agent: string) => ({ tabId: `tab-${agent}`, orgId, agent, persona: dep.displayName, role: 'Role', status: 'open', pendingWork: false }));
/** Every call that could carry text to an agent or into a chat. */
const outward = vi.fn();

let host: HTMLDivElement;
let root: Root;
const listeners = new Set<(e: AppEvent) => void>();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const button = (label: string) => all<HTMLButtonElement>('button').find((b) => b.getAttribute('aria-label') === label || b.textContent === label)!;
const click = async (el: Element) => {
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const emit = async (e: AppEvent) => {
  await act(async () => listeners.forEach((fn) => fn(e)));
  await settle();
};
const esc = async () => {
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle();
};
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const later = <T,>() => {
  let done!: (v: T) => void;
  const promise = new Promise<T>((r) => (done = r));
  return { promise, done };
};

const view = () => q('.ds-scheduled');
// One on its way out is inert.
const dialog = () => q('.ds-scrim:not(.is-leaving) [role="dialog"]');
const plan = () => q('.ds-schedule-plan');
const planText = () => plan()?.textContent ?? '';
const added = () => q('[data-kind="line"] .ds-chat-sysline');
const footer = () => button('Add it with its link.');
const addButton = () => button('Add to Acme');

async function mount({ on = true, create = false, list = data() }: { on?: boolean; create?: boolean; list?: ScheduledViewData } = {}) {
  getScheduled.mockResolvedValue(list);
  stored.mockResolvedValue(list);
  const known: Record<string, unknown> = {
    listOrgs: async () => ({ orgs: [org, org2], activeOrgId: 'o1' }),
    activateOrg: async (id: string) => viewOf(id === 'o1' ? org : org2),
    getOrgView: async (id: string) => viewOf(id === 'o1' ? org : org2),
    getOrgChart: async () => ({ chart, live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} } }),
    getThread: async (orgId: string, threadId: string) => thread(orgId, threadId),
    listTabs: async () => [],
    getDispatches: async () => [],
    getTips: async () => null,
    getAbout: async () => ({ scheduledSection: on, scheduledCreate: create }),
    onEvent: (fn: (e: AppEvent) => void) => (listeners.add(fn), () => listeners.delete(fn)),
    getScheduled,
    getScheduledStored: stored,
    getScheduledTask: async () => ({ ok: false, reason: 'notFound' }),
    readScheduledForAdd: read,
    addScheduledTask: add,
    startTab,
    send: outward,
    askInbox: outward,
    runCommand: outward,
    resumeChapter: outward,
    openExternal: async () => undefined,
  };
  (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => null) });
  await act(async () => root.render(<App />));
  await settle();
}
const openSection = async () => click(button('Open scheduled tasks'));
const showOthers = async () => click(all<HTMLButtonElement>('.ds-scheduled-group__toggle').find((b) => b.textContent?.includes('not part of this org'))!);
async function assign(answer: ScheduledAddRead = { kind: 'card', card: card() }) {
  read.mockResolvedValue(answer);
  await openSection();
  await showOthers();
  await click(button(`Assign ${NAME}`));
}
async function openDialog() {
  await openSection();
  await click(footer());
}
async function submit(link: string) {
  await type(q<HTMLInputElement>('[role="dialog"] input')!, link);
  await click(button('Read the task'));
}

const logs: unknown[][] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  globalThis.localStorage?.clear?.();
  listeners.clear();
  logs.length = 0;
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args));
  for (const fn of [getScheduled, read, add, stored, outward]) fn.mockReset();
  startTab.mockClear();
  add.mockResolvedValue({ ok: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the list', () => {
  it('offers Assign on the tasks of no org, never on those of Claude, and the line about a missing one', async () => {
    await mount();
    await openSection();
    await showOthers();
    expect(button(`Assign ${NAME}`).textContent).toBe('Assign');
    expect(button('Assign Task with no name')).toBeTruthy();
    expect(button('Assign Built in check')).toBeUndefined();
    expect(all('button').filter((b) => b.textContent === 'Assign')).toHaveLength(2);
    expect(view()!.textContent).toContain('Is one missing?');
    expect(footer()).toBeTruthy();
  });

  it('has the line also when the other tasks are not known', async () => {
    await mount({ list: data({ others: null, reason: 'timeout' }) });
    await openSection();
    expect(footer()).toBeTruthy();
  });

  it.each([
    ['nothing can be added (a closed org)', data({ canAdd: false })],
    ['signed out', data({ canAdd: true, reason: 'notSignedIn' })],
    ['not available', data({ canAdd: true, reason: 'unavailable' })],
  ])('has neither when %s', async (_name, list) => {
    await mount({ list });
    await openSection();
    expect(footer()).toBeUndefined();
    expect(all('button').filter((b) => b.textContent === 'Assign')).toHaveLength(0);
  });

  it('while reading says so, ignores another press, and a failure can be tried again', async () => {
    const reading = later<ScheduledAddRead>();
    read.mockReturnValue(reading.promise);
    await mount();
    await openSection();
    await showOthers();
    await click(button(`Assign ${NAME}`));
    expect(button(`Reading, ${NAME}`).textContent).toBe('Reading');
    await click(button('Assign Task with no name'));
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('o1', { id: 'o' });
    await act(async () => reading.done({ kind: 'failed', reason: 'timeout' }));
    await settle();
    expect(q('.ds-banner')!.textContent).toContain('We could not check your tasks on Claude');
    read.mockResolvedValue({ kind: 'card', card: card() });
    await click(button('Try again'));
    expect(plan()).not.toBeNull();
  });

  it('a late answer after the view was closed shows no card', async () => {
    const reading = later<ScheduledAddRead>();
    read.mockReturnValue(reading.promise);
    await mount();
    await openSection();
    await showOthers();
    await click(button(`Assign ${NAME}`));
    await click(button('Back to chat'));
    await act(async () => reading.done({ kind: 'card', card: card() }));
    await settle();
    expect(plan()).toBeNull();
  });
});

describe('add by link', () => {
  it('opens on its field; Escape closes the dialog first, then the view', async () => {
    await mount();
    await openSection();
    footer().focus();
    await click(footer());
    const input = q<HTMLInputElement>('[role="dialog"] input')!;
    expect(dialog()!.textContent).toContain('Add one you already have');
    expect(dialog()!.textContent).toContain('Open the task on Claude and copy the address of the page.');
    expect(document.activeElement).toBe(input);
    await esc();
    expect(dialog()).toBeNull();
    expect(view()).not.toBeNull();
    expect(document.activeElement).toBe(footer());
    await esc();
    expect(view()).toBeNull();
  });

  it.each<[string, ScheduledAddRead, string]>([
    ['not a link', { kind: 'notLink' }, 'This is not the link of a task on Claude.'],
    ['not found', { kind: 'notFound', account: 'sam@example.com' }, 'We could not find this task on your account sam@example.com.'],
    ['another org', { kind: 'otherOrg', org: 'Bolt' }, 'This task already belongs to Bolt.'],
  ])('says why by the field: %s', async (_name, answer, sentence) => {
    read.mockResolvedValue(answer);
    await mount();
    await openDialog();
    await submit('https://claude.ai/x');
    expect(read).toHaveBeenCalledWith('o1', { link: 'https://claude.ai/x' });
    const input = q('[role="dialog"] input')!;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(dialog()!.textContent).toContain(sentence);
    expect(plan()).toBeNull();
  });

  it('asks nothing for an empty field', async () => {
    await mount();
    await openDialog();
    await click(button('Read the task'));
    expect(read).not.toHaveBeenCalled();
    expect(dialog()!.textContent).toContain('This is not the link of a task on Claude.');
  });

  it('a failed reading offers to try again, and says Reading meanwhile', async () => {
    const reading = later<ScheduledAddRead>();
    read.mockReturnValue(reading.promise);
    await mount();
    await openDialog();
    await submit('https://claude.ai/x');
    expect(button('Reading').getAttribute('aria-busy')).toBe('true');
    await act(async () => reading.done({ kind: 'failed', reason: 'timeout' }));
    await settle();
    expect(dialog()!.textContent).toContain('We could not check your tasks on Claude');
    read.mockResolvedValue({ kind: 'own', id: 'a' });
    await click(button('Try again'));
    expect(dialog()).toBeNull();
    expect(q('.ds-scheduled-detail h2')!.textContent).toBe('Morning numbers');
    expect(document.activeElement).toBe(q('.ds-scheduled-detail h2'));
  });

  it('closing while it reads drops the answer', async () => {
    const reading = later<ScheduledAddRead>();
    read.mockReturnValue(reading.promise);
    await mount();
    await openDialog();
    await submit('https://claude.ai/x');
    await click(button('Cancel'));
    await act(async () => reading.done({ kind: 'card', card: card() }));
    await settle();
    expect(plan()).toBeNull();
    expect(view()).not.toBeNull();
  });

  it('a task that can be added closes the dialog and shows the card, which takes focus', async () => {
    read.mockResolvedValue({ kind: 'card', card: card() });
    await mount();
    await openDialog();
    await submit('https://claude.ai/x');
    expect(dialog()).toBeNull();
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(plan());
  });
});

describe('the add card', () => {
  it('shows what was read, in the chief of staff’s chat, with focus on the card and one filled button', async () => {
    await mount();
    await assign();
    expect(document.activeElement).toBe(plan());
    expect(q('.thread-body')!.contains(plan())).toBe(true);
    expect(plan()!.querySelector('h3')!.textContent).toBe(NAME);
    const labels = all('.ds-schedule-plan .ds-fact-list__row > dt').map((d) => d.textContent);
    expect(labels).toEqual(['Runs on', 'Knows', 'When', 'Can use', 'Claude account']);
    for (const s of ['Set on Claude', 'What it is asked to do', 'No connector, only Claude\'s own tools', 'sam@example.com', 'These are requests, not locks.', 'Read the full instructions', SECRET]) expect(planText()).toContain(s);
    expect(planText()).not.toMatch(/Reads|Updates|Must not|If unsure|Result|Change something/);
    const select = q<HTMLSelectElement>('.ds-schedule-plan select')!;
    expect(select.value).toBe('cos');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Ada', ...chart.departments.map((d) => d.displayName)]);
    expect(all('.ds-schedule-plan .ds-button--primary').map((b) => b.textContent)).toEqual(['Add to Acme']);
    expect(add).not.toHaveBeenCalled();
  });

  it.each([
    ['no words can say it', { cron: '*/5 * * * *' }, ['As written on Claude: */5 * * * *'], true],
    ['the words carry no time', { cron: '0 9 * * 1-5', nextRun: undefined }, ['Every weekday', 'As written on Claude: 0 9 * * 1-5'], true],
    ['there is no schedule', { cron: undefined, once: undefined }, ['Not known'], false],
    ['the one time cannot be read', { cron: undefined, once: 'soon' }, ['Not known'], false],
  ])('always says when: %s', async (_name, facts, texts, late) => {
    await mount();
    await assign({ kind: 'card', card: card({ task: { id: 'o', name: NAME, enabled: true, connectors: [], repositories: [], ...facts } }) });
    const row = all('.ds-schedule-plan .ds-fact-list__row').find((r) => r.querySelector('dt')!.textContent === 'When')!;
    const dd = row.querySelector('dd')!.textContent!;
    for (const s of texts) expect(dd).toContain(s);
    expect(dd.includes("It can start a few minutes late.")).toBe(late);
  });

  it('lists the connectors it has, with a way to Claude and the lines about accounts', async () => {
    await mount();
    await assign({ kind: 'card', card: card({ task: { id: 'o', name: NAME, cron: '30 7 * * *', enabled: true, connectors: ['Chat', 'Pages'] } }) });
    expect(planText()).toContain('Chat');
    expect(planText()).toContain('It uses your accounts');
    expect(button('Open on Claude, opens in the browser')).toBeTruthy();
    expect(all('.ds-schedule-plan input[type="checkbox"]')).toHaveLength(0);
    expect(addButton().getAttribute('aria-disabled')).toBeNull();
  });

  it('names the repositories it has, where "Knows" would be', async () => {
    await mount();
    await assign({ kind: 'card', card: card({ task: { id: 'o', name: NAME, cron: '30 7 * * *', enabled: true, connectors: [], repositories: ['o/r', 'o/s'] } }) });
    expect(all('.ds-schedule-plan .ds-fact-list__row > dt').map((d) => d.textContent)).toEqual(['Runs on', 'Repositories', 'When', 'Can use', 'Claude account']);
    expect(planText()).toContain('o/r');
    expect(planText()).toContain('o/s');
    expect(planText()).not.toContain('The instructions you approved, not the org');
  });

  it('connectors and repositories the read did not give are "Not known", with the lines of a task with connectors', async () => {
    await mount();
    await assign({ kind: 'card', card: card({ task: { id: 'o', name: NAME, cron: '30 7 * * *', enabled: true } }) });
    expect(all('.ds-schedule-plan .ds-fact-list__row > dt').map((d) => d.textContent)).toEqual(['Runs on', 'When', 'Claude account', 'Can use', 'Repositories']);
    const values = all('.ds-schedule-plan .ds-fact-list__row').filter((r) => ['Can use', 'Repositories'].includes(r.querySelector('dt')!.textContent!)).map((r) => r.querySelector('dd')!.textContent);
    // Each says, on its own line, that Claude did not tell us.
    expect(values).toEqual(Array(2).fill('Not knownClaude did not tell us this. Check it on Claude.'));
    for (const s of ['It uses your accounts', 'If it reads what other people wrote', 'it could also reach the other connectors']) expect(planText()).toContain(s);
    expect(planText()).not.toContain("No connector, only Claude's own tools");
  });

  it('goes to the chat of the department picked in the filter', async () => {
    await mount();
    read.mockResolvedValue({ kind: 'card', card: card() });
    await openSection();
    const filter = q<HTMLSelectElement>('select[aria-label="In charge"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(filter, dep.id);
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await showOthers();
    await click(button(`Assign ${NAME}`));
    expect(startTab).toHaveBeenCalledWith('o1', dep.agent);
    expect(plan()).not.toBeNull();
    // Another chat does not have it.
    await click(all<HTMLButtonElement>('[role="tab"]')[0]);
    expect(plan()).toBeNull();
    await click(all<HTMLButtonElement>('[role="tab"]')[1]);
    expect(plan()).not.toBeNull();
  });

  it('says of a department in charge that its rules are not added, and nothing of the chief of staff', async () => {
    await mount();
    await assign();
    const note = () => plan()!.textContent!.includes('Its instructions stay as they are');
    expect(note()).toBe(false);
    const select = q<HTMLSelectElement>('.ds-schedule-plan select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, dep2.id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(plan()!.textContent).toContain(`The app does not add ${dep2.displayName}'s rules to this task's instructions.`);
  });

  it('sends exactly the id, the token and the owner, once for a double click', async () => {
    const writing = later<ScheduledWriteResult>();
    add.mockReturnValue(writing.promise);
    await mount();
    await assign();
    const select = q<HTMLSelectElement>('.ds-schedule-plan select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, dep2.id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const b = addButton();
    await act(async () => {
      b.click();
      b.click();
    });
    await settle();
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith('o1', { id: 'o', token: 't1', owner: dep2.id });
    expect(button('Adding').getAttribute('aria-busy')).toBe('true');
    await click(button('Adding'));
    await click(button('Not now'));
    expect(add).toHaveBeenCalledTimes(1);
    expect(plan()).not.toBeNull();
    await act(async () => writing.done({ ok: true }));
    await settle();
    expect(plan()).toBeNull();
    expect(added()!.textContent).toBe(`Added: ${NAME} Open in Scheduled`);
    expect(all('[role="status"]').filter((x) => x.textContent === `Added: ${NAME}`)).toHaveLength(1);
    // The card held the focus and is gone.
    expect(q('.scheduled-add')).toBeNull();
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it('the added line opens the task in Scheduled', async () => {
    await mount();
    await assign();
    await click(addButton());
    getScheduled.mockResolvedValue(data({ own: [{ id: 'o', name: NAME, owner: 'cos', readAt: at(10, 11), cron: '30 7 * * *', enabled: true }] }));
    await click(button('Open in Scheduled'));
    expect(q('.ds-scheduled-detail h2')!.textContent).toBe(NAME);
    // The link leaves the line where it is.
    await click(button('Open scheduled tasks'));
    expect(added()!.textContent).toContain(NAME);
  });

  it('does not move a focus that was elsewhere, and places the line where it happened, also off screen', async () => {
    const writing = later<ScheduledWriteResult>();
    add.mockReturnValue(writing.promise);
    await mount();
    await assign();
    const said = (id: string, text: string) => emit({ type: 'thread-entry', orgId: 'o1', threadId: 'cos', entry: { id, kind: 'user', author: 'You', text, time: new Date().toISOString() } });
    await said('e1', 'before');
    await click(addButton());
    await click(button('Open scheduled tasks'));
    const elsewhere = button('Bolt');
    elsewhere.focus();
    await act(async () => writing.done({ ok: true }));
    await settle();
    expect(document.activeElement).toBe(elsewhere);
    await said('e2', 'after');
    await click(button('Open scheduled tasks'));
    const rows = all('.thread-content [data-kind]').map((x) => x.textContent ?? '');
    const at = (part: string) => rows.findIndex((r) => r.includes(part));
    expect(at('before')).toBeLessThan(at('Added: '));
    expect(at('Added: ')).toBeLessThan(at('after'));
  });

  it('Not now discards it and gives focus to the composer', async () => {
    await mount();
    await assign();
    await click(button('Not now'));
    expect(plan()).toBeNull();
    expect(added()).toBeNull();
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it.each([
    ['the task reads the org', card({ orgRepo: true }), 'This task can read the whole org. The app cannot add it.'],
    ['the account is not known', card({ account: null }), 'We could not tell which Claude account is signed in, so the task cannot be added.'],
  ])('is blocked, with the reason, when %s', async (_name, blocked, reason) => {
    await mount();
    await assign({ kind: 'card', card: blocked });
    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    expect(planText()).toContain(reason);
    await click(addButton());
    expect(add).not.toHaveBeenCalled();
  });

  const orgAccess = { state: 'ready', repository: 'example/notes', visibility: 'private', account: 'sam@example.com' };
  const withOrg = () => {
    const chooseScheduledOrg = vi.fn(async () => ({ ok: true }));
    const before = (window as unknown as { coa: Record<string, unknown> }).coa;
    (window as unknown as { coa: unknown }).coa = new Proxy(before, { get: (t, k: string) => (k === 'getScheduledOrgAccess' ? async () => orgAccess : k === 'chooseScheduledOrg' ? chooseScheduledOrg : t[k]) });
    return chooseScheduledOrg;
  };

  it('a task that reads the org asks for the choice, and can be added once it is made', async () => {
    await mount();
    const chooseScheduledOrg = withOrg();
    await assign({ kind: 'card', card: card({ orgRepo: true, orgChosen: false }) });
    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    expect(planText()).toContain('You have not yet chosen to share this org with Claude.');
    expect(planText()).toContain('The whole org, up to date at every run');
    await click(button('Choose'));
    expect(button('Use only the instructions')).toBeUndefined();
    await click(button('Use the whole org'));
    expect(chooseScheduledOrg).toHaveBeenCalledWith('o1', { repository: 'example/notes', visibility: 'private' });
    expect(dialog()).toBeNull();
    expect(planText()).not.toContain('You have not yet chosen');
    expect(document.activeElement).toBe(plan());
    await click(addButton());
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('a choice that no longer holds at the click is asked for again', async () => {
    await mount();
    withOrg();
    await assign({ kind: 'card', card: card({ orgRepo: true, orgChosen: true }) });
    add.mockResolvedValueOnce({ ok: false, error: 'orgNotChosen' });
    await click(addButton());
    expect(planText()).toContain('You have not yet chosen to share this org with Claude.');
    expect(q('.ds-schedule-plan .ds-banner')).toBeNull();
    expect(button('Choose')).toBeTruthy();
  });

  it('a task that changed is read again and shown anew, and needs a new click', async () => {
    await mount();
    await assign();
    add.mockResolvedValueOnce({ ok: false, error: 'changed' });
    read.mockResolvedValue({ kind: 'card', card: card({ token: 't2', task: { id: 'o', name: 'Zebra digest, new', cron: '0 6 * * *', enabled: true } }) });
    await click(addButton());
    expect(read).toHaveBeenLastCalledWith('o1', { id: 'o' });
    expect(add).toHaveBeenCalledTimes(1);
    expect(plan()!.querySelector('h3')!.textContent).toBe('Zebra digest, new');
    expect(planText()).toContain('The task changed after you read it, so nothing was added. This is how it is now.');
    expect(document.activeElement).toBe(plan());
    await click(addButton());
    expect(add).toHaveBeenLastCalledWith('o1', { id: 'o', token: 't2', owner: 'cos' });
    expect(added()).not.toBeNull();
  });

  it.each(['closedOrg', 'recordUnread', 'exists', 'otherOrg', 'orgRepo', 'builtIn', 'cut', 'noInstructions', 'readFailed', 'badOwner', 'writeFailed'] as const)('says why it was not added: %s', async (error) => {
    add.mockResolvedValue({ ok: false, error });
    await mount();
    await assign();
    await click(addButton());
    const said = q('.ds-schedule-plan .ds-banner')!.textContent!;
    expect(said).toMatch(/^[A-Z].+\.$/);
    expect(said).not.toContain('scheduled.');
    expect(added()).toBeNull();
  });

  it('nothing of the task reaches the transcript, the composer, an agent or a log', async () => {
    await mount();
    await assign();
    add.mockResolvedValueOnce({ ok: false, error: 'writeFailed' });
    await click(addButton());
    await click(addButton());
    expect(outward).not.toHaveBeenCalled();
    expect(draftText.get('o1|cos')).toBe('');
    expect(q<HTMLTextAreaElement>('textarea')!.value).toBe('');
    expect(all('[data-entry-id]')).toHaveLength(0);
    const said = JSON.stringify([logs, { ...globalThis.localStorage }, outward.mock.calls]);
    for (const secret of ['walrus', 'Zebra']) expect(said).not.toContain(secret);
  });

  it('stays with its org: not shown in another, and a late answer does not bring it there', async () => {
    const writing = later<ScheduledWriteResult>();
    add.mockReturnValue(writing.promise);
    await mount();
    await assign();
    await click(addButton());
    await click(button('Bolt'));
    expect(plan()).toBeNull();
    await act(async () => writing.done({ ok: true }));
    await settle();
    expect(q('.scheduled-add')).toBeNull();
    await click(button('Acme'));
    expect(added()!.textContent).toContain(NAME);
  });

  it('a late answer after a new card was read is dropped', async () => {
    const writing = later<ScheduledWriteResult>();
    add.mockReturnValue(writing.promise);
    await mount();
    await assign();
    await click(addButton());
    read.mockResolvedValue({ kind: 'card', card: card({ token: 't9' }) });
    await openSection();
    await showOthers();
    await click(button(`Assign ${NAME}`));
    await act(async () => writing.done({ ok: true }));
    await settle();
    expect(plan()).not.toBeNull();
    expect(added()).toBeNull();
  });
});

describe('the org chart', () => {
  const node = (id: string) => q(`.ds-org-node[data-node-id="${id}"]`)!;
  const items = async (id: string) => {
    await click(node(id).parentElement!.querySelector<HTMLElement>('button[aria-label^="More about"]')!);
    return all('[role="menuitem"]');
  };
  const openChart = () => click(button('Open org chart'));
  const tasks = () => all('.ds-org-task');
  const inCharge = () => q<HTMLSelectElement>('select[aria-label="In charge"]')!;
  const withCos = () => data({ own: [...data().own, { id: 'z', name: 'Inbox sweep', owner: 'cos', readAt: at(10, 11), cron: '0 8 * * *', enabled: true }] });

  it('has "Scheduled" with no number in the node menu, first, then Skills and the chat; it opens the section filtered by that owner', async () => {
    await mount();
    await openChart();
    const menu = await items(dep.id);
    expect(menu.map((m) => m.textContent).slice(0, 3)).toEqual(['Scheduled', 'Skills', 'Open chat']);
    await click(menu[0]);
    expect(inCharge().value).toBe(dep.id);
  });

  it('draws the tasks from what the app holds, starting no reading; a press opens the task and Back the list of its owner', async () => {
    await mount({ list: withCos() });
    await openChart();
    expect(getScheduled).not.toHaveBeenCalled();
    expect(stored).toHaveBeenCalledWith('o1');
    expect(tasks().map((x) => x.querySelector('.ds-org-task__name')?.textContent)).toEqual(['Inbox sweep', 'Morning numbers', 'Weekly review']);
    expect(node('cos').getAttribute('aria-label')).toContain('1 scheduled');
    expect(node(dep.id).getAttribute('aria-label')).toContain('1 scheduled');
    expect(view()).toBeNull();
    await click(tasks()[1]);
    expect(view()!.querySelector('h2')).not.toBeNull();
    await click(button('All scheduled tasks'));
    expect(inCharge().value).toBe(dep.id);
    expect(view()!.textContent).not.toContain('Weekly review');
  });

  it('reads again when the record changes', async () => {
    await mount();
    await openChart();
    stored.mockResolvedValue(withCos());
    await emit({ type: 'scheduled', orgId: 'o1' });
    expect(tasks()).toHaveLength(3);
  });

  it('with the section off there is no clock and no task, and nothing is asked', async () => {
    await mount({ on: false });
    await openChart();
    expect((await items(dep.id)).map((m) => m.textContent).join()).not.toContain('Scheduled');
    expect(all('button[aria-label^="Scheduled: "]')).toHaveLength(0);
    expect(tasks()).toHaveLength(0);
    expect(stored).not.toHaveBeenCalled();
  });
});

describe('the section opened from a clock', () => {
  const clock = () => button(`Scheduled: ${dep2.displayName}`);
  const none = () => data({ own: [data().own[0]] });
  const inCharge = () => q<HTMLSelectElement>('select[aria-label="In charge"]')!;
  const openEmptyMenu = () => click(button('New'));
  const menuItem = (text: string) => all('[role="menuitem"]').find((m) => m.textContent!.startsWith(text))!;

  it('keeps an owner with no task, also with one owner only: listed, its empty state, one "New" and nobody else\'s task', async () => {
    await mount({ list: none(), create: true });
    await click(clock());
    expect(inCharge().value).toBe(dep2.id);
    expect([...inCharge().options].map((o) => o.value)).toEqual(['', dep.id, dep2.id]);
    expect(view()!.textContent).toContain(`Nothing scheduled for ${dep2.displayName}`);
    expect(view()!.textContent).toContain('Ask for something you do every day or every week.');
    expect(view()!.textContent).not.toContain('Morning numbers');
    expect(all('.ds-scheduled button').filter((b) => b.textContent === 'New')).toHaveLength(1);
  });

  it('"Ask in chat" keeps the chat of the chief of staff and names the owner in the phrase, unsent', async () => {
    await mount({ list: none(), create: true });
    await click(clock());
    await openEmptyMenu();
    await click(menuItem('Ask in chat'));
    expect(draftText.get(threadKey('o1', 'cos'))).toContain(`Schedule a task for ${dep2.displayName}:`);
    expect(startTab).not.toHaveBeenCalled();
    expect(outward).not.toHaveBeenCalled();
  });

  it('"Fill in the form" opens the form with that owner chosen', async () => {
    await mount({ list: none(), create: true });
    await click(clock());
    await openEmptyMenu();
    await click(menuItem('Fill in the form'));
    expect(all<HTMLSelectElement>('[role="dialog"] select').some((s) => s.value === dep2.id)).toBe(true);
  });

  it.each([
    ['a failed reading', { reason: 'commandFailed' as const }],
    ['not signed in', { reason: 'notSignedIn' as const, own: [] }],
    ['not available', { reason: 'unavailable' as const, own: [] }],
  ])('never says nothing is scheduled after %s', async (_name, patch) => {
    await mount({ create: true, list: data({ own: [data().own[0]], ...patch }) });
    await click(clock());
    expect(view()!.textContent).not.toContain('Nothing scheduled');
  });

  it('in a closed org says only the title', async () => {
    await mount({ create: true, list: data({ own: [data().own[0]], canAdd: false, canChange: false }) });
    await click(clock());
    expect(view()!.textContent).toContain(`Nothing scheduled for ${dep2.displayName}`);
    expect(view()!.textContent).not.toContain('Ask for something you do');
    expect(all('.ds-scheduled button').filter((b) => b.textContent === 'New')).toHaveLength(0);
  });
});
