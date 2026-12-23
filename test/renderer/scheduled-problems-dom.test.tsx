// @vitest-environment jsdom
// The problem cards of scheduled tasks in "Waiting on you": their buttons, the count, dismissing and where focus goes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidePanel } from '../../src/renderer/SidePanel';
import { pendingStore } from '../../src/renderer/pending-send';
import { countOnYou } from '../../src/shared/waiting';
import type { ScheduledProblem, ScheduledProblemKind } from '../../src/shared/scheduled';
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

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  (window as unknown as { coa: Partial<CoaApi> }).coa = { send, openExternal, dismissScheduledProblem: dismiss } as unknown as Partial<CoaApi>;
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
