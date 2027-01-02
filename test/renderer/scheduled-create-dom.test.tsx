// @vitest-environment jsdom
// Creating a task from the app: the "New" menu, the form, the summary and every answer to a press, the chat's proposals,
// late switch-offs and "Schedule again". All data is invented.
import path from 'node:path';
import { planInputOf, readsOthers, writesShared } from '../../src/shared/scheduled-plan';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { App } from '../../src/renderer/App';
import { draftText } from '../../src/renderer/draft-text';
import type { ScheduledOwnTask, ScheduledTaskViewResult, ScheduledViewData } from '../../src/shared/scheduled';
import type { ScheduledCreateResult, ScheduledOrgAccess, ScheduledPlanCard, ScheduledPlanInput, ScheduledPlanResult } from '../../src/shared/scheduled-plan';
import type { TrialState } from '../../src/shared/scheduled-trial';
import { t } from '../../src/shared/strings';
import type { AppEvent, OrgSummary, OrgView, ThreadInfo, ScheduledTrialRun } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2027, 2, 10, 12, 0);
const at = (day: number, hour: number, minute = 0): string => new Date(2027, 2, day, hour, minute).toISOString();
const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), NOW);
const [dep] = chart.departments;

const NAME = 'Morning brief';
const WHAT = 'Say <b>hello</b> to **no one**.\n\n- then\n<img src=x onerror=alert(1)>';

const data = (patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({
  account: 'sam@example.com',
  own: [{ id: 'a', name: 'Morning numbers', owner: dep.id, readAt: at(10, 11), cron: '0 9 * * *', enabled: true }],
  others: [],
  readAt: at(10, 11),
  reason: null,
  unreadable: 0,
  gone: [],
  otherOrgs: [],
  otherAccount: false,
  canAdd: true,
  recordUnread: false,
  late: [], unrecorded: { count: 0, busy: false },
  canChange: true,
  ...patch,
});

const card = (patch: Partial<ScheduledPlanCard> = {}, input: Partial<ScheduledPlanInput> = {}): ScheduledPlanCard => {
  const i: ScheduledPlanInput = { name: NAME, what: WHAT, schedule: { kind: 'weekdays', at: '08:30' }, owner: 'cos', ...input };
  return {
    planId: 'p1',
    input: i,
    task: { id: 'p1', name: i.name, cron: '30 8 * * 1-5', enabled: true, connectors: [], repositories: [], time: { form: i.schedule, blocked: null } },
    stated: { never: 'Write to people', ifUnsure: 'Say so' },
    scope: { knows: 'instructions', shared: false, readsOthers: false, trial: 'notNeeded', connectors: [] },
    instructions: `${i.what}\n\nIn charge: Ada.`,
    account: 'sam@example.com',
    blocked: [],
    ...patch,
  };
};
const done = (patch: Partial<Extract<ScheduledCreateResult, { ok: true }>> = {}): ScheduledCreateResult => ({ ok: true, id: 'a', name: NAME, recordSaved: true, once: false, firstRun: at(11, 8, 30), ...patch });

const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
const org2: OrgSummary = { ...org, id: 'o2', path: '/hq2', name: 'Bolt' };
const viewOf = (o: OrgSummary): OrgView => ({ org: o, departments: chart.departments.map((d) => ({ id: d.id, agent: d.agent, persona: d.displayName, role: d.displayName })), waiting: [], frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: [] });
const thread = (orgId: string, threadId: string): ThreadInfo => ({ orgId, threadId: threadId as ThreadInfo['threadId'], busy: false, handoffsWaiting: 0, title: '', speaker: 'Ada', entries: [], streaming: '' });

const getScheduled = vi.fn<(orgId: string, force?: boolean) => Promise<ScheduledViewData>>();
const getScheduledStored = vi.fn<(orgId: string) => Promise<ScheduledViewData>>();
const getTask = vi.fn<(orgId: string, id: string) => Promise<ScheduledTaskViewResult>>();
const planTask = vi.fn<(orgId: string, input: ScheduledPlanInput) => Promise<ScheduledPlanResult>>();
const create = vi.fn<(orgId: string, input: { planId: string }) => Promise<ScheduledCreateResult>>();
const discard = vi.fn<(orgId: string, planId: string) => Promise<void>>(async () => undefined);
const dismissLate = vi.fn<(orgId: string, key: string) => Promise<boolean>>();
const openExternal = vi.fn(async (_url: string) => undefined);
const send = vi.fn();
const getTrial = vi.fn<(orgId: string, input: { planId: string }) => Promise<TrialState | null>>();
const tryPlan = vi.fn<(orgId: string, input: { planId: string }) => Promise<TrialState>>();
const stopTrial = vi.fn<(orgId: string, input: { planId: string }) => Promise<TrialState>>();
const orgAccess = vi.fn<() => Promise<ScheduledOrgAccess>>();
const chooseOrg = vi.fn<() => Promise<{ ok: true }>>();
const sync = vi.fn(async () => undefined);

let host: HTMLDivElement;
let root: Root;
const listeners = new Set<(e: AppEvent) => void>();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const named = (b: Element) => b.getAttribute('aria-label') ?? b.textContent ?? '';
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find((b) => named(b) === label || b.textContent === label)!;
const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).focus();
    (el as HTMLElement).click();
  });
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
const set = (el: Element, value: string) =>
  act(async () => {
    const proto = Object.getPrototypeOf(el) as object;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
const later = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const view = () => q('.ds-scheduled');
const dialog = () => q('.ds-scrim:not(.is-leaving) [role="dialog"]');
/** The control of a field of the form, by its label. */
function field<T extends Element = HTMLInputElement>(label: string): T {
  const found = [...dialog()!.querySelectorAll('label')].find((l) => l.textContent === label);
  return document.getElementById(found!.getAttribute('for')!) as unknown as T;
}
const plans = () => all('.scheduled-plan');
const planCard = (i = 0) => plans()[i]?.querySelector<HTMLElement>('.ds-schedule-plan') ?? null;
/** The buttons of one summary, its disclosure and the link of what it knows apart. */
const buttons = (i = 0) => [...(plans()[i]?.querySelectorAll('button') ?? [])].map(named).filter((x) => x !== t('scheduled.plan.full') && x !== t('scheduled.plan.knowsChangeName'));
const banners = (i = 0) => [...(plans()[i]?.querySelectorAll('.ds-banner') ?? [])];
const primary = (i = 0) => plans()[i]?.querySelector<HTMLButtonElement>('.ds-schedule-plan__action button') ?? null;
const said = () => all('[role="status"]').map((x) => x.textContent);

async function mount({ on = true, list = data() }: { on?: boolean; list?: ScheduledViewData } = {}) {
  getScheduled.mockResolvedValue(list);
  getScheduledStored.mockResolvedValue(list);
  const known: Record<string, unknown> = {
    listOrgs: async () => ({ orgs: [org, org2], activeOrgId: 'o1' }),
    activateOrg: async (id: string) => viewOf(id === 'o1' ? org : org2),
    getOrgView: async (id: string) => viewOf(id === 'o1' ? org : org2),
    getOrgChart: async () => ({ chart, live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} } }),
    getThread: async (orgId: string, threadId: string) => thread(orgId, threadId),
    listTabs: async () => [],
    getDispatches: async () => [],
    getTips: async () => null,
    getAbout: async () => ({ scheduledSection: true, scheduledCreate: on }),
    onEvent: (fn: (e: AppEvent) => void) => (listeners.add(fn), () => listeners.delete(fn)),
    getScheduled,
    getScheduledStored,
    getScheduledTask: getTask,
    planScheduledTask: planTask,
    createScheduledTask: create,
    discardScheduledPlan: discard,
    dismissScheduledCreation: dismissLate,
    openExternal,
    send,
    getScheduledTrial: getTrial,
    tryScheduledPlan: tryPlan,
    stopScheduledTrial: stopTrial,
    getScheduledOrgAccess: orgAccess,
    chooseScheduledOrg: chooseOrg,
    sync,
  };
  (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (o, k: string) => o[k] ?? (async () => null) });
  await act(async () => root.render(<App />));
  await settle();
}
const openSection = () => click(button(t('scheduled.open')));
const openNew = async (entry: 'ask' | 'form') => {
  await click(button(t('scheduled.new.action'), view()!));
  await click(all('[role="menuitem"]').find((m) => m.textContent!.startsWith(t(`scheduled.new.${entry}`)))!);
};
const openForm = async () => {
  await openSection();
  await openNew('form');
};
const submit = () => click(button(t('scheduled.form.submit')));
/** From the form to its summary, in the section. */
async function summary(shown: ScheduledPlanCard = card()) {
  planTask.mockResolvedValue({ ok: true, card: shown });
  await openForm();
  await submit();
}
const press = () => click(primary()!);
/** The guard of a summary that took another's place is over. */
const wait = () => vi.setSystemTime(new Date(Date.now() + 1000));
const propose = (shown: ScheduledPlanCard, orgId = 'o1') => emit({ type: 'scheduled-plan', orgId, card: shown });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  globalThis.localStorage?.clear?.();
  draftText.deleteOrg('o1');
  draftText.deleteOrg('o2');
  listeners.clear();
  for (const fn of [getScheduled, getScheduledStored, getTask, planTask, create, dismissLate, send, getTrial, tryPlan, stopTrial, orgAccess, chooseOrg]) fn.mockReset();
  sync.mockClear();
  getTrial.mockResolvedValue(null);
  orgAccess.mockResolvedValue({ state: 'off', account: null });
  chooseOrg.mockResolvedValue({ ok: true });
  discard.mockClear();
  openExternal.mockClear();
  getTask.mockResolvedValue({ ok: false, reason: 'notFound' });
  create.mockResolvedValue(done());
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

describe('with creating switched off', () => {
  it('shows nothing of it: no New, no examples, no late banner, no summary from the chat', async () => {
    await mount({ on: false, list: data({ own: [], late: [{ key: 'k', name: NAME, state: 'on' }] }) });
    await propose(card());
    expect(plans()).toHaveLength(0);
    await openSection();
    expect(button(t('scheduled.new.action'))).toBeUndefined();
    expect(view()!.textContent).toContain(t('scheduled.empty.title'));
    expect(view()!.textContent).not.toContain(t('scheduled.empty.body'));
    expect(view()!.querySelector('.ds-banner')).toBeNull();
  });

  it('offers no "Schedule again"', async () => {
    await mount({ on: false, list: data({ own: [{ id: 'e', name: 'Once', owner: dep.id, readAt: at(10, 11), once: at(8, 9), enabled: false, endedReason: 'run_once_fired' }] }) });
    await openSection();
    await click(button(t('scheduled.more')));
    expect(button(t('scheduled.again'))).toBeUndefined();
  });
});

describe('the New menu', () => {
  it('is in the head when there are tasks, with both ways and what each does', async () => {
    await mount();
    await openSection();
    expect(all('.ds-scheduled .ds-button--primary')).toHaveLength(1);
    await click(button(t('scheduled.new.action')));
    expect(all('[role="menuitem"]').map((m) => m.textContent)).toEqual([`${t('scheduled.new.ask')}Ada asks what is missing`, `${t('scheduled.new.form')}You choose everything yourself`]);
  });

  it('is the action of the empty state when there are none, once, with what can be asked', async () => {
    await mount({ list: data({ own: [] }) });
    await openSection();
    expect(all('button').filter((b) => b.textContent === t('scheduled.new.action'))).toHaveLength(1);
    expect(q('.ds-scheduled__empty')!.textContent).toContain('Ask for something you do every day or every week. Claude does it, even with this computer off.');
    expect(q('.ds-scheduled__examples')).toBeNull();
  });

  it.each([
    ['nothing can be added', data({ canAdd: false })],
    ['the account is signed out', data({ reason: 'notSignedIn', canAdd: true })],
    ['the account has no scheduled tasks', data({ reason: 'unavailable', canAdd: true })],
  ])('is not there when %s', async (_why, list) => {
    await mount({ list });
    await openSection();
    expect(button(t('scheduled.new.action'))).toBeUndefined();
  });

  it('"Ask in chat" goes to the chief of staff with the phrase after what was typed, not sent, its end selected', async () => {
    await mount();
    await set(q('textarea')!, 'Already typed');
    await openSection();
    await openNew('ask');
    await settle();
    const box = q<HTMLTextAreaElement>('textarea')!;
    expect(box.value).toBe(`Already typed\n${t('scheduled.new.phrase')}`);
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe('...');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the form', () => {
  it('starts on the name, has two named groups and the plain defaults', async () => {
    await mount();
    await openForm();
    expect(dialog()!.textContent).toContain(t('scheduled.form.newTitle'));
    expect(document.activeElement).toBe(field(t('scheduled.form.name')));
    expect(all('[role="dialog"] [role="group"]').map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent)).toEqual([t('scheduled.form.groupWhat'), t('scheduled.form.groupWhen')]);
    expect(field<HTMLSelectElement>(t('scheduled.form.often')).value).toBe('weekdays');
    expect(field<HTMLSelectElement>(t('scheduled.form.at')).value).toBe('08:30');
    expect(field<HTMLSelectElement>(t('scheduled.plan.owner')).value).toBe('cos');
    expect(dialog()!.textContent).toContain(t('scheduled.plan.runsOnClaude'));
    expect(dialog()!.textContent).toContain(t('scheduled.form.whatHelp'));
    await set(field(t('scheduled.form.often')), 'once');
    expect(field<HTMLSelectElement>(t('scheduled.form.day')).value).toBe('2027-03-11');
    expect(all('[role="dialog"] .ds-button--primary')).toHaveLength(1);
  });

  it('keeps the Tab order of what is read, and submits with its primary button', async () => {
    await mount();
    await openForm();
    const controls = [...dialog()!.querySelectorAll('input, textarea, select, button')].map((c) => (c.tagName === 'BUTTON' ? named(c) : (c.closest('label') ?? dialog()!.querySelector(`label[for="${c.id}"]`)!).textContent));
    expect(controls).toEqual([t('scheduled.form.name'), t('scheduled.form.what'), t('scheduled.plan.reads'), t('scheduled.form.updates'), t('scheduled.form.often'), t('scheduled.form.at'), t('scheduled.plan.knowsOrg'), t('scheduled.plan.knowsInstructions'), t('scheduled.plan.owner'), t('tab.closeDialog.cancel'), t('scheduled.form.submit')]);
    const submitter = button(t('scheduled.form.submit'));
    expect(submitter.type).toBe('submit');
    expect(submitter.getAttribute('form')).toBe(dialog()!.querySelector('form')!.id);
  });

  it('asks for a summary of what was filled in, once', async () => {
    await mount();
    await openForm();
    const answer = later<ScheduledPlanResult>();
    planTask.mockReturnValue(answer.promise);
    await set(field(t('scheduled.form.name')), NAME);
    await set(field(t('scheduled.form.what')), WHAT);
    await set(field(t('scheduled.form.often')), 'weekly');
    await set(field(t('scheduled.form.day')), '5');
    await set(field(t('scheduled.form.at')), '18:00');
    await set(field(t('scheduled.plan.owner')), dep.id);
    await act(async () => dialog()!.querySelector('form')!.requestSubmit());
    await act(async () => dialog()!.querySelector('form')!.requestSubmit());
    expect(planTask.mock.calls).toEqual([['o1', { name: NAME, what: WHAT, schedule: { kind: 'weekly', day: 5, at: '18:00' }, owner: dep.id, reads: '', updates: '', knows: 'instructions' }]]);
    expect(dialog()!.querySelector('button[aria-busy="true"]')).toBeTruthy();
    await act(async () => answer.resolve({ ok: true, card: card() }));
    await settle();
    expect(dialog()).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['name', 'missing', t('scheduled.form.name'), 'Give it a name.'],
    ['name', 'tooLong', t('scheduled.form.name'), 'Keep it within 100 characters.'],
    ['what', 'missing', t('scheduled.form.what'), 'Say what it should do.'],
    ['what', 'tooLong', t('scheduled.form.what'), 'Keep it within 4000 characters.'],
    ['schedule', 'badTime', t('scheduled.form.at'), 'The app cannot set this time. Choose another.'],
    ['schedule', 'past', t('scheduled.form.at'), 'This time has already passed.'],
    ['schedule', 'tooSoon', t('scheduled.form.at'), 'The first run could be less than 5 minutes away. Set a later time.'],
    ['owner', 'badOwner', t('scheduled.plan.owner'), t('scheduled.add.error.badOwner')],
  ] as const)('says %s %s beside its field', async (name, error, label, text) => {
    await mount();
    await openForm();
    planTask.mockResolvedValue({ ok: false, error, field: name });
    await submit();
    const control = field(label);
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(control.getAttribute('aria-describedby')!.split(' ').at(-1)!)!.textContent).toBe(text);
    expect(dialog()!.querySelector('.ds-dialog__error')).toBeNull();
  });

  it.each([
    ['closedOrg', t('scheduled.form.closedOrg')],
    ['recordUnread', t('scheduled.form.recordUnread')],
    ['off', t('scheduled.form.off')],
  ] as const)('says %s for the whole form', async (error, text) => {
    await mount();
    await openForm();
    planTask.mockResolvedValue({ ok: false, error });
    await submit();
    expect(dialog()!.textContent).toContain(text);
    expect(plans()).toHaveLength(0);
  });

  it('says so when the call does not come back', async () => {
    await mount();
    await openForm();
    planTask.mockRejectedValue(new Error('gone'));
    await submit();
    expect(dialog()!.textContent).toContain(t('scheduled.form.failed', { button: t('scheduled.form.submit') }));
    expect(button(t('scheduled.form.submit')).getAttribute('aria-busy')).toBeNull();
  });

  it('keeps what was typed when closed, until its summary is shown', async () => {
    await mount();
    await openForm();
    await set(field(t('scheduled.form.name')), 'Draft');
    await set(field(t('scheduled.form.what')), 'Half a thought');
    await esc();
    expect(dialog()).toBeNull();
    await openNew('form');
    expect(field(t('scheduled.form.name')).value).toBe('Draft');
    expect(field(t('scheduled.form.what')).value).toBe('Half a thought');
    planTask.mockResolvedValue({ ok: true, card: card() });
    await submit();
    await click(button(t('scheduled.backToList')));
    await openNew('form');
    expect(field(t('scheduled.form.name')).value).toBe('');
  });

  it('drops a summary that arrives after it was closed, and discards its plan', async () => {
    await mount();
    await openForm();
    const answer = later<ScheduledPlanResult>();
    planTask.mockReturnValue(answer.promise);
    await submit();
    await click(button(t('tab.closeDialog.cancel')));
    await act(async () => answer.resolve({ ok: true, card: card() }));
    await settle();
    expect(plans()).toHaveLength(0);
    expect(discard.mock.calls).toEqual([['o1', 'p1']]);
  });
});

describe('the summary', () => {
  it.each(['read', 'notKnown'] as const)('says under the one in charge what the task knows of that department: %s', async (ownerRules) => {
    await mount();
    await summary(card({ ownerRules }, { owner: dep.id }));
    expect(planCard()!.textContent).toContain(t(`scheduled.owner.${ownerRules}`, { owner: dep.displayName }));
  });

  it('says nothing of it for the chief of staff', async () => {
    await mount();
    await summary();
    expect(planCard()!.textContent).not.toContain('rules');
  });

  it('takes the focus itself, with the text asked for whole and nothing of it read as markup', async () => {
    await mount();
    await summary(card({ like: 'Weekly <i>review</i>' }));
    expect(document.activeElement).toBe(planCard());
    expect(planCard()!.getAttribute('role')).toBe('group');
    expect(document.getElementById(planCard()!.getAttribute('aria-labelledby')!)!.textContent).toBe(NAME);
    expect(planCard()!.querySelector('.scheduled-text')!.textContent).toBe(WHAT);
    expect(planCard()!.querySelector('b, img, i, strong, li img')).toBeNull();
    expect(planCard()!.textContent).toContain('Taken from your task “Weekly <i>review</i>”: where it runs on Claude, and which model it uses.');
    for (const word of ['Write to people', 'Say so', 'sam@example.com', t('scheduled.plan.usesNone'), t('scheduled.plan.askedNote'), t('scheduled.plan.onlyThese')]) expect(planCard()!.textContent).toContain(word);
    await click([...planCard()!.querySelectorAll('summary, button')].find((e) => e.textContent === t('scheduled.plan.full'))!);
    expect(planCard()!.querySelector('.ds-plain-text')!.textContent).toBe(card().instructions);
    expect(buttons()).toEqual([t('scheduled.create.confirm'), t('scheduled.try'), t('scheduled.create.change'), t('scheduled.notNow')]);
    // The list, with its "New", is hidden while the summary is shown.
    expect(all('.ds-scheduled .ds-button--primary').filter((b) => !b.closest('[hidden]'))).toHaveLength(1);
    expect(button(t('scheduled.backToList'))).toBeTruthy();
  });

  it('sends only the id of the plan, once for a double press, then says it was created and offers to open it', async () => {
    await mount();
    await summary();
    const answer = later<ScheduledCreateResult>();
    create.mockReturnValue(answer.promise);
    const send = primary()!;
    await act(async () => {
      send.focus();
      send.click();
      send.click();
    });
    await settle();
    expect(create.mock.calls).toEqual([['o1', { planId: 'p1' }]]);
    expect(primary()!.textContent).toBe(t('scheduled.create.busy'));
    await act(async () => answer.resolve(done()));
    await settle();
    const text = 'Created: Morning brief. First run tomorrow at';
    expect(plans()[0].querySelector('.ds-chat-sysline')!.textContent).toContain(text);
    expect(said().some((s) => s?.startsWith(text))).toBe(true);
    expect(buttons()).toEqual([t('scheduled.openInSection', { section: t('scheduled.title') })]);
    expect(document.activeElement).toBe(button(t('scheduled.openInSection', { section: t('scheduled.title') })));
    getTask.mockResolvedValue({ ok: false, reason: 'notFound' });
    await click(button(t('scheduled.openInSection', { section: t('scheduled.title') })));
    expect(q('.ds-scheduled-detail__name')!.textContent).toBe('Morning numbers');
    expect(plans()).toHaveLength(0);
  });

  const check = t('scheduled.checkOnClaude');
  const close = t('scheduled.delete.close');
  const rest = [t('scheduled.create.change'), t('scheduled.notNow')];
  const cases: [string, ScheduledCreateResult | 'rejects', string, string[]][] = [
    ['not saved', done({ recordSaved: false }), `${NAME} was created on Claude as you approved it, but it is not saved in this org yet. The app tries again the next time you open the org.`, [check, close]],
    ['refused', { ok: false, reason: 'refused' }, t('scheduled.create.refused'), [t('scheduled.tryAgain'), ...rest]],
    ['notSent', { ok: false, reason: 'notSent' }, t('scheduled.create.notSent'), [t('scheduled.tryAgain'), ...rest]],
    ['writeFailed', { ok: false, reason: 'writeFailed' }, t('scheduled.create.writeFailed'), [t('scheduled.tryAgain'), ...rest]],
    ['unconfirmed', { ok: false, reason: 'unconfirmed' }, 'We could not confirm that the task was created. It may exist on Claude, so check there before you ask for it again.', [check, close]],
    ['a rejected call', 'rejects', t('scheduled.create.unconfirmed'), [check, close]],
    ['an unknown answer', { ok: false, reason: 'new' } as never, t('scheduled.create.unconfirmed'), [check, close]],
    ['switchedOff', { ok: false, reason: 'switchedOff', id: 'x' }, t('scheduled.create.switchedOff'), [check, close]],
    ['notSwitchedOff', { ok: false, reason: 'notSwitchedOff', id: 'x' }, t('scheduled.create.notSwitchedOff'), [check, close]],
    ['expired', { ok: false, reason: 'expired' }, t('scheduled.create.expired', { button: t('scheduled.create.again') }), [t('scheduled.create.again'), ...rest]],
    ['account', { ok: false, reason: 'account' }, t('scheduled.create.account', { button: t('scheduled.create.again') }), [t('scheduled.create.again'), ...rest]],
    ['past', { ok: false, reason: 'past' }, t('scheduled.create.past', { button: t('scheduled.create.change') }), rest],
    ['tooSoon', { ok: false, reason: 'tooSoon' }, t('scheduled.create.tooSoon', { button: t('scheduled.create.change'), minutes: 5 }), rest],
    ['badOwner', { ok: false, reason: 'badOwner' }, t('scheduled.create.badOwner', { button: t('scheduled.create.change') }), rest],
    ['blocked', { ok: false, reason: 'blocked' }, t('scheduled.create.blocked', { button: t('scheduled.create.change') }), rest],
    ['closedOrg', { ok: false, reason: 'closedOrg' }, t('scheduled.create.closedOrg'), [t('scheduled.notNow')]],
    ['recordUnread', { ok: false, reason: 'recordUnread' }, t('scheduled.create.recordUnread'), [t('scheduled.notNow')]],
    ['off', { ok: false, reason: 'off' }, t('scheduled.create.off'), [t('scheduled.notNow')]],
  ];
  it.each(cases)('%s: its words, its buttons and no second request by itself', async (_name, result, text, expected) => {
    await mount();
    await summary();
    if (result === 'rejects') create.mockRejectedValue(new Error('gone'));
    else create.mockResolvedValue(result);
    await press();
    expect(banners()).toHaveLength(1);
    expect(banners()[0].textContent).toContain(text);
    expect(buttons()).toEqual(expected);
    expect(said()).toContain(text);
    expect(button(t('scheduled.create.confirm'))).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    // Where the card went, focus is on its first button; where it stays, it stays in it.
    expect(plans()[0].contains(document.activeElement)).toBe(true);
    const assertive = ['refused', 'notSent', 'writeFailed', 'notSwitchedOff'].includes(_name);
    expect(banners()[0].getAttribute('role')).toBe(assertive ? 'alert' : 'status');
  });

  it('"Try again" sends the same plan', async () => {
    await mount();
    await summary();
    create.mockResolvedValue({ ok: false, reason: 'refused' });
    await press();
    create.mockResolvedValue(done());
    await press();
    expect(create.mock.calls).toEqual([['o1', { planId: 'p1' }], ['o1', { planId: 'p1' }]]);
    expect(plans()[0].textContent).toContain('Created: Morning brief.');
  });

  it('"Redo the summary" plans with the same input and waits for a new press', async () => {
    await mount();
    await summary();
    create.mockResolvedValue({ ok: false, reason: 'expired' });
    await press();
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2' }) });
    await press();
    expect(planTask.mock.calls.at(-1)).toEqual(['o1', card().input]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(buttons()[0]).toBe(t('scheduled.create.confirm'));
    expect(document.activeElement).toBe(planCard());
    // It took another's place: a press at once is not a second answer.
    await press();
    expect(create).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(NOW.getTime() + 499));
    await press();
    expect(create).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(NOW.getTime() + 500));
    await press();
    expect(create.mock.calls.at(-1)).toEqual(['o1', { planId: 'p2' }]);
  });

  it('says on the card why no new summary could be made', async () => {
    await mount();
    await summary();
    create.mockResolvedValue({ ok: false, reason: 'expired' });
    await press();
    planTask.mockResolvedValue({ ok: false, error: 'closedOrg' });
    await press();
    expect(banners()[0].textContent).toBe(t('scheduled.form.closedOrg'));
  });

  it('adds a warning of its own to any answer with a call the app did not ask for', async () => {
    await mount();
    await summary();
    create.mockResolvedValue(done({ alarm: 'unasked' }));
    await press();
    const alarm = banners()[0];
    expect(alarm.textContent).toContain(t('scheduled.action.error.unasked'));
    expect(alarm.getAttribute('role')).toBe('alert');
    expect(buttons()).toEqual([t('scheduled.openInSection', { section: t('scheduled.title') }), t('scheduled.checkOnClaude'), t('scheduled.delete.close')]);
    await click(button(t('scheduled.checkOnClaude'), plans()[0]));
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/code/routines');
    await click(button(t('scheduled.delete.close'), plans()[0]));
    expect(banners()).toHaveLength(0);
  });

  it('a warning left by a summary put aside can still be closed', async () => {
    await mount();
    await summary();
    create.mockResolvedValue({ ok: false, reason: 'refused', alarm: 'unasked' });
    await press();
    await click(button(t('scheduled.notNow')));
    expect(buttons()).toEqual([t('scheduled.checkOnClaude'), t('scheduled.delete.close')]);
    await click(button(t('scheduled.delete.close'), plans()[0]));
    expect(banners()).toHaveLength(0);
  });

  it('"Not now" discards the plan and leaves a line', async () => {
    await mount();
    await summary();
    await click(button(t('scheduled.notNow')));
    expect(discard.mock.calls).toEqual([['o1', 'p1']]);
    expect(plans()[0].textContent).toContain('Not created: Morning brief');
    expect(planCard()).toBeNull();
    expect(plans()[0].contains(document.activeElement)).toBe(true);
    await click(button(t('scheduled.backToList')));
    expect(view()!.textContent).not.toContain('Summary waiting');
  });

  it('"Change something" opens the form filled from it, and the new summary takes its place', async () => {
    await mount();
    await summary(card({}, { schedule: { kind: 'daily', at: '08:15' }, owner: dep.id }));
    await click(button(t('scheduled.create.change')));
    expect(field(t('scheduled.form.name')).value).toBe(NAME);
    expect(field(t('scheduled.form.what')).value).toBe(WHAT);
    expect(field<HTMLSelectElement>(t('scheduled.form.at')).value).toBe('08:15');
    expect(field<HTMLSelectElement>(t('scheduled.plan.owner')).value).toBe(dep.id);
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2' }) });
    await submit();
    expect(plans()).toHaveLength(1);
    expect(discard.mock.calls).toEqual([['o1', 'p1']]);
    expect(document.activeElement).toBe(planCard());
    await press();
    expect(create).not.toHaveBeenCalled();
    wait();
    await press();
    expect(create.mock.calls).toEqual([['o1', { planId: 'p2' }]]);
  });

  it('keeps a waiting one when the list is shown again, with one line to it', async () => {
    await mount();
    await summary();
    await esc();
    expect(planCard()).toBeNull();
    expect(view()!.textContent).toContain('Summary waiting: Morning brief');
    await click(button(t('scheduled.create.see')));
    expect(planCard()).toBeTruthy();
    // Also after leaving the section.
    await click(button(t('scheduled.backToList')));
    await click(button(t('scheduled.back')));
    await openSection();
    expect(view()!.textContent).toContain('Summary waiting: Morning brief');
  });

  it('blocks a single time that passes while it waits', async () => {
    await mount();
    const once = card({}, { schedule: { kind: 'once', date: '2027-03-10', at: '12:10' } });
    once.task = { ...once.task, cron: undefined, once: at(10, 12, 10) };
    await summary(once);
    vi.setSystemTime(new Date(2027, 2, 10, 12, 11));
    await press();
    expect(create).not.toHaveBeenCalled();
    expect(primary()!.getAttribute('aria-disabled')).toBe('true');
    expect(planCard()!.textContent).toContain(t('scheduled.form.past'));
  });

  it('sets a timer for the instant a single time passes', async () => {
    // The clock and the timers move together, and fast-forward: a timer that ran on real time beside a frozen date could
    // fire before the date was moved, on a slow machine, and was then not set again.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    await mount();
    const once = card({}, { schedule: { kind: 'once', date: '2027-03-10', at: '12:10' } });
    once.task = { ...once.task, cron: undefined, once: at(10, 12, 10) };
    await summary(once);
    expect(primary()!.getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => void (await vi.advanceTimersByTimeAsync(10 * 60_000)));
    expect(primary()!.getAttribute('aria-disabled')).toBe('true');
  });

  it.each<[string, ScheduledPlanCard['blocked'], string]>([
    ['a missing connector', ['connectorMissing'], 'https://claude.ai/customize/connectors'],
    ['a second reason that is solved on claude.ai', ['listUnread', 'connectorMissing'], 'https://claude.ai/customize/connectors'],
  ])('%s: "Open Claude" opens the page that solves it', async (_name, blocked, url) => {
    await mount();
    await summary(card({ blocked }));
    openExternal.mockClear();
    await click(button(t('scheduled.openClaude'), planCard()!));
    expect(openExternal).toHaveBeenCalledWith(url);
    expect(create).not.toHaveBeenCalled();
  });

  it.each(['listUnread', 'noEnvironment', 'unknownAccount'] as const)('%s: blocked, says why, and "Check now" reads the account and plans again', async (block) => {
    await mount();
    await summary(card({ blocked: [block] }));
    expect(primary()!.getAttribute('aria-disabled')).toBe('true');
    expect(planCard()!.textContent).toContain(t(`scheduled.create.${block}`, { button: t('scheduled.refresh') }));
    await press();
    expect(create).not.toHaveBeenCalled();
    // Only a missing environment is solved on claude.ai.
    const site = block === 'noEnvironment' ? [t('scheduled.openClaude')] : [];
    expect(buttons()).toEqual([t('scheduled.create.confirm'), t('scheduled.refresh'), ...site, t('scheduled.create.change'), t('scheduled.notNow')]);
    if (block === 'noEnvironment') {
      await click(button(t('scheduled.openClaude'), planCard()!));
      expect(openExternal).toHaveBeenCalledWith('https://claude.ai/code/routines');
      expect(create).not.toHaveBeenCalled();
    }
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2', blocked: [block] }) });
    await click(button(t('scheduled.refresh'), planCard()!));
    expect(getScheduled).toHaveBeenLastCalledWith('o1', true);
    expect(planTask).toHaveBeenLastCalledWith('o1', card().input);
    expect(said()).toContain(t('scheduled.create.nothingChanged'));
    wait();
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p3' }) });
    await click(button(t('scheduled.refresh'), planCard()!));
    expect(primary()!.getAttribute('aria-disabled')).toBeNull();
    expect(plans()).toHaveLength(1);
    expect(discard.mock.calls).toEqual([['o1', 'p1'], ['o1', 'p2']]);
  });
});

describe('from the chat', () => {
  const other = () => card({ planId: 'p2' }, { name: 'Second' });

  it('waits at the end of the thread without taking the focus, and says so', async () => {
    await mount();
    const box = q<HTMLTextAreaElement>('textarea')!;
    box.focus();
    await propose(card());
    expect(planCard()).toBeTruthy();
    expect(document.activeElement).toBe(box);
    expect(said()).toContain('Summary ready: Morning brief');
    await press();
    expect(create.mock.calls).toEqual([['o1', { planId: 'p1' }]]);
  });

  it('is replaced by a newer one while it only waits', async () => {
    await mount();
    await propose(card());
    await propose(other());
    expect(plans()).toHaveLength(1);
    expect(planCard()!.textContent).toContain('Second');
    expect(discard.mock.calls).toEqual([['o1', 'p1']]);
    await press();
    expect(create).not.toHaveBeenCalled();
  });

  it('never takes the place of one being created, nor of one not certain', async () => {
    await mount();
    await propose(card());
    const answer = later<ScheduledCreateResult>();
    create.mockReturnValue(answer.promise);
    await press();
    await propose(other());
    expect(plans()).toHaveLength(2);
    expect(discard).not.toHaveBeenCalled();
    await act(async () => answer.resolve({ ok: false, reason: 'unconfirmed' }));
    await settle();
    await propose(card({ planId: 'p3' }, { name: 'Third' }));
    expect(plans()).toHaveLength(2);
    expect(plans()[0].textContent).toContain(t('scheduled.create.unconfirmed'));
    expect(plans()[1].textContent).toContain('Third');
    expect(all('.scheduled-plan .ds-button--primary')).toHaveLength(1);
    await click(button(t('scheduled.delete.close'), plans()[0]));
    expect(plans()).toHaveLength(1);
  });

  it('for another org raises a notice, keeps the view and is there on that org', async () => {
    await mount();
    await openSection();
    await propose(card(), 'o2');
    expect(view()).toBeTruthy();
    expect(q('.ds-toast')!.textContent).toContain('Summary ready: Morning brief');
    expect(plans()).toHaveLength(0);
    await click(button(t('dispatch.toast.open', { cosName: 'Ada' })));
    expect(planCard()).toBeTruthy();
  });

  it('raises the notice when the chat is not on screen', async () => {
    await mount();
    await openSection();
    await propose(card());
    expect(q('.ds-toast')!.textContent).toContain('Summary ready: Morning brief');
  });
});

describe('tasks switched off later', () => {
  const late = (patch: object = {}) => ({ key: 'k', name: NAME, state: 'off' as const, ...patch });

  it('says an off one, and closing it reads again', async () => {
    await mount({ list: data({ own: [], late: [late()] }) });
    await openSection();
    const banner = q('.ds-scheduled .ds-banner')!;
    expect(banner.textContent).toContain('Morning brief: this task was not as you approved it, or could not be checked, so it is switched off on Claude.');
    expect([...banner.querySelectorAll('button')].map(named)).toEqual([t('scheduled.checkOnClaude'), t('scheduled.delete.close')]);
    dismissLate.mockResolvedValue(true);
    getScheduledStored.mockResolvedValue(data({ own: [] }));
    await click(button(t('scheduled.delete.close'), banner));
    expect(dismissLate.mock.calls).toEqual([['o1', 'k']]);
    expect(q('.ds-scheduled .ds-banner:not(.is-leaving)')).toBeNull();
  });

  it.each([
    ['off', t('scheduled.late.closedOff', { name: NAME })],
    ['on', t('scheduled.late.closedOn', { name: NAME })],
  ] as const)('says one switched off for the closed org in its own words (%s)', async (state, text) => {
    await mount({ list: data({ late: [late({ state, closed: true })] }) });
    await openSection();
    expect(q('.ds-scheduled .ds-banner')!.textContent).toContain(text);
    expect(q('.ds-scheduled .ds-banner')!.textContent).not.toContain('not as you approved it');
  });

  it('keeps it when it cannot be forgotten', async () => {
    await mount({ list: data({ late: [late()] }) });
    await openSection();
    dismissLate.mockResolvedValue(false);
    await click(button(t('scheduled.delete.close')));
    expect(q('.ds-scheduled .ds-banner')).toBeTruthy();
  });

  it('cannot close one not confirmed off, and names an unasked call and a task with no name', async () => {
    await mount({ list: data({ late: [late({ state: 'on', name: undefined, unasked: true })] }) });
    await openSection();
    const banner = q('.ds-scheduled .ds-banner')!;
    expect(banner.classList.contains('ds-banner--danger')).toBe(true);
    expect(banner.textContent).toContain(`${t('scheduled.late.on', { name: t('scheduled.noName') })} ${t('scheduled.action.error.unasked')}`);
    expect([...banner.querySelectorAll('button')].map(named)).toEqual([t('scheduled.checkOnClaude')]);
  });
});

describe('"Schedule again"', () => {
  const ended: ScheduledOwnTask = { id: 'e', name: 'Send the agenda', owner: dep.id, readAt: at(10, 11), once: at(8, 9, 15), enabled: false, endedReason: 'run_once_fired' };
  const paused: ScheduledOwnTask = { ...ended, id: 'f', endedReason: undefined };
  const detail = (task: ScheduledOwnTask): ScheduledTaskViewResult => ({ ok: true, detail: { task, runs: [], approvedAccount: 'same', stated: {}, matches: true, canChange: true, what: 'Send it.' } });

  it.each([['an ended one', ended], ['a paused one past its time', paused]])('opens the form from %s, for tomorrow at the same time', async (_what, task) => {
    await mount({ list: data({ own: [task] }) });
    getTask.mockResolvedValue(detail(task));
    await openSection();
    await click(button(t('scheduled.more')));
    await click(button(t('scheduled.again')));
    expect(field(t('scheduled.form.name')).value).toBe('Send the agenda');
    expect(field(t('scheduled.form.what')).value).toBe('Send it.');
    expect(field<HTMLSelectElement>(t('scheduled.form.often')).value).toBe('once');
    expect(field<HTMLSelectElement>(t('scheduled.form.day')).value).toBe('2027-03-11');
    expect(field<HTMLSelectElement>(t('scheduled.form.at')).value).toBe('09:15');
    expect(field<HTMLSelectElement>(t('scheduled.plan.owner')).value).toBe(dep.id);
    await esc();
    // The old task stays.
    expect(view()!.textContent).toContain('Send the agenda');
  });

  it('is in the opened task, and opens with what is known when the read fails', async () => {
    await mount({ list: data({ own: [ended] }) });
    await openSection();
    await click(q('.ds-scheduled-row__main')!);
    await click(button(t('scheduled.again'), q('.ds-scheduled-detail')!));
    expect(field(t('scheduled.form.name')).value).toBe('Send the agenda');
    expect(field(t('scheduled.form.what')).value).toBe('');
    planTask.mockResolvedValue({ ok: true, card: card() });
    await set(field(t('scheduled.form.what')), 'Send it.');
    await submit();
    expect(planCard()).toBeTruthy();
    expect(q('.ds-scheduled-detail')).toBeNull();
  });

  it('is not offered where nothing can be added', async () => {
    await mount({ list: data({ own: [ended], canAdd: false }) });
    await openSection();
    await click(button(t('scheduled.more')));
    expect(button(t('scheduled.again'))).toBeUndefined();
  });
});

const DRIVE = { id: '11111111-2222-3333-4444-555555555555', name: 'Drive', state: 'unknown' as const };
const scope = (patch: Partial<ScheduledPlanCard['scope']> = {}): ScheduledPlanCard['scope'] => ({ knows: 'instructions', shared: false, readsOthers: false, trial: 'notNeeded', connectors: [], ...patch });
const SHARED = scope({ shared: true, readsOthers: true, trial: 'missing', connectors: [DRIVE] });
const sharedCard = (planId = 'p1') => card({ planId, scope: SHARED }, { connectors: [DRIVE.id] });
const ORG_SCOPE = (chosen: boolean) => scope({ knows: 'org', repository: 'https://github.com/example/notes', org: { repository: 'example/notes', visibility: 'private', chosen, unsynced: false } });
const READY: ScheduledOrgAccess = { state: 'ready', repository: 'example/notes', visibility: 'private', account: 'sam@example.com' };
const trialState = (status: TrialState['status'], patch: Partial<TrialState> = {}): TrialState => ({ fingerprint: 'f', needed: true, status, canCreate: status === 'passed', ...patch });
const PASSED = trialState('passed', { report: { read: ['<b>a page</b>'], would: ['one line'], unsure: [], refused: [] } });
const reasons = () => planCard()!.textContent!;
const create_ = () => button(t('scheduled.create.confirm'), planCard()!);
const tryButton = () => button(t('scheduled.try'), planCard()!);
const knowsLink = () => button(t('scheduled.plan.knowsChangeName'), planCard()!);
const connectDialog = () => all('.ds-scrim:not(.is-leaving) [role="dialog"]')[0];

describe('what the card says of what it touches', () => {
  it('says what it reads and updates, what it can use and what it means, and no more', async () => {
    await mount();
    await summary(card({ scope: SHARED }, { connectors: [DRIVE.id] }));
    const text = planCard()!.textContent!;
    for (const word of ['Drive', t('scheduled.connector.unknown'), t('scheduled.connector.unknownWarn'), t('scheduled.plan.knowsInstructions'), t('scheduled.plan.knowsShared'), t('scheduled.plan.actsAsYou'), t('scheduled.plan.othersData'), t('scheduled.plan.askedNoteAlt'), t('scheduled.plan.onlyThese')]) expect(text).toContain(word);
    expect(text).not.toContain(t('scheduled.plan.askedNote'));
    expect(text).not.toContain(t('scheduled.plan.usesNone'));
    // Neither stated, with a connector: not known.
    for (const label of [t('scheduled.plan.reads'), t('scheduled.plan.updates')]) expect(all('.ds-schedule-plan dt').map((d) => d.textContent)).toContain(label);
  });

  it('says that it updates nothing, and warns of the org where others look', async () => {
    await mount();
    await summary(card({ scope: scope({ ...ORG_SCOPE(true), shared: true, readsOthers: true }) }, { reads: 'a channel', updates: '', knows: 'org' }));
    const text = planCard()!.textContent!;
    for (const word of ['a channel', t('scheduled.plan.noUpdate'), t('scheduled.plan.knowsOrg'), t('scheduled.plan.knowsAsOf'), t('scheduled.plan.knowsSharedWarn'), t('scheduled.plan.actsAsYou'), t('scheduled.plan.askedNoteOrg'), t('scheduled.plan.orgRules')]) expect(text).toContain(word);
    expect(text).not.toContain(t('scheduled.plan.othersData'));
  });

  it('"Change" makes a new summary with the other value, keeping everything else', async () => {
    await mount();
    const input = { reads: 'a channel', updates: 'the board', onlyMe: true, connectors: [DRIVE.id], knows: 'org' as const };
    await summary(card({ scope: ORG_SCOPE(true) }, input));
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2' }, { ...input, knows: 'instructions' }) });
    await click(knowsLink());
    expect(planTask.mock.calls.at(-1)![1]).toEqual({ ...card({}, input).input, knows: 'instructions' });
    expect(discard.mock.calls).toEqual([['o1', 'p1']]);
    // Back to the org, chosen already: no dialog.
    wait();
    orgAccess.mockResolvedValue({ ...READY, chosenOn: '2027-03-01' });
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p3', scope: ORG_SCOPE(true) }, input) });
    await click(knowsLink());
    expect(connectDialog()).toBeUndefined();
    expect(planTask.mock.calls.at(-1)![1]).toMatchObject({ knows: 'org', reads: 'a channel', connectors: [DRIVE.id] });
  });

  it('"Change" to the org with no choice recorded asks first', async () => {
    await mount();
    orgAccess.mockResolvedValue(READY);
    await summary();
    planTask.mockClear();
    await click(knowsLink());
    expect(connectDialog()!.textContent).toContain('example/notes');
    expect(planTask).not.toHaveBeenCalled();
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2', scope: ORG_SCOPE(true) }, { knows: 'org' }) });
    await click(button(t('scheduled.connect.useOrg'), connectDialog()!));
    expect(planTask.mock.calls.at(-1)![1]).toMatchObject({ knows: 'org' });
    expect(chooseOrg).toHaveBeenCalledTimes(1);
  });

  it('blocks creating until the org is chosen, and offers the choice; it can still be tried', async () => {
    await mount();
    orgAccess.mockResolvedValue(READY);
    await summary(card({ scope: ORG_SCOPE(false) }, { knows: 'org' }));
    expect(create_().getAttribute('aria-disabled')).toBe('true');
    expect(reasons()).toContain(t('scheduled.org.notChosen'));
    expect(tryButton().getAttribute('aria-disabled')).toBeNull();
    await click(create_());
    expect(create).not.toHaveBeenCalled();
    await click(button(t('scheduled.org.choose'), planCard()!));
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2', scope: ORG_SCOPE(true) }, { knows: 'org' }) });
    await click(button(t('scheduled.connect.useOrg'), connectDialog()!));
    expect(create_().getAttribute('aria-disabled')).toBeNull();
    expect(plans()).toHaveLength(1);
  });

  it('offers the choice after an answer that asks for it, and says when the org cannot be read', async () => {
    await mount();
    await summary(card({ scope: ORG_SCOPE(true) }, { knows: 'org' }));
    create.mockResolvedValue({ ok: false, reason: 'orgNotChosen' });
    await press();
    expect(banners()[0].textContent).toContain(t('scheduled.org.notChosen'));
    orgAccess.mockResolvedValue(READY);
    await click(button(t('scheduled.org.choose'), banners()[0]));
    expect(connectDialog()!.textContent).toContain('example/notes');
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2', scope: ORG_SCOPE(true) }, { knows: 'org' }) });
    await click(button(t('scheduled.connect.useOrg'), connectDialog()!));
    wait();
    create.mockResolvedValue({ ok: false, reason: 'refused', noAccess: true });
    await press();
    expect(banners()[0].textContent).toContain(`${t('scheduled.create.refused')} ${t('scheduled.org.noAccess')}`);
  });

  it('says when changes are not synced, and "Sync now" makes the summary again', async () => {
    await mount();
    const org = ORG_SCOPE(true);
    await summary(card({ scope: { ...org, org: { ...org.org!, unsynced: true } } }, { knows: 'org' }));
    expect(planCard()!.textContent).toContain(t('scheduled.org.notSynced'));
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2', scope: org }, { knows: 'org' }) });
    wait();
    await click(button(t('scheduled.org.syncNow'), planCard()!));
    expect(sync).toHaveBeenCalledWith('o1');
    expect(planCard()!.textContent).not.toContain(t('scheduled.org.notSynced'));
  });
});

describe('the trial on the card', () => {
  it('asks for a trial of a shared task before "Create task", and draws what it gave above the card, as plain text', async () => {
    await mount();
    getTrial.mockResolvedValue(trialState('none'));
    await summary(sharedCard());
    expect(getTrial).toHaveBeenLastCalledWith('o1', { planId: 'p1' });
    expect(buttons()).toEqual([t('scheduled.try'), t('scheduled.create.change'), t('scheduled.notNow'), t('scheduled.create.confirm')]);
    expect(primary()!.textContent).toBe(t('scheduled.try'));
    expect(reasons()).toContain(t('scheduled.trial.required', { button: t('scheduled.try') }));
    await click(create_());
    expect(create).not.toHaveBeenCalled();

    const answer = later<TrialState>();
    tryPlan.mockReturnValue(answer.promise);
    await click(tryButton());
    expect(tryPlan.mock.calls).toEqual([['o1', { planId: 'p1' }]]);
    expect(plans()[0].textContent).toContain(t('scheduled.trial.running'));
    expect(reasons()).toContain(t('scheduled.trial.wait'));
    await act(async () => answer.resolve(PASSED));
    await settle();
    const result = plans()[0].querySelector('.scheduled-trial')!;
    expect(result.textContent).toContain('<b>a page</b>');
    expect(result.querySelector('b, a')).toBeNull();
    expect(result.compareDocumentPosition(planCard()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The button under the focus changed: the focus is on the card, and a press at once does nothing.
    expect(document.activeElement).toBe(planCard());
    expect(primary()!.textContent).toBe(t('scheduled.create.confirm'));
    await press();
    expect(create).not.toHaveBeenCalled();
    wait();
    await press();
    expect(create.mock.calls).toEqual([['o1', { planId: 'p1' }]]);
  });

  it('keeps a pass for a new summary that main says has passed, and stops a running one by its button', async () => {
    await mount();
    getTrial.mockResolvedValue(PASSED);
    await summary(sharedCard());
    expect(primary()!.textContent).toBe(t('scheduled.create.confirm'));
    getTrial.mockResolvedValue(trialState('none'));
    tryPlan.mockReturnValue(later<TrialState>().promise);
    wait();
    await click(tryButton());
    stopTrial.mockResolvedValue(trialState('failed', { failure: 'stopped' }));
    await click(button(t('scheduled.trial.stop'), plans()[0]));
    expect(stopTrial).toHaveBeenCalledWith('o1', { planId: 'p1' });
    expect(plans()[0].textContent).toContain(t('scheduled.trial.failed.stopped'));
    expect(create_().getAttribute('aria-disabled')).toBe('true');
  });

  it('offers it as the second button of a task that is not shared, and a failed one holds nothing back', async () => {
    await mount();
    await summary();
    expect(buttons().slice(0, 2)).toEqual([t('scheduled.create.confirm'), t('scheduled.try')]);
    tryPlan.mockResolvedValue(trialState('failed', { failure: 'account', needed: false }));
    await click(tryButton());
    wait();
    await press();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('leaves a shared task that cannot be tried not creatable, with why and the way to change it', async () => {
    await mount();
    getTrial.mockResolvedValue(trialState('impossible', { silent: ['Drive'] }));
    await summary(sharedCard());
    expect(plans()[0].querySelector('.scheduled-trial')!.textContent).toContain(t('scheduled.trial.silent', { names: 'Drive' }));
    expect(plans()[0].textContent).toContain(t('scheduled.trial.cannotCreate', { button: t('scheduled.create.change') }));
    expect(buttons()).toEqual([t('scheduled.create.change'), t('scheduled.notNow'), t('scheduled.create.confirm')]);
    await click(create_());
    expect(create).not.toHaveBeenCalled();
    expect(all('[role="alertdialog"]')).toHaveLength(0);
  });

  it('reads the state again when the press is answered "trial", so that the button is there', async () => {
    await mount();
    getTrial.mockResolvedValue(PASSED);
    await summary(sharedCard());
    create.mockResolvedValue({ ok: false, reason: 'trial' });
    getTrial.mockResolvedValue(trialState('none'));
    await press();
    expect(getTrial).toHaveBeenCalledTimes(2);
    expect(banners()[0].textContent).toContain(t('scheduled.create.trial', { button: t('scheduled.try') }));
    expect(primary()!.textContent).toBe(t('scheduled.try'));
    tryPlan.mockResolvedValue(PASSED);
    wait();
    await press();
    expect(banners()).toHaveLength(0);
    create.mockResolvedValue(done());
    wait();
    wait();
    await press();
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('what a new summary keeps', () => {
  const input = { reads: 'a channel', updates: 'the board', onlyMe: true, connectors: [DRIVE.id], knows: 'instructions' as const };

  it('"Change something" keeps what it reads, updates, knows and can use', async () => {
    await mount();
    orgAccess.mockResolvedValue(READY);
    await summary(card({}, input));
    planTask.mockClear();
    await click(button(t('scheduled.create.change')));
    expect(field(t('scheduled.plan.reads')).value).toBe('a channel');
    expect(field(t('scheduled.form.updates')).value).toBe('the board');
    planTask.mockResolvedValue({ ok: true, card: card({ planId: 'p2' }, input) });
    await submit();
    expect(planTask.mock.calls.at(-1)![1]).toEqual(card({}, input).input);
  });

  describe('what a chat proposal did not state', () => {
    const proposed = { connectors: [DRIVE.id], knows: 'instructions' as const };
    /** Plans as main does: the input cleaned, and whether it writes where others look read from what was sent. */
    const asMain = () =>
      planTask.mockImplementation(async (_orgId: string, raw: unknown) => {
        const parsed = planInputOf(raw);
        if (!parsed.ok) return { ok: false, error: parsed.error, field: parsed.field };
        const shared = writesShared(parsed.input);
        return { ok: true, card: card({ planId: 'p2', scope: scope({ shared, readsOthers: readsOthers(parsed.input), trial: shared ? 'missing' : 'notNeeded' }) }, parsed.input) };
      });
    const open = async () => {
      await mount();
      await propose(card({ scope: scope({ shared: true, readsOthers: true, trial: 'missing' }) }, proposed));
      await settle();
      asMain();
      wait();
      await click(button(t('scheduled.create.change')));
    };
    const sent = () => planTask.mock.calls.at(-1)![1] as ScheduledPlanInput;

    it('stays not stated through "Change something", so the trial is still asked for', async () => {
      await open();
      await submit();
      // The new summary is the one on screen.
      expect(discard.mock.calls).toEqual([['o1', 'p1']]);
      expect(sent()).not.toHaveProperty('updates');
      expect(sent()).not.toHaveProperty('reads');
      expect(primary()!.textContent).toBe(t('scheduled.try'));
      expect(planCard()!.textContent).toContain(t('scheduled.trial.required', { button: t('scheduled.try') }));
    });

    it('is stated as nothing only by the person’s own edit that leaves the field empty', async () => {
      await open();
      for (const label of [t('scheduled.form.updates'), t('scheduled.plan.reads')]) {
        await set(field(label), 'x');
        await set(field(label), '');
      }
      await submit();
      expect(sent()).toMatchObject({ updates: '', reads: '' });
      expect(primary()!.textContent).toBe(t('scheduled.create.confirm'));
    });
  });

  it('"Schedule again" fills what the record states, with no connector and nothing chosen of what it knows', async () => {
    const task: ScheduledOwnTask = { id: 'e', name: 'Send the agenda', owner: dep.id, readAt: at(10, 11), once: at(8, 9, 15), enabled: false, endedReason: 'run_once_fired' };
    await mount({ list: data({ own: [task] }) });
    orgAccess.mockResolvedValue(READY);
    getTask.mockResolvedValue({ ok: true, detail: { task, runs: [], approvedAccount: 'same', stated: { reads: 'none', updates: 'the board' }, matches: true, canChange: true, what: 'Send it.' } });
    await openSection();
    await click(button(t('scheduled.more')));
    await click(button(t('scheduled.again')));
    expect(field(t('scheduled.plan.reads')).value).toBe('');
    planTask.mockResolvedValue({ ok: true, card: card() });
    await submit();
    expect(planTask.mock.calls.at(-1)![1]).toMatchObject({ reads: '', updates: 'the board', knows: 'org' });
    expect(planTask.mock.calls.at(-1)![1]).not.toHaveProperty('connectors');
  });

  it('"Schedule again" does not turn what the record does not state into nothing for a task given a connector', async () => {
    const task: ScheduledOwnTask = { id: 'e', name: 'Send the agenda', owner: dep.id, readAt: at(10, 11), once: at(8, 9, 15), enabled: false, endedReason: 'run_once_fired' };
    await mount({ list: data({ own: [task] }) });
    getTask.mockResolvedValue({ ok: true, detail: { task, runs: [], approvedAccount: 'same', stated: {}, matches: true, canChange: true, what: 'Send it.' } });
    (window as unknown as { coa: unknown }).coa = new Proxy((window as unknown as { coa: object }).coa, { get: (o, k: string) => (k === 'getScheduledConnectors' ? async () => ({ choices: [DRIVE], complete: true }) : (o as Record<string, unknown>)[k]) });
    await openSection();
    await click(button(t('scheduled.more')));
    await click(button(t('scheduled.again')));
    await click([...dialog()!.querySelectorAll('input[type="checkbox"]')].at(-1)!);
    planTask.mockResolvedValue({ ok: true, card: card() });
    await submit();
    expect(planTask.mock.calls.at(-1)![1]).toMatchObject({ connectors: [DRIVE.id] });
    expect(planTask.mock.calls.at(-1)![1]).not.toHaveProperty('updates');
    expect(planTask.mock.calls.at(-1)![1]).not.toHaveProperty('reads');
  });

  describe('"Schedule again" on a task recorded as updating nothing', () => {
    const MAIL = { id: '99999999-2222-3333-4444-555555555555', name: 'Mail', state: 'unknown' as const };
    const open = async () => {
      const task: ScheduledOwnTask = { id: 'e', name: 'Send the agenda', owner: dep.id, readAt: at(10, 11), once: at(8, 9, 15), enabled: false, endedReason: 'run_once_fired' };
      await mount({ list: data({ own: [task] }) });
      getTask.mockResolvedValue({ ok: true, detail: { task, runs: [], approvedAccount: 'same', stated: { updates: 'none', connectors: ['Drive'] }, matches: true, canChange: true, what: 'Send it.' } });
      (window as unknown as { coa: unknown }).coa = new Proxy((window as unknown as { coa: object }).coa, { get: (o, k: string) => (k === 'getScheduledConnectors' ? async () => ({ choices: [DRIVE, MAIL], complete: true }) : (o as Record<string, unknown>)[k]) });
      await openSection();
      await click(button(t('scheduled.more')));
      await click(button(t('scheduled.again')));
      planTask.mockResolvedValue({ ok: true, card: card() });
    };
    const tick = (name: string) => click([...dialog()!.querySelectorAll('label')].find((l) => l.textContent!.startsWith(name))!.control!);
    const sent = () => planTask.mock.calls.at(-1)![1] as ScheduledPlanInput;

    it('says it for the same connector', async () => {
      await open();
      await tick('Drive');
      await submit();
      expect(sent()).toMatchObject({ updates: '', connectors: [DRIVE.id] });
    });

    it('does not say it for another connector, so it counts as writing where others look', async () => {
      await open();
      await tick('Mail');
      await submit();
      expect(sent()).toMatchObject({ connectors: [MAIL.id] });
      expect(sent()).not.toHaveProperty('updates');
      expect(writesShared(sent())).toBe(true);
    });

    it('does not say it for another one picked after "Change something"', async () => {
      await open();
      await tick('Drive');
      planTask.mockImplementation(async (_orgId, input) => ({ ok: true, card: card({ planId: 'p2' }, input) }));
      await submit();
      expect(sent()).toMatchObject({ updates: '' });
      await click(button(t('scheduled.create.change')));
      await tick('Drive');
      await tick('Mail');
      await submit();
      expect(planTask).toHaveBeenCalledTimes(2);
      expect(sent()).toMatchObject({ connectors: [MAIL.id] });
      expect(sent()).not.toHaveProperty('updates');
      expect(writesShared(sent())).toBe(true);
    });
  });
});

describe('a task on trial among the work in progress', () => {
  let n = 0;
  const run = (patch: Partial<ScheduledTrialRun> = {}): ScheduledTrialRun => ({ id: `trial:p1:${++n}`, planId: 'p1', name: NAME, owner: 'cos', state: 'running', startedAt: new Date(NOW.getTime() - 40_000).toISOString(), ...patch });
  const trialEvent = (x: ScheduledTrialRun, orgId = 'o1') => emit({ type: 'scheduled-trial', orgId, trial: x });
  const end = (x: ScheduledTrialRun, state: ScheduledTrialRun['state']) => trialEvent({ ...x, state, endedAt: new Date(NOW.getTime() + 40_000).toISOString() });
  const panel = () => q('.side-panel')!;
  const rows = () => [...panel().querySelectorAll<HTMLElement>('.ds-dispatch-row')];
  const block = () => panel().querySelector<HTMLElement>('.ds-helpers');
  const head = () => block()?.querySelector('.ds-helpers__head')?.textContent;
  /** The block and the lines close their space before they leave the page. */
  const closed = () => act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  const line = () => rows()[0].querySelector<HTMLButtonElement>('button')!;
  const meta = (i = 0) => rows()[i].querySelector('.ds-process__meta')?.textContent;
  /** The summary at the end of the chief of staff's chat, and its trial running. */
  async function inChat(patch: Partial<ScheduledTrialRun> = {}) {
    await mount();
    await propose(card());
    const x = run(patch);
    await trialEvent(x);
    return x;
  }

  it('shows under the chief of staff with the clock, its name, "On trial" and the time, and is counted', async () => {
    await inChat();
    expect(head()).toBe('Ada: 1 at work');
    expect(rows()).toHaveLength(1);
    expect(rows()[0].querySelector('[data-kind="scheduled"] .ds-process__icon')).not.toBeNull();
    expect(rows()[0].textContent).toContain(NAME);
    expect(meta()).toBe('On trial, 40 s');
    expect(line().getAttribute('aria-label')).toBe(`${NAME}. Scheduled task on trial`);
    // It lights nothing else: no working dot on a department, no running count on the rail.
    expect(q('.ds-org-rail')?.textContent ?? '').not.toContain('working');
  });

  it('shows under the row of the department in charge, and not in the block', async () => {
    await inChat({ owner: dep.id });
    expect(block()).toBeNull();
    expect(panel().querySelector('.dept-dispatches')!.textContent).toContain(NAME);
    expect(rows()).toHaveLength(1);
  });

  it('of someone the org does not have is in the top block and names nobody else', async () => {
    await inChat({ owner: 'ghost' });
    expect(head()).toBe('1 at work');
    expect(block()!.getAttribute('aria-label')).toBe('1 at work');
    expect(panel().querySelector('.dept-dispatches')).toBeNull();
    await act(async () => void line().focus());
    await settle();
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    const tips = all('[role="tooltip"]').map((x) => x.textContent).join(' ');
    expect(tips).toContain('In charge: ghost');
    expect(tips).toContain(t('trial.line.tip'));
  });

  it('is not made by a reading that says a task is running', async () => {
    await mount({ list: data({ own: [{ id: 'a', name: 'Morning numbers', owner: 'cos', readAt: at(10, 11), cron: '0 9 * * *', enabled: true, lastRun: { status: 'running', startedAt: at(10, 9) } as never }] }) });
    await openSection();
    await emit({ type: 'scheduled', orgId: 'o1' });
    expect(rows()).toHaveLength(0);
    expect(block()).toBeNull();
  });

  it('follows main only: a press on "Try it" alone draws no line', async () => {
    tryPlan.mockReturnValue(later<TrialState>().promise);
    await mount();
    await propose(card());
    await click(button(t('scheduled.try'), plans()[0]));
    expect(rows()).toHaveLength(0);
  });

  it('is there when the org is opened again with a trial running, once', async () => {
    const x = run();
    await mount();
    await emit({ type: 'org-view', orgId: 'o1', view: { ...viewOf(org), scheduledTrial: x } });
    await trialEvent(x);
    expect(rows()).toHaveLength(1);
    await end(x, 'passed');
    await emit({ type: 'org-view', orgId: 'o1', view: { ...viewOf(org), scheduledTrial: x } });
    // No summary of it in this window: the ended line has nothing to wait for.
    await closed();
    expect(rows()).toHaveLength(0);
  });

  it('shows only in the panel of its own org', async () => {
    await mount();
    await trialEvent(run(), 'o2');
    expect(rows()).toHaveLength(0);
  });

  it.each([
    ['passed', 'Trial done, 1 min 20 s'],
    ['failed', 'Trial failed'],
    ['stopped', 'Trial stopped'],
    ['impossible', 'Could not be tried'],
  ] as const)('says %s in words, and stays while its summary was not seen', async (state, words) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const x = await inChat();
    await end(x, state);
    expect(meta()).toContain(words);
    expect(head()).toBe('Ada: finished');
  });

  it('goes five seconds after its summary was on screen, and no sooner', { timeout: 20_000 }, async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const x = await inChat();
    await end(x, 'passed');
    await act(async () => { await new Promise((r) => setTimeout(r, 4000)); });
    expect(rows()).toHaveLength(1);
    await act(async () => { await new Promise((r) => setTimeout(r, 1400)); });
    await closed();
    expect(panel().textContent).not.toContain('Trial done');
  });

  it('goes at once on "Not now"', async () => {
    const x = await inChat();
    await end(x, 'stopped');
    await click(button(t('scheduled.notNow'), plans()[0]));
    await closed();
    expect(panel().textContent).not.toContain('Trial stopped');
  });

  it('goes at once when another summary takes its place', async () => {
    const x = await inChat();
    await end(x, 'failed');
    await propose(card({ planId: 'p2' }));
    await closed();
    expect(panel().textContent).not.toContain('Trial failed');
  });

  it('goes at once when the task is created', async () => {
    const x = await inChat();
    await end(x, 'passed');
    wait();
    await press();
    expect(create).toHaveBeenCalled();
    await closed();
    expect(panel().textContent).not.toContain('Trial done');
  });

  it.each([
    ['the chart', () => click(button(t('orgchart.open'), panel()))],
    ['Scheduled', () => openSection()],
    ['the chat itself', async () => undefined],
  ])('a press from %s brings the summary of the chat into view with the focus on it', async (_name, go) => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    await inChat();
    await go();
    scroll.mockClear();
    await click(line());
    expect(document.activeElement).toBe(planCard());
    expect(scroll).toHaveBeenCalled();
    // And again, the card already on screen.
    await act(async () => void (document.activeElement as HTMLElement).blur());
    await click(line());
    expect(document.activeElement).toBe(planCard());
  });

  it.each([
    ['the chat', async () => click(button(t('scheduled.close'), view()!) ?? document.body)],
    ['the chart', () => click(button(t('orgchart.open'), panel()))],
    ['Scheduled itself', async () => undefined],
  ])('a press from %s brings the summary of the Scheduled section into view with the focus on it', async (_name, go) => {
    await mount();
    await summary();
    await trialEvent(run());
    await go();
    await esc();
    await go();
    await click(line());
    expect(view()).not.toBeNull();
    expect(document.activeElement).toBe(planCard());
  });

  it('gives the focus to the head of the section when the line that had it goes', async () => {
    const x = await inChat({ owner: dep.id });
    await end(x, 'stopped');
    await act(async () => void line().focus());
    await trialEvent(run({ id: 'other', planId: 'none', name: 'Other', owner: dep.id }));
    await emit({ type: 'scheduled-plan', orgId: 'o1', card: card({ planId: 'p2' }) });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain('Other');
  });

  it('leaves the chart as it was: no trial and no mark under a node', async () => {
    await inChat({ owner: dep.id });
    await click(button(t('orgchart.open'), panel()));
    expect(q('.ds-org-chart, .org-chart')!.textContent).not.toContain('On trial');
  });
});

describe('the lines of the cards of a chat', () => {
  const lines = () => all('[data-kind="line"]').map((x) => x.textContent);
  const said = (id: string, text: string, kind: 'user' | 'assistant' = 'user') =>
    emit({ type: 'thread-entry', orgId: 'o1', threadId: 'cos', entry: { id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time: new Date().toISOString() } });
  const rows = () => all('.thread-content [data-kind]').map((x) => x.textContent ?? '');
  const at = (part: string) => rows().findIndex((r) => r.includes(part));
  const heard = (part: string) => all('[role="status"]').filter((x) => x.textContent?.includes(part)).length;
  const box = () => q<HTMLTextAreaElement>('textarea');
  const dropped = t('scheduled.create.dropped', { name: NAME });
  const link = () => button(t('scheduled.openInSection', { section: t('scheduled.title') }));
  const notNow = () => click(button(t('scheduled.notNow')));

  it('"Not now" leaves a line at that moment, with what comes later below it, until the app starts again', async () => {
    await mount();
    await said('e1', 'before');
    await propose(card());
    await notNow();
    expect(plans()).toHaveLength(0);
    expect(lines()).toEqual([dropped]);
    expect(heard(dropped)).toBe(1);
    expect(document.activeElement).toBe(box());
    await said('e2', 'after', 'assistant');
    expect(at('before')).toBeLessThan(at(dropped));
    expect(at(dropped)).toBeLessThan(at('after'));
    // Another org has none of it; back, it is there and is not read again.
    await click(button('Bolt'));
    expect(lines()).toEqual([]);
    await click(button('Acme'));
    expect(lines()).toEqual([dropped]);
    expect(heard(dropped)).toBe(0);
    await act(async () => root.unmount());
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await mount();
    expect(lines()).toEqual([]);
  });

  it.each([['another button'], ['nowhere']])('leaves the focus when it was %s', async (where) => {
    await mount();
    await propose(card());
    const other = button(t('scheduled.open'));
    if (where === 'another button') other.focus();
    else (document.activeElement as HTMLElement).blur();
    await act(async () => button(t('scheduled.notNow')).click());
    await settle();
    expect(lines()).toEqual([dropped]);
    expect(document.activeElement).toBe(where === 'another button' ? other : document.body);
  });

  it('a creation leaves its line with a link that opens the task and stays', async () => {
    await mount();
    await propose(card());
    await press();
    expect(plans()).toHaveLength(0);
    expect(lines()[0]).toContain('Created: Morning brief.');
    expect(heard('Created: Morning brief.')).toBe(1);
    expect(document.activeElement).toBe(box());
    await click(link());
    expect(q('.ds-scheduled-detail__name')!.textContent).toBe('Morning numbers');
    await openSection();
    expect(lines()).toHaveLength(1);
  });

  it('one that ends while another view is shown is placed then, and read when the chat shows', async () => {
    const answer = later<ScheduledCreateResult>();
    create.mockReturnValue(answer.promise);
    await mount();
    await said('e1', 'before');
    await propose(card());
    await press();
    await openSection();
    await act(async () => answer.resolve(done()));
    await settle();
    await said('e2', 'after');
    await openSection();
    expect(at('before')).toBeLessThan(at('Created: '));
    expect(at('Created: ')).toBeLessThan(at('after'));
    expect(heard('Created: ')).toBe(1);
  });

  it('with a call not asked for, only the warning is left beside the line, until closed', async () => {
    await mount();
    await propose(card());
    create.mockResolvedValue(done({ alarm: 'unasked' }));
    await press();
    expect(lines()).toHaveLength(1);
    expect(heard('Created: Morning brief.')).toBe(1);
    expect(plans()[0].querySelector('.ds-chat-sysline')).toBeNull();
    expect(planCard()).toBeNull();
    expect(banners()).toHaveLength(1);
    expect(banners()[0].getAttribute('role')).toBe('alert');
    expect(buttons()).toEqual([t('scheduled.checkOnClaude'), t('scheduled.delete.close')]);
    expect(document.activeElement).toBe(box());
    await click(button(t('scheduled.delete.close'), plans()[0]));
    expect(plans()).toHaveLength(0);
    expect(lines()).toHaveLength(1);
    expect(document.activeElement).toBe(box());
  });

  it.each(['refused', 'notSent', 'writeFailed'] as const)('after "%s", "Not now" leaves only the line', async (reason) => {
    await mount();
    await propose(card());
    create.mockResolvedValue({ ok: false, reason });
    await press();
    expect(lines()).toEqual([]);
    expect(buttons()).toContain(t('scheduled.tryAgain'));
    await notNow();
    expect(plans()).toHaveLength(0);
    expect(lines()).toEqual([dropped]);
  });

  it('a summary of the section leaves nothing in the chat', async () => {
    await mount();
    await summary();
    await notNow();
    expect(plans()[0].textContent).toContain(dropped);
    await openSection();
    expect(lines()).toEqual([]);
  });
});
