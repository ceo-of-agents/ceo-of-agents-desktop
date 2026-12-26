// @vitest-environment jsdom
// The problem cards of scheduled tasks in "Waiting on you": their buttons, the count, dismissing and where focus goes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SWITCH_GUARD_MS } from '../../src/renderer/ScheduledProblemCards';
import { SidePanel } from '../../src/renderer/SidePanel';
import { pendingStore } from '../../src/renderer/pending-send';
import { countOnYou } from '../../src/shared/waiting';
import { CLAUDE_AI_SCHEDULED_URL } from '../../src/renderer/ScheduledView';
import type { ScheduledActionResult, ScheduledProblem, ScheduledProblemKind } from '../../src/shared/scheduled';
import type { CoaApi, WaitingEntry, WaitingItem } from '../../src/shared/types';
import { heldOf } from './held';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const item: WaitingItem = { code: 'A-1', kind: 'A', urgency: 'normal', text: 'Merge it', since: '2027-03-01', escalate: false, action: 'ok' };
const problem = (taskId: string, kind: ScheduledProblemKind, more: Partial<ScheduledProblem> = {}): ScheduledProblem => ({ taskId, kind, key: `${kind}-1`, owner: 'cos', name: `Task ${taskId}`, ...more });
const URL = 'https://claude.ai/code/session_1';
const THREE = [problem('a', 'failed', { runUrl: URL }), problem('b', 'paused'), problem('c', 'changed')];

let host: HTMLDivElement;
let root: Root;
const send = vi.fn().mockResolvedValue(undefined);
const openExternal = vi.fn().mockResolvedValue(undefined);
const dismiss = vi.fn().mockResolvedValue(true);
const onAnswer = vi.fn();
const onOpen = vi.fn();
const onFocusView = vi.fn();
type One = (orgId: string, input: { id: string }) => Promise<ScheduledActionResult>;
const pause = vi.fn<One>();
const resume = vi.fn<One>();
const remove = vi.fn<One>();
const run = vi.fn<One>();
const OK: ScheduledActionResult = { ok: true, running: false, recordSaved: true };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  (window as unknown as { coa: Partial<CoaApi> }).coa = { send, openExternal, dismissScheduledProblem: dismiss, pauseScheduledTask: pause, resumeScheduledTask: resume, deleteScheduledTask: remove, runScheduledTask: run } as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const panel = (problems: ScheduledProblem[] | undefined, waiting: WaitingEntry[] = []) =>
  act(() =>
    root.render(
      <SidePanel
        orgId="o1" cosName="Ada" waiting={waiting} scheduledProblems={problems} onOpenScheduled={onOpen} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false}
        cosTurnStartedAt={null} onAnswer={onAnswer} onChat={noop} onOpenChart={noop} held={heldOf('o1', [])} revealWaiting={0} onOpenFocus={onFocusView}
      />,
    ),
  );
const cards = () => Array.from(host.querySelectorAll<HTMLElement>('.ds-waiting-card'));
const titles = () => cards().map((c) => c.querySelector('.ds-waiting-card__title')?.textContent);
const cardOf = (start: string) => cards().find((c) => c.querySelector('.ds-waiting-card__title')!.textContent!.startsWith(start))!;
const button = (card: Element, text: string) => Array.from(card.querySelectorAll('button')).find((b) => b.textContent!.startsWith(text))!;
const buttons = (card: Element) => Array.from(card.querySelectorAll('button')).map((b) => b.textContent);
const press = (el: HTMLElement) => {
  act(() => el.focus());
  act(() => el.click());
};
const settle = () => act(() => void vi.advanceTimersByTime(5000));
const badge = () => host.querySelector('.ds-section-head__badge')?.textContent;

describe('problem cards', () => {
  it('come after the org’s own cards, each with what happened and its buttons', () => {
    panel([...THREE, problem('d', 'failed', { name: undefined })], [item]);
    expect(titles()).toEqual(['Merge it', 'Task a: the last run failed', 'Task b: paused on Claude', 'Task c: changed on Claude since you approved it', 'Task with no name: the last run failed']);
    expect(cards().slice(1).map((c) => c.querySelector('.ds-chip')?.textContent)).toEqual(Array(4).fill('Scheduled'));
    expect(buttons(cardOf('Task a'))).toEqual(['Open the full run, opens in the browser', 'Dismiss'].map((s) => expect.stringContaining(s.split(',')[0])));
    expect(cardOf('Task a').textContent).toContain('opens in the browser');
    for (const start of ['Task b', 'Task c', 'Task with']) expect(buttons(cardOf(start))).toEqual(['Open', 'Dismiss']);
  });

  it('a run not found: what was not found, where to look, no run button', () => {
    const first = new Date(2027, 2, 1, 9).toISOString();
    panel([problem('a', 'missing', { missing: { first, count: 1 } }), problem('b', 'missing', { missing: { first, count: 2, after: first } })]);
    expect(titles()).toEqual([expect.stringMatching(/^Task a: no run found for .*09:00/), expect.stringMatching(/^Task b: no run found after .*March/)]);
    expect(cardOf('Task a').textContent).toContain('It was due then, but we found no run on Claude. Claude\'s list may be missing some, so check there.');
    expect(cardOf('Task b').textContent).toContain('It was due more than once since then');
    expect(buttons(cardOf('Task a'))).toEqual([expect.stringContaining('Check on Claude'), 'Open', 'Dismiss']);
    expect(cardOf('Task a').textContent).toContain('opens in the browser');
    press(button(cardOf('Task a'), 'Check on Claude'));
    press(button(cardOf('Task a'), 'Open'));
    expect([openExternal.mock.calls, onOpen.mock.calls, run.mock.calls]).toEqual([[[CLAUDE_AI_SCHEDULED_URL]], [['a']], []]);
    act(() => button(cardOf('Task b'), 'Dismiss').click());
    expect(dismiss.mock.calls).toEqual([['o1', { taskId: 'b', kind: 'missing', key: 'missing-1' }]]);
  });

  it('count with the items, in the header and in the shared count', () => {
    panel(THREE, [item]);
    expect(badge()).toBe('4');
    expect(countOnYou([item], THREE)).toBe(4);
    expect(countOnYou([item])).toBe(1);
  });

  it('open the run or the task, stay where they are, and send nothing to the chief of staff', () => {
    panel(THREE);
    press(button(cardOf('Task a'), 'Open the full run'));
    press(button(cardOf('Task b'), 'Open'));
    press(button(cardOf('Task c'), 'Open'));
    act(() => cardOf('Task c').click());
    expect(openExternal.mock.calls).toEqual([[URL]]);
    expect(onOpen.mock.calls).toEqual([['b'], ['c']]);
    settle();
    expect(cards()).toHaveLength(3);
    expect([send.mock.calls, onAnswer.mock.calls, pendingStore.list('o1')]).toEqual([[], [], []]);
  });

  it('Dismiss asks for that problem only, and the card leaves at once when the list no longer has it', () => {
    panel(THREE);
    act(() => void host.querySelector('.ds-waiting-list')!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => button(cardOf('Task b'), 'Dismiss').click());
    expect(dismiss.mock.calls).toEqual([['o1', { taskId: 'b', kind: 'paused', key: 'paused-1' }]]);
    panel([THREE[0], THREE[2]]);
    expect(cardOf('Task b').classList.contains('is-leaving')).toBe(true);
    expect(badge()).toBe('2');
    settle();
    expect(cards()).toHaveLength(2);
    expect([send.mock.calls, onAnswer.mock.calls]).toEqual([[], []]);
  });

  it('that go by themselves wait under the pointer, and pressing one then does no harm', () => {
    panel(THREE);
    act(() => void host.querySelector('.ds-waiting-list')!.dispatchEvent(new Event('pointerenter')));
    panel([THREE[0]]);
    settle();
    expect(cards()).toHaveLength(3);
    act(() => button(cardOf('Task b'), 'Open').click());
    act(() => button(cardOf('Task b'), 'Dismiss').click());
    settle();
    expect(titles()).toEqual(['Task a: the last run failed', 'Task c: changed on Claude since you approved it']);
    expect(send).not.toHaveBeenCalled();
    act(() => void host.querySelector('.ds-waiting-list')!.dispatchEvent(new Event('pointerleave')));
    settle();
    expect(titles()).toEqual(['Task a: the last run failed']);
  });

  it('keep the same card when the task fails again', () => {
    panel([THREE[0]]);
    const card = cards()[0];
    panel([problem('a', 'failed', { key: 'failed-2', runUrl: `${URL}b` })]);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toBe(card);
  });

  it('keep the focus view for the org’s own items', () => {
    const expand = () => host.querySelector<HTMLButtonElement>('button[aria-label="Open focus view"]');
    panel(THREE);
    act(() => expand()?.click());
    expect(onFocusView).not.toHaveBeenCalled();
    panel(THREE, [item]);
    act(() => expand()!.click());
    expect(onFocusView).toHaveBeenCalledTimes(1);
  });

  it('are absent with the section off: the panel is as before', () => {
    panel(undefined, [item]);
    const before = host.innerHTML.replace(/:r[0-9a-z]+:/g, '');
    panel([], [item]);
    expect(host.innerHTML.replace(/:r[0-9a-z]+:/g, '')).toBe(before);
    expect(badge()).toBe('1');
  });
});

const click = (el: HTMLElement) => act(async () => el.click());
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const body = (start: string) => cardOf(start).querySelector('.ds-waiting-card__body')?.textContent;
const confirm = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')).find((b) => b.textContent === 'Delete')!;
/** A call that answers when the test says so. */
const later = (mock: typeof pause) => {
  let answer!: (r: ScheduledActionResult) => void;
  mock.mockReturnValueOnce(new Promise((r) => (answer = r)));
  return (r: ScheduledActionResult = OK) => act(async () => answer(r));
};

describe('the buttons that act on the task', () => {
  const CARDS = [problem('a', 'paused', { action: 'resume' }), problem('b', 'failed', { action: 'pause', runUrl: URL }), problem('c', 'switchedOn', { action: 'delete' }), problem('d', 'changed')];

  it('are what main offers, with Open, and the words for a repeated failure', () => {
    panel(CARDS);
    expect(buttons(cardOf('Task a'))).toEqual(['Resume', 'Open', 'Dismiss']);
    expect(buttons(cardOf('Task b'))).toEqual([expect.stringContaining('Open the full run'), 'Pause', 'Dismiss']);
    expect(buttons(cardOf('Task c'))).toEqual(['Delete', 'Open', 'Dismiss']);
    expect(buttons(cardOf('Task d'))).toEqual(['Open', 'Dismiss']);
    expect(titles()[2]).toBe('Task c: switched on again on Claude');
    expect(body('Task b')).toBe('It failed three times in a row. You can pause it while you look into it.');
    expect(body('Task a')).toBeUndefined();
  });

  it('one press is one call; the card waits for the answer, then leaves and the next card gets the focus', async () => {
    resume.mockReset();
    panel(CARDS);
    const answer = later(resume);
    act(() => button(cardOf('Task a'), 'Resume').focus());
    await click(button(cardOf('Task a'), 'Resume'));
    await click(button(cardOf('Task a'), 'Resume'));
    await click(button(cardOf('Task a'), 'Dismiss'));
    expect(resume.mock.calls).toEqual([['o1', { id: 'a' }]]);
    expect(dismiss).not.toHaveBeenCalled();
    // The new list can come before the answer.
    panel(CARDS.slice(1));
    settle();
    expect(cards()).toHaveLength(4);
    await answer();
    expect(document.activeElement).toBe(cardOf('Task b'));
    settle();
    expect(cards()).toHaveLength(3);
  });

  it('a failure is said on the card, which stays', async () => {
    resume.mockResolvedValueOnce({ ok: false, reason: 'changed', running: false });
    pause.mockResolvedValueOnce({ ok: false, reason: 'notChanged', running: false });
    panel(CARDS);
    await click(button(cardOf('Task a'), 'Resume'));
    await click(button(cardOf('Task b'), 'Pause'));
    expect(body('Task a')).toBe('This task is not as you approved it, so it was not resumed.');
    expect(body('Task b')).toBe('We could not confirm this change. Check the task on Claude.');
    expect(cards()).toHaveLength(4);
  });

  it('Delete asks first, as the view does, and the focus goes to the next card', async () => {
    remove.mockReset();
    panel([CARDS[2], CARDS[3]]);
    act(() => button(cardOf('Task c'), 'Delete').focus());
    await click(button(cardOf('Task c'), 'Delete'));
    expect(document.body.textContent).toContain('Delete Task c?');
    expect(remove).not.toHaveBeenCalled();
    const answer = later(remove);
    await click(confirm());
    panel([CARDS[3]]);
    await answer();
    expect(remove.mock.calls).toEqual([['o1', { id: 'c' }]]);
    expect(document.body.textContent).not.toContain('Delete Task c?');
    expect(document.activeElement).toBe(cardOf('Task d'));
    settle();
    expect(cards()).toHaveLength(1);
  });

  it('a delete that left it on says so on the card', async () => {
    remove.mockResolvedValueOnce({ ok: false, reason: 'stillOn', running: false });
    panel([CARDS[2]]);
    await click(button(cardOf('Task c'), 'Delete'));
    await click(confirm());
    expect(body('Task c')).toBe('We could not delete Task c: it is still on.');
  });
});

describe('a card that turns to the next problem of its task', () => {
  it('ignores a double press on Dismiss, and every button for half a second', async () => {
    panel([problem('a', 'changed')]);
    // The first problem a card shows is not blocked.
    await click(button(cards()[0], 'Dismiss'));
    expect(dismiss).toHaveBeenCalledTimes(1);
    panel([problem('a', 'paused', { action: 'resume' })]);
    for (const label of ['Dismiss', 'Resume', 'Open']) await click(button(cards()[0], label));
    wait(SWITCH_GUARD_MS - 1);
    await click(button(cards()[0], 'Dismiss'));
    expect([dismiss.mock.calls.length, resume.mock.calls.length, onOpen.mock.calls.length]).toEqual([1, 0, 0]);
    wait(1);
    await click(button(cards()[0], 'Dismiss'));
    expect(dismiss).toHaveBeenCalledTimes(2);
    expect(dismiss.mock.calls[1][1]).toMatchObject({ kind: 'paused' });
  });

  it('also when a reading changes it', async () => {
    panel([problem('a', 'failed')]);
    panel([problem('a', 'failed', { key: 'failed-2' })]);
    await click(button(cards()[0], 'Open'));
    expect(onOpen).not.toHaveBeenCalled();
    wait(SWITCH_GUARD_MS);
    await click(button(cards()[0], 'Open'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('focus when a problem card leaves', () => {
  const dismissAndLeave = (start: string, rest: ScheduledProblem[], waiting: WaitingEntry[] = []) => {
    press(button(cardOf(start), 'Dismiss'));
    panel(rest, waiting);
  };

  it('goes to the next card itself', () => {
    panel(THREE);
    dismissAndLeave('Task b', [THREE[0], THREE[2]]);
    expect(document.activeElement).toBe(cardOf('Task c'));
    expect(document.activeElement!.tagName).toBe('ARTICLE');
    settle();
    expect(document.activeElement).toBe(cardOf('Task c'));
  });

  it('goes to the one before when there is no next, an item of the org too', () => {
    panel([THREE[0]], [item]);
    dismissAndLeave('Task a', [], [item]);
    expect(document.activeElement).toBe(cardOf('Merge it'));
  });

  it('goes to the heading when no card is left', () => {
    panel([THREE[0]]);
    dismissAndLeave('Task a', []);
    expect(document.activeElement?.className).toContain('ds-section-head__toggle');
  });

  it('does not move when it is elsewhere', () => {
    const outside = document.body.appendChild(document.createElement('input'));
    panel(THREE);
    act(() => outside.focus());
    panel([THREE[0]]);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('leaves the buttons when the same card turns to the next problem of the task', () => {
    panel([problem('a', 'changed')]);
    dismissAndLeave('Task a', [problem('a', 'failed')]);
    expect(document.activeElement).toBe(cardOf('Task a'));
  });
});

describe('"Run again" on a failed run', () => {
  const failed = problem('a', 'failed', { action: 'run', runUrl: URL });
  const again = () => button(cardOf('Task a'), 'Run again');
  const go = async (el: HTMLElement) => {
    press(el);
    await act(async () => void (await Promise.resolve()));
  };

  it('is offered after the run’s link, or after Open when there is none', () => {
    panel([failed]);
    expect(buttons(cardOf('Task a')).map((b) => b!.split(',')[0])).toEqual([expect.stringContaining('Open the full run'), 'Run again', 'Dismiss']);
    panel([problem('b', 'failed', { action: 'run' })]);
    expect(buttons(cardOf('Task b')).slice(0, 2)).toEqual(['Open', 'Run again']);
  });

  it('one press is one call, and after a start the card leaves', async () => {
    run.mockResolvedValue(OK);
    panel([failed]);
    act(() => again().click());
    act(() => again().click());
    expect(run.mock.calls).toEqual([['o1', { id: 'a' }]]);
    await act(async () => void (await Promise.resolve()));
    panel([]);
    settle();
    expect(cards()).toHaveLength(0);
  });

  it('not confirmed: the card says so and offers "Check on Claude", and the focus stays on it', async () => {
    run.mockResolvedValue({ ok: false, reason: 'unconfirmed', running: false });
    panel([failed]);
    await go(again());
    // Main offers nothing more while the attempt is unresolved.
    panel([{ ...failed, action: undefined }]);
    const sentence = 'This task may have started, but we could not confirm it. Choose “Check on Claude” before you run it again.';
    expect(cardOf('Task a').textContent).toContain(sentence);
    expect([...document.querySelectorAll('[role="status"]')].map((s) => s.textContent)).toContain(sentence);
    expect(buttons(cardOf('Task a'))).toEqual([expect.stringContaining('Check on Claude'), 'Dismiss']);
    expect(document.activeElement).toBe(cardOf('Task a'));
    act(() => button(cardOf('Task a'), 'Check on Claude').click());
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
  });

  it('has no "Run again" while the attempt is open; once it is over, the press under the message only checks', async () => {
    run.mockResolvedValue({ ok: false, reason: 'unconfirmed', running: false });
    panel([failed]);
    await go(again());
    panel([{ ...failed, runAttempt: 'open' }]);
    expect(buttons(cardOf('Task a'))).toEqual([expect.stringContaining('Check on Claude'), 'Dismiss']);
    // 10 minutes on, nothing found: main offers it again, and the message is still there.
    panel([failed]);
    expect(cardOf('Task a').textContent).toContain('could not confirm it');
    await go(again());
    expect(run.mock.calls.map(([, input]) => input)).toEqual([{ id: 'a' }, { id: 'a', onlyCheck: true }]);
  });

  it('forgets "not confirmed" once a reading has found the run', async () => {
    run.mockResolvedValue({ ok: false, reason: 'unconfirmed', running: false });
    panel([failed]);
    await go(again());
    panel([{ ...failed, runAttempt: 'found' }]);
    expect(cardOf('Task a').textContent).not.toContain('could not confirm it');
    expect(buttons(cardOf('Task a')).map((b) => b!.split(',')[0])).toEqual([expect.stringContaining('Open the full run'), 'Run again', 'Dismiss']);
  });

  it('a task that could not be read before the run says it was not started', async () => {
    run.mockResolvedValue({ ok: false, reason: 'readFailed', running: false });
    panel([failed]);
    await go(again());
    expect(cardOf('Task a').textContent).toContain('We could not check the task on Claude, so it was not started. Try again.');
  });

  it('a run in progress is told as a text, with nothing to answer', async () => {
    run.mockResolvedValue({ ok: false, reason: 'running', running: true, inProgress: { startedAt: '2027-03-01T06:00:00Z', readAt: new Date().toISOString() } });
    panel([failed]);
    await go(again());
    expect(cardOf('Task a').textContent).toContain('Running again may add the same things twice.');
    expect(host.querySelector('.ds-confirm-bar')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('what was said goes when the card turns to another failure, and its buttons wait half a second', async () => {
    run.mockResolvedValue({ ok: false, reason: 'notStarted', running: false });
    panel([failed]);
    await go(again());
    expect(cardOf('Task a').textContent).toContain('The task was not started');
    panel([{ ...failed, key: 'failed-2' }]);
    expect(cardOf('Task a').textContent).not.toContain('The task was not started');
    act(() => again().click());
    expect(run).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(SWITCH_GUARD_MS));
    await go(again());
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('what an action from a card leaves to do', () => {
  const NOT_SAVED = 'The change was made on Claude, but we could not save it in this org.';
  const deletedCard = vi.fn();

  it('a change that is not saved is the card’s body, with “Try again” and Dismiss only', async () => {
    const save = vi.fn().mockResolvedValue(true);
    Object.assign((window as unknown as { coa: object }).coa, { saveScheduledTask: save });
    panel([problem('a', 'failed', { notSaved: true, runUrl: URL })]);
    expect(cardOf('Task a').textContent).toContain(NOT_SAVED);
    expect(buttons(cardOf('Task a'))).toEqual(['Try again', 'Dismiss']);
    await act(async () => button(cardOf('Task a'), 'Try again').click());
    expect(save.mock.calls).toEqual([['o1', { id: 'a' }]]);
    expect(pause).not.toHaveBeenCalled();
  });

  it.each(['account', 'writeFailed', 'unconfirmed'] as const)('“Check on Claude” takes the place of “Open” (%s)', async (reason) => {
    resume.mockResolvedValue({ ok: false, reason, running: false });
    panel([problem('b', 'paused', { action: 'resume' })]);
    await act(async () => button(cardOf('Task b'), 'Resume').click());
    settle();
    expect(buttons(cardOf('Task b'))).toEqual(['Resume', expect.stringContaining('Check on Claude'), 'Dismiss']);
  });

  it('a delete is told to whoever shows the Scheduled list', async () => {
    remove.mockResolvedValue(OK);
    act(() =>
      root.render(
        <SidePanel
          orgId="o1" cosName="Ada" waiting={[]} scheduledProblems={[problem('a', 'switchedOn', { action: 'delete' })]} onScheduledDeleted={deletedCard} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false}
          cosTurnStartedAt={null} onAnswer={onAnswer} onChat={noop} onOpenChart={noop} held={heldOf('o1', [])} revealWaiting={0} onOpenFocus={onFocusView}
        />,
      ),
    );
    press(button(cardOf('Task a'), 'Delete'));
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent === 'Delete')!;
    await act(async () => confirm.click());
    expect(deletedCard.mock.calls).toEqual([[{ id: 'a', name: 'Task a' }]]);
  });
});

describe('a card whose action did more than asked', () => {
  it('stays with the words and Check on Claude, also when its problem is gone', async () => {
    resume.mockResolvedValue({ ok: true, running: false, recordSaved: true, reason: 'altered' });
    panel([problem('b', 'paused', { action: 'resume' })]);
    press(button(cardOf('Task b'), 'Resume'));
    await act(async () => void (await Promise.resolve()));
    panel([]);
    settle();
    expect(cardOf('Task b').textContent).toContain('Something you did not ask for may also have changed in this task. Check on Claude whether it is on, and its time, instructions and connectors.');
    expect(buttons(cardOf('Task b'))).toEqual([expect.stringContaining('Check on Claude'), 'Dismiss']);
    press(button(cardOf('Task b'), 'Check on Claude'));
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_SCHEDULED_URL);
    act(() => button(cardOf('Task b'), 'Dismiss').click());
    settle();
    expect(cards()).toHaveLength(0);
  });
});

describe('a card refused for want of the choice to share the org', () => {
  it('says so and offers it; after the choice the message goes and nothing is resumed by itself', async () => {
    resume.mockResolvedValue({ ok: false, reason: 'orgNotChosen', running: false });
    const chooseScheduledOrg = vi.fn(async () => ({ ok: true }));
    Object.assign((window as unknown as { coa: object }).coa, { chooseScheduledOrg, getScheduledOrgAccess: async () => ({ state: 'ready', repository: 'example/notes', visibility: 'private', account: 'sam@example.com' }) });
    panel([problem('b', 'paused', { action: 'resume' })]);
    await act(async () => press(button(cardOf('Task b'), 'Resume')));
    settle();
    const SAID = 'You have not yet chosen to share this org with Claude.';
    expect(cardOf('Task b').textContent).toContain(SAID);
    expect(buttons(cardOf('Task b'))).toEqual(['Choose', 'Resume', 'Dismiss']);
    await act(async () => press(button(cardOf('Task b'), 'Choose')));
    const use = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent === 'Use the whole org')!;
    await act(async () => use.click());
    settle();
    expect(chooseScheduledOrg).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(cardOf('Task b').textContent).not.toContain(SAID);
    expect(buttons(cardOf('Task b'))).toEqual(['Resume', 'Open', 'Dismiss']);
    expect(resume).toHaveBeenCalledTimes(1);
  });
});
