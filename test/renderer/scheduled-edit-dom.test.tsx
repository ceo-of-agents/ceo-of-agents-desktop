// @vitest-environment jsdom
// Changing a task in the Scheduled view: the form and its button, what is sent, the summary, the trial, what each answer
// says, the time alone when the rest cannot be changed, the draft and focus. The main process is a stub. Invented data.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { useScheduledCreate } from '../../src/renderer/scheduled-create';
import { editOutcome, editRows, type EditReason } from '../../src/renderer/scheduled-edit-logic';
import { ScheduledView } from '../../src/renderer/ScheduledView';
import type { ScheduledOwnTask, ScheduledTaskView, ScheduledTaskViewResult, ScheduledViewData } from '../../src/shared/scheduled';
import type { ScheduledEditCard, ScheduledEditInput, ScheduledEditPlanResult, ScheduledEditResult, ScheduledEditSaveResult } from '../../src/shared/scheduled-edit';
import type { TrialState } from '../../src/shared/scheduled-trial';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2027, 2, 10, 12, 0);
const at = (day: number, hour: number, minute = 0): string => new Date(2027, 2, day, hour, minute).toISOString();
const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), NOW);
const [first] = chart.departments;

const own = (facts: Partial<ScheduledOwnTask> = {}): ScheduledOwnTask => ({
  id: 'a',
  name: 'Numbers',
  owner: first.id,
  readAt: at(10, 11),
  cron: '30 8 * * 1',
  enabled: true,
  nextRun: at(15, 8, 30),
  time: { form: { kind: 'weekly', day: 1, at: '08:30' }, blocked: null },
  ...facts,
});

let list: ScheduledOwnTask[];
let edit: ScheduledTaskView['edit'];
const START = { ok: true as const, base: 'base-1', name: 'Numbers', what: 'Sum the sheet.', reads: 'the sheet', updates: 'the board', onlyMe: true };
const data = (): ScheduledViewData => ({ account: 'sam@example.com', own: list, others: [], readAt: at(10, 11), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], unrecorded: { count: 0, busy: false }, canChange: true });
const view = (): ScheduledTaskViewResult => ({ ok: true, detail: { task: { ...list[0], connectors: [], repositories: [] }, runs: [], approvedAccount: 'same', stated: {}, matches: true, canChange: true, ...(edit ? { edit } : {}) } });

const card = (more: Partial<ScheduledEditCard> = {}): ScheduledEditCard => ({
  planId: 'p1',
  id: 'a',
  input: { name: 'Numbers', what: 'Sum the other sheet.', owner: first.id, reads: 'the sheet', updates: 'the board', knows: 'instructions', schedule: { kind: 'weekly', day: 1, at: '08:30' } },
  task: { id: 'a', name: 'Numbers', cron: '30 8 * * 1', enabled: true, time: { form: { kind: 'weekly', day: 1, at: '08:30' }, blocked: null } },
  stated: { never: 'Write to people', ifUnsure: 'Leaves it out' },
  scope: { knows: 'instructions', shared: false, readsOthers: true, trial: 'notNeeded', connectors: [] },
  instructions: 'Sum the other sheet.\nRules of the app.',
  account: 'sam@example.com',
  changes: { what: { now: 'Sum the sheet.', new: 'Sum the other sheet.' } },
  blocked: [],
  approvedOn: '2027-03-01',
  on: true,
  ...more,
});

const plan = vi.fn<(orgId: string, input: ScheduledEditInput) => Promise<ScheduledEditPlanResult>>();
const save = vi.fn<(orgId: string, input: ScheduledEditInput) => Promise<ScheduledEditSaveResult>>();
const approve = vi.fn<(orgId: string, input: { planId: string }) => Promise<ScheduledEditResult>>();
const discard = vi.fn(async (_o: string, _id: string) => undefined);
const tryPlan = vi.fn<() => Promise<TrialState>>();
const setTime = vi.fn(async () => ({ ok: true as const, running: false, recordSaved: true }));
const openExternal = vi.fn(async (_url: string) => undefined);

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).focus();
    (el as HTMLElement).click();
  });
  await settle();
};
const dialog = () => all('.ds-scrim:not(.is-leaving) [role="dialog"]')[0] ?? null;
const inDialog = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!;
const primary = () => dialog()!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const field = <T extends Element = HTMLInputElement>(label: string): T | null => {
  const found = [...dialog()!.querySelectorAll('label')].find((l) => l.textContent === label);
  return found ? ((found.querySelector('input') ?? document.getElementById(found.getAttribute('for')!)) as unknown as T) : null;
};
const set = async (label: string, value: string) => {
  const el = field<HTMLElement>(label)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const theCard = () => document.querySelector<HTMLElement>('.ds-schedule-plan')!;
const inCard = (label: string) => [...theCard().querySelectorAll('button')].find((b) => b.textContent === label)!;
const banners = () => all('.ds-banner').map((b) => b.textContent);
const rowButton = () => document.querySelector<HTMLElement>('.ds-scheduled-row__main')!;
const more = () => document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
const detailButton = (label: string) => all<HTMLButtonElement>('.ds-scheduled-detail button').find((b) => b.textContent === label);
const facts = () => all('.ds-schedule-plan .ds-fact-list__row').map((r) => r.querySelector('dt')!.textContent);
/** Past the time a summary just shown ignores presses. */
const later = () => vi.setSystemTime(new Date(Date.now() + 1000));

function Host() {
  const plans = useScheduledCreate();
  return <ScheduledView orgId="o1" cosName="Ada" chart={chart} onBack={() => undefined} onAddCard={() => undefined} create={{ plans, onAsk: () => undefined, onOpenTask: () => undefined }} />;
}
async function open() {
  await act(async () => root.render(<Host />));
  await settle();
}
/** From the row's menu. */
async function fromRow() {
  await open();
  await click(more());
  await click(all('[role="menuitem"]').find((i) => i.textContent === 'Edit')!);
}
async function fromDetail() {
  await open();
  await click(rowButton());
  await click(detailButton('Edit')!);
}
/** The summary of a change of the text is on screen and can be pressed. */
async function summary(shown: ScheduledEditCard = card()) {
  plan.mockResolvedValue({ ok: true, card: shown });
  await fromRow();
  await set(t('scheduled.form.what'), 'Sum the other sheet.');
  await click(primary());
  later();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  list = [own()];
  edit = START;
  vi.clearAllMocks();
  plan.mockResolvedValue({ ok: true, card: card() });
  save.mockResolvedValue({ ok: true, recordSaved: true });
  approve.mockResolvedValue({ ok: true, recordSaved: true });
  (window as unknown as { coa: unknown }).coa = {
    getScheduled: async () => data(),
    getScheduledStored: async () => data(),
    getScheduledTask: async () => view(),
    getScheduledReports: async () => undefined,
    planScheduledEdit: plan,
    saveScheduledEdit: save,
    approveScheduledEdit: approve,
    discardScheduledPlan: discard,
    getScheduledTrial: async () => ({ fingerprint: 'f', needed: true, canCreate: false, status: 'none' }),
    tryScheduledPlan: tryPlan,
    stopScheduledTrial: async () => ({ fingerprint: 'f', needed: true, canCreate: false, status: 'none' }),
    setScheduledTime: setTime,
    openExternal,
    onEvent: () => () => undefined,
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the form', () => {
  it('opens filled, with focus on Name, only repeating times and the line for what is not here', async () => {
    await fromDetail();
    expect(dialog()!.textContent).toContain('Edit Numbers');
    expect(document.activeElement).toBe(field(t('scheduled.form.name')));
    expect([field(t('scheduled.form.name'))!.value, field(t('scheduled.form.what'))!.value, field(t('scheduled.plan.reads'))!.value, field(t('scheduled.form.updates'))!.value]).toEqual(['Numbers', 'Sum the sheet.', 'the sheet', 'the board']);
    expect([...field<HTMLSelectElement>(t('scheduled.form.often'))!.options].map((o) => o.value)).toEqual(['weekdays', 'daily', 'weekly', 'monthly', 'hours']);
    expect(dialog()!.textContent).toContain(t('scheduled.edit.notHere'));
    for (const gone of [t('scheduled.plan.owner'), t('scheduled.plan.knows'), t('scheduled.form.onlyMe')]) expect([...dialog()!.querySelectorAll('label')].map((l) => l.textContent)).not.toContain(gone);
  });

  it('with nothing changed, Save does nothing and says why', async () => {
    await fromRow();
    expect([primary().textContent, primary().getAttribute('aria-disabled')]).toEqual(['Save', 'true']);
    expect(dialog()!.textContent).toContain(t('scheduled.edit.nothing'));
    await click(primary());
    expect([save.mock.calls, plan.mock.calls]).toEqual([[], []]);
  });

  it.each<[string, () => Promise<void>, string]>([
    ['another name', () => set(t('scheduled.form.name'), 'Totals'), 'Save'],
    ['fewer or as many runs', () => set(t('scheduled.form.at'), '10:00'), 'Save'],
    ['updates emptied', () => set(t('scheduled.form.updates'), ''), 'Save'],
    ['more runs', () => set(t('scheduled.form.often'), 'daily'), 'See the summary'],
    ['another text', () => set(t('scheduled.form.what'), 'Other.'), 'See the summary'],
    ['another thing read', () => set(t('scheduled.plan.reads'), 'the inbox'), 'See the summary'],
    ['another place updated', () => set(t('scheduled.form.updates'), 'the wiki'), 'See the summary'],
    ['a narrower and a wider part', async () => (await set(t('scheduled.form.updates'), ''), await set(t('scheduled.form.what'), 'Other.')), 'See the summary'],
  ])('%s: the button, kept as one and the same', async (_name, change, label) => {
    await fromRow();
    const button = primary();
    await change();
    expect(primary()).toBe(button);
    expect(button.textContent).toBe(label);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    const needs = label === 'See the summary';
    const said = [...dialog()!.querySelectorAll('[role="status"]')].find((s) => s.textContent === t('scheduled.edit.needsOk'));
    expect(!!said).toBe(needs);
    if (needs) expect(button.getAttribute('aria-describedby')).toBe(said!.id);
    await click(button);
    expect([save.mock.calls.length, plan.mock.calls.length]).toEqual(needs ? [0, 1] : [1, 0]);
  });

  it('sends what was typed, with no time when it was not touched, and says the change is saved', async () => {
    await fromRow();
    await set(t('scheduled.form.name'), 'Totals');
    await click(primary());
    expect(save.mock.calls).toEqual([['o1', { id: 'a', base: 'base-1', name: 'Totals', what: 'Sum the sheet.', reads: 'the sheet', updates: 'the board', onlyMe: true }]]);
    expect(dialog()).toBeNull();
    expect(all('.ds-scheduled > [role="status"]').map((s) => s.textContent)).toContain(t('scheduled.edit.saved'));
    expect(document.activeElement).toBe(more());
  });

  it('a time the form cannot say is shown as written and stays unless one is picked', async () => {
    list = [own({ cron: '*/5 * * * *', time: { form: null, blocked: null } })];
    await fromRow();
    expect(dialog()!.textContent).toContain('As written on Claude: */5 * * * *');
    expect(field<HTMLSelectElement>(t('scheduled.form.often'))!.value).toBe('');
    await set(t('scheduled.form.name'), 'Totals');
    await click(primary());
    expect(save.mock.calls[0][1]).not.toHaveProperty('schedule');
  });

  it('Updates not stated says that empty needs a trial, and sends nothing for it', async () => {
    edit = { ok: true, base: 'base-1', name: 'Numbers', what: 'Sum the sheet.' };
    await fromRow();
    expect(dialog()!.textContent).toContain(t('scheduled.form.updatesHintUnstated'));
    await set(t('scheduled.form.name'), 'Totals');
    await click(primary());
    expect(save.mock.calls[0][1]).toEqual({ id: 'a', base: 'base-1', name: 'Totals', what: 'Sum the sheet.' });
  });

  it('"Only I use it" is asked only where a summary is needed, and starts as it was', async () => {
    await fromRow();
    expect(field(t('scheduled.form.onlyMe'))).toBeNull();
    await set(t('scheduled.form.what'), 'Other.');
    expect(field(t('scheduled.form.onlyMe'))!.checked).toBe(true);
    await set(t('scheduled.form.updates'), '');
    expect(field(t('scheduled.form.onlyMe'))).toBeNull();
  });

  it('a forced "Save" answered with a summary shows it, with nothing sent', async () => {
    save.mockResolvedValue({ ok: false, card: card({ changes: { updates: { now: 'the board', new: '' }, rules: { now: 'old', new: 'current' } } }) });
    await fromRow();
    await set(t('scheduled.form.updates'), '');
    await click(primary());
    expect(dialog()).toBeNull();
    expect(theCard()).not.toBeNull();
    expect(approve).not.toHaveBeenCalled();
    later();
    // Back in the form, the button says it needs the summary now.
    await click(inCard(t('scheduled.create.change')));
    expect(primary().textContent).toBe('See the summary');
  });

  it('keeps what was typed when closed, until the task changes meanwhile', async () => {
    await fromRow();
    await set(t('scheduled.form.name'), 'Totals');
    await click(inDialog('Cancel'));
    const reopen = async () => {
      await click(more());
      await click(all('[role="menuitem"]').find((i) => i.textContent === 'Edit')!);
    };
    await reopen();
    expect(field(t('scheduled.form.name'))!.value).toBe('Totals');
    await click(inDialog('Cancel'));
    edit = { ...START, base: 'base-2', name: 'Numbers on Claude' };
    await reopen();
    expect(field(t('scheduled.form.name'))!.value).toBe('Numbers on Claude');
  });

  it('says a refused field on the field, and a refusal of the whole in the dialog', async () => {
    save.mockResolvedValueOnce({ ok: false, reason: 'tooLong', field: 'name' }).mockResolvedValueOnce({ ok: false, reason: 'closedOrg' });
    await fromRow();
    await set(t('scheduled.form.name'), 'Totals');
    await click(primary());
    expect(field(t('scheduled.form.name'))!.getAttribute('aria-invalid')).toBe('true');
    await set(t('scheduled.form.name'), 'Sums');
    await click(primary());
    expect(dialog()!.textContent).toContain(t('scheduled.action.error.closedOrg'));
  });

  it('"Save" that finds the task changed offers to open it', async () => {
    save.mockResolvedValue({ ok: false, reason: 'taskChanged' });
    await fromRow();
    await set(t('scheduled.form.name'), 'Totals');
    await click(primary());
    expect(dialog()!.textContent).toContain(t('scheduled.edit.taskChanged'));
    await click(inDialog('Open'));
    expect(dialog()).toBeNull();
    expect(document.querySelector('.ds-scheduled-detail')).not.toBeNull();
  });

  it('"Save" that ends with the task off says so on the task, as an alert', async () => {
    save.mockResolvedValue({ ok: false, reason: 'switchedOff' });
    await fromRow();
    await set(t('scheduled.form.updates'), '');
    await click(primary());
    expect(dialog()).toBeNull();
    const banner = all('.ds-banner').find((b) => b.textContent!.includes(t('scheduled.edit.switchedOff')))!;
    expect(banner.getAttribute('role')).toBe('alert');
  });
});

describe('only the time', () => {
  it.each(['changed', 'notComparable', 'text'] as const)('%s: today’s dialog with why, and the way to Claude', async (why) => {
    edit = { ok: false, why };
    await fromRow();
    expect(dialog()!.textContent).toContain(t(`scheduled.edit.onlyTime.${why}`));
    expect([...dialog()!.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['How often', 'Day', 'At']);
    await click(inDialog('Open on Claude'));
    expect(openExternal).toHaveBeenCalled();
  });

  it('is not offered where main gives nothing to start from', async () => {
    edit = undefined;
    await open();
    await click(rowButton());
    expect(detailButton('Edit')).toBeUndefined();
  });
});

describe('the summary', () => {
  it('takes the place of the list, shows only what changes and takes focus on the card', async () => {
    await summary(card({ changes: { name: { now: 'Numbers', new: 'Totals' }, what: { now: 'Sum the sheet.', new: 'Sum the other sheet.' } } }));
    expect(dialog()).toBeNull();
    expect(document.querySelector('.scheduled-detail .ds-schedule-plan')).not.toBeNull();
    expect(document.activeElement).toBe(theCard());
    expect(theCard().querySelector('.ds-card__title')!.textContent).toBe('Numbers');
    expect(facts()).toEqual(['Name', 'Task']);
    expect(theCard().textContent).toContain('NowSum the sheet.NewSum the other sheet.');
    for (const note of ['Everything else stays as you approved it on', t('scheduled.edit.untilOn'), t('scheduled.plan.askedNote'), t('scheduled.plan.onlyThese')]) expect(theCard().textContent).toContain(note);
    expect([inCard('Approve the change'), inCard(t('scheduled.create.change')), inCard('Not now')].every(Boolean)).toBe(true);
    expect(theCard().textContent).not.toContain('Try it first');
    expect(approve).not.toHaveBeenCalled();
  });

  it('sends once for two presses, then says it is changed, with the next run', async () => {
    let answer!: (r: ScheduledEditResult) => void;
    approve.mockImplementation(() => new Promise((r) => (answer = r)));
    await summary();
    await click(inCard('Approve the change'));
    expect(theCard().textContent).toContain('Changing');
    await click(theCard().querySelector('button[aria-busy="true"]')!);
    expect(approve.mock.calls).toEqual([['o1', { planId: 'p1' }]]);
    await act(async () => answer({ ok: true, recordSaved: true }));
    await settle();
    expect(document.querySelector('.scheduled-plan')!.textContent).toContain('Changed: Numbers. Next run');
    expect(theCard()).toBeNull();
  });

  it('ignores a press that comes at once', async () => {
    await fromRow();
    await set(t('scheduled.form.what'), 'Other.');
    await click(primary());
    await click(inCard('Approve the change'));
    expect(approve).not.toHaveBeenCalled();
  });

  it('waits behind the list with "See it", and "Not now" goes back to the row', async () => {
    await summary();
    await click(all('button').find((b) => b.textContent === t('scheduled.backToList'))!);
    expect(document.body.textContent).toContain('Change waiting: Numbers');
    await click(all('button').find((b) => b.textContent === 'See it')!);
    later();
    await click(inCard('Not now'));
    expect(discard).toHaveBeenCalledWith('o1', 'p1');
    expect(document.body.textContent).toContain('Not changed: Numbers');
    expect(document.activeElement).toBe(more());
  });

  it('"Not now" after opening from the detail goes back to Edit', async () => {
    await fromDetail();
    await set(t('scheduled.form.what'), 'Other.');
    await click(primary());
    later();
    await click(inCard('Not now'));
    await settle();
    expect(document.activeElement).toBe(detailButton('Edit'));
  });

  it('"Change something" returns to the form with those values, on Name', async () => {
    await summary();
    await click(inCard(t('scheduled.create.change')));
    expect(field(t('scheduled.form.what'))!.value).toBe('Sum the other sheet.');
    expect(document.activeElement).toBe(field(t('scheduled.form.name')));
  });

  it.each<[ScheduledEditCard['blocked'][number]]>([['connectorsUnread'], ['otherRepository'], ['unbuildable'], ['noEnvironment'], ['connectorNotGiven']])('blocked by %s: only what is true of a change', async (block) => {
    await summary(card({ blocked: [block] }));
    expect(theCard().textContent).toContain(t('scheduled.edit.blocked', { button: t('scheduled.create.change') }));
    expect(inCard('Approve the change').getAttribute('aria-disabled')).toBe('true');
    await click(inCard('Approve the change'));
    expect(approve).not.toHaveBeenCalled();
  });

  const shared = (trial: ScheduledEditCard['scope']['trial']) => card({ scope: { knows: 'instructions', shared: true, readsOthers: true, trial, connectors: [] } });

  it('a needed trial holds the approval until it passes', async () => {
    tryPlan.mockResolvedValue({ fingerprint: 'f', needed: true, canCreate: true, status: 'passed', report: { read: [], would: [], unsure: [], refused: [] } });
    await summary(shared('missing'));
    expect(inCard('Approve the change').getAttribute('aria-disabled')).toBe('true');
    await click(inCard('Approve the change'));
    expect(approve).not.toHaveBeenCalled();
    await click(inCard('Try it first'));
    later();
    await click(inCard('Approve the change'));
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('one that cannot be tried cannot be approved', async () => {
    tryPlan.mockResolvedValue({ fingerprint: 'f', needed: true, canCreate: false, status: 'impossible' });
    await summary(shared('missing'));
    await click(inCard('Try it first'));
    expect(theCard().textContent).toContain(t('scheduled.edit.cannotTry', { button: t('scheduled.create.change') }));
  });

  it('asks for no trial where none is needed, also where others look', async () => {
    await summary(shared('notNeeded'));
    expect(theCard().textContent).not.toContain('Try it first');
    await click(inCard('Approve the change'));
    expect(approve).toHaveBeenCalledTimes(1);
  });
});

describe('after the press', () => {
  const pressed = async (result: ScheduledEditResult) => {
    approve.mockResolvedValue(result);
    await summary();
    await click(inCard('Approve the change'));
  };

  it.each<[EditReason, string, 'alert' | 'status', string]>([
    ['taskChanged', 'scheduled.edit.taskChanged', 'status', 'Open'],
    ['switchedOff', 'scheduled.edit.switchedOff', 'alert', 'Check on Claude'],
    ['notSwitchedOff', 'scheduled.edit.notSwitchedOff', 'alert', 'Check on Claude'],
    ['stillPaused', 'scheduled.edit.stillPaused', 'alert', 'Check on Claude'],
    ['unconfirmed', 'scheduled.action.error.unconfirmed', 'alert', 'Check on Claude'],
  ])('%s takes the card’s place, with no second approval', async (reason, key, role, button) => {
    await pressed({ ok: false, reason: reason as 'unconfirmed' });
    expect(theCard()).toBeNull();
    const banner = document.querySelector('.scheduled-plan .ds-banner')!;
    expect(banner.textContent).toContain(t(key));
    expect(banner.getAttribute('role')).toBe(role);
    expect(banner.classList.contains('ds-banner--danger')).toBe(reason === 'notSwitchedOff');
    expect([...banner.querySelectorAll('button')].map((b) => b.textContent)).toContain(button);
    expect(all('button').map((b) => b.textContent)).not.toContain('Approve the change');
  });

  it('a press that did not come back is not confirmed', async () => {
    approve.mockRejectedValue(new Error('gone'));
    await summary();
    await click(inCard('Approve the change'));
    expect(banners().join()).toContain(t('scheduled.action.error.unconfirmed'));
    expect(theCard()).toBeNull();
  });

  it('not changed: the card and its button stay', async () => {
    await pressed({ ok: false, reason: 'notChanged' });
    expect(theCard().textContent).toContain(t('scheduled.edit.notChanged'));
    await click(inCard('Approve the change'));
    expect(approve).toHaveBeenCalledTimes(2);
  });

  it.each<[ScheduledEditResult & { ok: false }, string]>([
    [{ ok: false, reason: 'expired' }, 'scheduled.edit.expired'],
    [{ ok: false, reason: 'scopeChanged' }, 'scheduled.edit.scopeChanged'],
  ])('%j offers a new summary', async (result, key) => {
    await pressed(result);
    expect(theCard().textContent).toContain(t(key, { button: 'Redo the summary' }));
    plan.mockResolvedValue({ ok: true, card: card({ planId: 'p2' }) });
    await click(inCard('Redo the summary'));
    later();
    approve.mockResolvedValue({ ok: true, recordSaved: true });
    await click(inCard('Approve the change'));
    expect(approve.mock.calls.at(-1)).toEqual(['o1', { planId: 'p2' }]);
  });

  it('not saved in the org: the list says so with "Try again"', async () => {
    approve.mockImplementation(async () => ((list = [own({ notSaved: true })]), { ok: true, recordSaved: false }));
    await summary();
    await click(inCard('Approve the change'));
    expect(banners().join()).toContain(t('scheduled.action.notSaved'));
  });

  it('every reason has a text', () => {
    const reasons: EditReason[] = ['off', 'closedOrg', 'account', 'otherAccount', 'recordUnread', 'taskChanged', 'scopeChanged', 'badOwner', 'past', 'tooSoon', 'trial', 'orgNotChosen', 'blocked', 'expired', 'writeFailed', 'zoneUnknown', 'badTime', 'nothing', 'missing', 'tooLong', 'badInput', 'readFailed', 'unconfirmed', 'notChanged', 'stillPaused', 'switchedOff', 'notSwitchedOff'];
    for (const reason of reasons) {
      const { text } = editOutcome(reason);
      expect(text, reason).not.toMatch(/scheduled\.|\{/);
    }
    expect(editOutcome('somethingNew' as EditReason).text).toBe(t('scheduled.action.error.unconfirmed'));
  });
});

describe('the rows of a change', () => {
  it('are in the order of the full summary, with the words for places and rules', () => {
    const rows = editRows(
      card({
        changes: {
          rules: { now: 'old', new: 'current' },
          never: { new: 'Delete' },
          updates: { now: 'the board', new: '' },
          reads: { new: 'the inbox' },
          what: { now: 'a', new: 'b' },
          tools: { now: null, new: ['Bash'] },
          when: { now: { form: null, cron: '*/5 * * * *' }, new: { form: { kind: 'daily', at: '09:00' }, cron: '0 8 * * *' }, more: true },
          name: { now: 'a', new: 'b' },
        },
      }),
      (text) => text,
      NOW,
      'en-GB',
    );
    expect(rows.map((r) => r.label)).toEqual(['Name', 'When', 'Tools removed', 'Task', 'Reads', 'Updates', 'Must not', 'Rules the app adds']);
    const of = (id: string) => rows.find((r) => r.id === id)!.change!;
    expect([of('when').now, of('when').next]).toEqual(['As written on Claude: */5 * * * *', expect.stringContaining('Every day at 09:00')]);
    expect(rows[1].detail).toContain(t('scheduled.edit.moreOften'));
    expect([of('reads').now, of('updates').next]).toEqual([t('scheduled.connector.unknown'), t('scheduled.plan.noUpdate')]);
    expect([of('rules').now, of('rules').next]).toEqual(['The ones you approved on 1 Mar 2027', t('scheduled.edit.rulesNew')]);
  });
});

describe('a task with a run not found', () => {
  it('in the detail has its banner, "Run now" that asks first, and "Edit"', async () => {
    list = [own({ canRun: true, missing: { first: at(10, 9), count: 1 } })];
    const run = vi.fn(async () => ({ ok: true, running: false, recordSaved: true }));
    (window as unknown as { coa: Record<string, unknown> }).coa.runScheduledTask = run;
    await open();
    await click(rowButton());
    expect(banners().join()).toContain('Numbers: no run found for today at 09:00');
    const bar = () => document.querySelector('.ds-scheduled-detail .ds-confirm-bar');
    const inBar = (label: string) => [...bar()!.querySelectorAll('button')].find((b) => b.textContent === label)!;
    await click(detailButton(t('scheduled.runNow'))!);
    expect(bar()!.textContent).toContain('but there may have been one');
    await click(inBar(t('tab.closeDialog.cancel')));
    expect([bar(), run.mock.calls]).toEqual([null, []]);
    await click(detailButton(t('scheduled.runNow'))!);
    await click(inBar(t('scheduled.runNow')));
    expect(run.mock.calls).toEqual([['o1', { id: 'a' }]]);
    await click(detailButton('Edit')!);
    expect(dialog()!.textContent).toContain('Edit Numbers');
  });
});
