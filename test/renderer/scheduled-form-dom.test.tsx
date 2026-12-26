// @vitest-environment jsdom
// The form of a new task: what it reads and updates, what it knows, what it can use, and what is sent. All data is invented.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { blankForm, ScheduledForm, type FormValues } from '../../src/renderer/ScheduledForm';
import type { ScheduledConnectors, ScheduledOrgAccess, ScheduledOrgChoiceResult, ScheduledPlanResult } from '../../src/shared/scheduled-plan';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date(2027, 2, 10));
const [dep] = chart.departments;
const DRIVE = { id: '11111111-2222-3333-4444-555555555555', name: 'Drive', state: 'ready' as const };
const READY: ScheduledOrgAccess = { state: 'ready', repository: 'example/notes', visibility: 'private', account: 'sam@example.com' };

const plan = vi.fn<(orgId: string, input: unknown) => Promise<ScheduledPlanResult>>();
const connectors = vi.fn<(orgId: string, owner: string) => Promise<ScheduledConnectors>>();
const orgAccess = vi.fn<() => Promise<ScheduledOrgAccess>>();
const choose = vi.fn<() => Promise<ScheduledOrgChoiceResult>>();
const typed = vi.fn<(values: FormValues) => void>();
const planned = vi.fn();
const closed = vi.fn();

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const dialogs = () => [...document.querySelectorAll<HTMLElement>('.ds-scrim:not(.is-leaving) [role="dialog"]')];
const form = () => dialogs().find((d) => d.querySelector('form'))!;
const connect = () => dialogs().find((d) => !d.querySelector('form'));
const labelled = <T extends Element = HTMLInputElement>(label: string): T | null => {
  const found = [...form().querySelectorAll('label')].find((l) => l.textContent === label);
  if (!found) return null;
  return (found.querySelector('input') ?? document.getElementById(found.getAttribute('for')!)) as unknown as T;
};
/** A radio or a checkbox, by the start of its text. */
const choice = (text: string) => [...form().querySelectorAll('label')].find((l) => l.textContent!.startsWith(text))!.querySelector('input')!;
const knows = () => [choice(t('scheduled.plan.knowsOrg')), choice(t('scheduled.plan.knowsInstructions'))].map((r) => [r.checked, r.disabled]);
const ORG_ON = [[true, false], [false, false]];
const ORG_OFF = [[false, false], [true, false]];
const press = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).focus();
    (el as HTMLElement).click();
  });
  await settle();
};
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
const set = (el: Element, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
const type = async (label: string, value: string) => set(labelled(label)!, value);
const submit = () => press(button(t('scheduled.form.submit')));
const sent = () => plan.mock.calls.at(-1)![1] as Record<string, unknown>;
const esc = async () => {
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle();
};

async function show(start: Partial<FormValues> = {}) {
  await act(async () => root.render(<ScheduledForm orgId="o1" cosName="Ada" chart={chart} start={{ ...blankForm(), name: 'Digest', what: 'Summarise.', ...start }} onChange={typed} onPlanned={planned} onClose={closed} />));
  await settle();
}

beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
  for (const fn of [plan, connectors, orgAccess, choose, typed, planned, closed]) fn.mockReset();
  plan.mockResolvedValue({ ok: false, error: 'off' });
  connectors.mockResolvedValue({ choices: [DRIVE], complete: true });
  orgAccess.mockResolvedValue(READY);
  choose.mockResolvedValue({ ok: true });
  (window as unknown as { coa: unknown }).coa = { planScheduledTask: plan, getScheduledConnectors: connectors, getScheduledOrgAccess: orgAccess, chooseScheduledOrg: choose, discardScheduledPlan: async () => undefined, openExternal: async () => undefined };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('the dialog that connects the org', () => {
  it('reads the GitHub name again each time it opens', async () => {
    await show({ knows: 'instructions' });
    orgAccess.mockResolvedValue({ ...READY, githubAccount: 'ada-example' });
    await press(choice(t('scheduled.plan.knowsOrg')));
    expect(connect()!.textContent).toContain('ada-example');
    await press(button(t('scheduled.connect.useInstructions'), connect()!));
    orgAccess.mockResolvedValue({ ...READY, githubAccount: null });
    await press(choice(t('scheduled.plan.knowsOrg')));
    expect(connect()!.textContent).not.toContain('ada-example');
  });
});

describe('what it reads and updates', () => {
  it('says that an empty Updates needs a trial only where it is not stated', async () => {
    // As "Schedule again" opens a record that does not say what it updates.
    await show({ updatesSaid: 'unsaid' });
    const shown = () => [form().textContent!.includes(t('scheduled.form.updatesHint')), form().textContent!.includes(t('scheduled.form.updatesHintUnstated'))];
    // With no connector there is nothing it could write to.
    expect(shown()).toEqual([true, false]);
    await press(choice('Drive'));
    expect(shown()).toEqual([false, true]);
    await type(t('scheduled.form.updates'), 'the board');
    expect(shown()).toEqual([true, false]);
    // Emptied by the person, it states "nothing".
    await type(t('scheduled.form.updates'), '');
    expect(shown()).toEqual([true, false]);
    await submit();
    expect(sent()).toMatchObject({ updates: '' });
  });

  it('states that it updates nothing when left empty, and offers "Only I use it" only with a place', async () => {
    await show();
    expect(form().textContent).toContain(t('scheduled.form.readsHint'));
    expect(form().textContent).toContain(t('scheduled.form.updatesHint'));
    expect(labelled(t('scheduled.form.onlyMe'))).toBeNull();
    await submit();
    expect(sent()).toMatchObject({ reads: '', updates: '', knows: 'org' });
    expect(sent()).not.toHaveProperty('onlyMe');
    expect(sent()).not.toHaveProperty('connectors');

    await type(t('scheduled.form.updates'), 'the board');
    expect(labelled(t('scheduled.form.onlyMe'))!.checked).toBe(false);
    await press(labelled(t('scheduled.form.onlyMe'))!);
    await submit();
    expect(sent()).toMatchObject({ updates: 'the board', onlyMe: true });
    // Without a place it is not sent, and not shown.
    await type(t('scheduled.form.updates'), ' ');
    await submit();
    expect(sent()).not.toHaveProperty('onlyMe');
  });

  it('does not state an empty "reads" once a connector is picked', async () => {
    await show();
    await press(choice('Drive'));
    await submit();
    expect(sent()).toMatchObject({ updates: '', connectors: [DRIVE.id] });
    expect(sent()).not.toHaveProperty('reads');
    await type(t('scheduled.plan.reads'), 'the inbox');
    await submit();
    expect(sent()).toMatchObject({ reads: 'the inbox' });
  });

  it.each(['reads', 'updates'] as const)('says %s is too long beside it', async (field) => {
    await show();
    plan.mockResolvedValue({ ok: false, error: 'tooLong', field });
    await submit();
    const control = labelled(field === 'reads' ? t('scheduled.plan.reads') : t('scheduled.form.updates'))!;
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(form().textContent).toContain(t('scheduled.form.tooLong', { limit: 500 }));
  });
});

describe('what it knows', () => {
  it('follows the other fields until the person chooses, then stays', async () => {
    await show();
    expect(knows()).toEqual(ORG_ON);
    await type(t('scheduled.plan.reads'), 'a channel');
    expect(knows()).toEqual(ORG_ON);
    await type(t('scheduled.form.updates'), 'the board');
    expect(knows()).toEqual(ORG_OFF);
    await press(labelled(t('scheduled.form.onlyMe'))!);
    expect(knows()).toEqual(ORG_ON);
    await press(choice(t('scheduled.plan.knowsInstructions')));
    await type(t('scheduled.form.updates'), '');
    expect(knows()).toEqual(ORG_OFF);
    expect(typed).toHaveBeenLastCalledWith(expect.objectContaining({ knows: 'instructions' }));
    await submit();
    expect(sent()).toMatchObject({ knows: 'instructions' });
    // A preselected org opens nothing.
    expect(connect()).toBeUndefined();
  });

  it.each(['notOnGithub', 'several', 'insideAnother'] as const)('%s: the org is off with the reason', async (state) => {
    orgAccess.mockResolvedValue({ state, account: null });
    await show({ knows: 'org' });
    expect(knows()).toEqual([[false, true], [true, false]]);
    expect(form().textContent).toContain(t(`scheduled.org.${state}`));
    await submit();
    expect(sent()).toMatchObject({ knows: 'instructions' });
  });

  it('is the instructions, with the org off, while the org is not read or cannot be', async () => {
    orgAccess.mockRejectedValue(new Error('gone'));
    await show();
    expect(knows()).toEqual([[false, true], [true, false]]);
  });

  it('asks before the person picks the org with no choice recorded', async () => {
    await show({ knows: 'instructions' });
    await press(choice(t('scheduled.plan.knowsOrg')));
    expect(connect()!.textContent).toContain('example/notes');
    expect(knows()).toEqual(ORG_OFF);
    // Esc closes only that dialog, and leaves the selection as it was.
    await esc();
    expect(connect()).toBeUndefined();
    expect(closed).not.toHaveBeenCalled();
    expect(knows()).toEqual(ORG_OFF);

    await press(choice(t('scheduled.plan.knowsOrg')));
    await press(button(t('scheduled.connect.useInstructions'), connect()));
    expect(knows()).toEqual(ORG_OFF);
    expect(choose).not.toHaveBeenCalled();

    await press(choice(t('scheduled.plan.knowsOrg')));
    await press(button(t('scheduled.connect.useOrg'), connect()));
    expect(choose).toHaveBeenCalledWith('o1', { repository: 'example/notes', visibility: 'private' });
    expect(connect()).toBeUndefined();
    expect(knows()).toEqual(ORG_ON);
    expect(planned).not.toHaveBeenCalled();
  });

  it('asks nothing when the choice is recorded', async () => {
    orgAccess.mockResolvedValue({ ...READY, chosenOn: '2027-03-01' });
    await show({ knows: 'instructions' });
    await press(choice(t('scheduled.plan.knowsOrg')));
    expect(connect()).toBeUndefined();
    expect(knows()).toEqual(ORG_ON);
  });
});

describe('what it can use', () => {
  it('offers those of the one in charge, and unticks all on another one', async () => {
    await show();
    expect(connectors).toHaveBeenLastCalledWith('o1', 'cos');
    await press(choice('Drive'));
    expect(choice('Drive').checked).toBe(true);
    await set(labelled(t('scheduled.plan.owner'))!, dep.id);
    await settle();
    expect(connectors).toHaveBeenLastCalledWith('o1', dep.id);
    expect(choice('Drive').checked).toBe(false);
  });

  it('keeps those it starts with, and drops one that a whole list does not have', async () => {
    await show({ connectors: [DRIVE.id, '99999999-2222-3333-4444-555555555555'] });
    await submit();
    expect(sent().connectors).toEqual([DRIVE.id]);
  });

  it('refuses more than the limit beside them, and says any other bad list as a general failure', async () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `${String(i).padStart(8, '0')}-2222-3333-4444-555555555555`, name: `C${i}`, state: 'ready' as const }));
    connectors.mockResolvedValue({ choices: many, complete: true });
    await show({ connectors: many.map((c) => c.id) });
    await submit();
    expect(plan).not.toHaveBeenCalled();
    expect(form().textContent).toContain(t('scheduled.form.tooManyConnectors', { limit: 10 }));
    await press(choice('C10'));
    plan.mockResolvedValue({ ok: false, error: 'badConnectors', field: 'connectors' });
    await submit();
    expect(form().textContent).toContain(t('scheduled.form.failed', { button: t('scheduled.form.submit') }));
    expect(form().textContent).not.toContain(t('scheduled.form.tooManyConnectors', { limit: 10 }));
  });
});
