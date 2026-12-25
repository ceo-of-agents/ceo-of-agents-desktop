// @vitest-environment jsdom
// Lines and cards that come and go in the side panel: a task keeps its place in one list, ended lines and cards that stop
// waiting by themselves wait while the pointer is on them, and a held card sends nothing.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DepartmentDispatches, HelpersBlock } from '../../src/renderer/DispatchIndicator';
import { LooksContext } from '../../src/renderer/look-context';
import { pendingStore } from '../../src/renderer/pending-send';
import { SidePanel } from '../../src/renderer/SidePanel';
import { CUSTOM_DEFAULT, resolveLook } from '../../src/shared/looks';
import type { Department, Dispatch, WaitingItem } from '../../src/shared/types';
import { heldOf } from './held';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-11-18T10:10:00Z');
const at = (s: number): string => new Date(NOW - s * 1000).toISOString();
const d = (id: string, patch: Partial<Dispatch> = {}): Dispatch => ({
  id, agent: 'max', departmentId: 'engineering', name: 'Max', description: `Task ${id}`, background: true, state: 'running',
  startedAt: at(100), lastActivityAt: at(5), endedAt: null, ...patch,
});
const helper = { id: 'h1', agent: 'max-reader', description: 'Read the notes', background: false, startedAt: at(20), lastActivityAt: at(2) };
const card = (code: string, title: string): WaitingItem => ({ code, kind: 'A', urgency: 'normal', title, text: 'A short note', since: '2026-11-01', escalate: false, action: 'ok' });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (node: React.ReactNode) => act(() => root.render(node));
const pass = (ms = 2000) => act(() => void vi.advanceTimersByTime(ms));
const pointer = (selector: string, type: 'pointerenter' | 'pointerleave') => act(() => void host.querySelector(selector)!.dispatchEvent(new Event(type)));
const lines = () => Array.from(host.querySelectorAll<HTMLElement>('.ds-dispatch-row'));
const described = () => lines().map((l) => l.querySelector('.ds-dispatch-row__text')!.textContent);

describe('the lines of a department', () => {
  const panel = (list: Dispatch[]) => <DepartmentDispatches dispatches={list} name="Max" cosName="Ada" />;

  it('a task keeps its line when another gets or loses helpers, or leaves', () => {
    render(panel([d('a'), d('b', { startedAt: at(90) }), d('c', { startedAt: at(80) })]));
    const [, b, c] = lines();
    render(panel([d('a', { helpers: [helper] }), d('b', { startedAt: at(90) }), d('c', { startedAt: at(80) })]));
    expect(lines()[1]).toBe(b);
    render(panel([d('b', { startedAt: at(90) }), d('c', { startedAt: at(80) })]));
    pass();
    expect(lines()).toEqual([b, c]);
  });

  it('the focus of the last line that goes moves to the fallback it was given', () => {
    const head = document.createElement('button');
    document.body.appendChild(head);
    const list = (x: Dispatch[]) => <DepartmentDispatches dispatches={x} name="Max" cosName="Ada" fallbackFocus={{ current: head }} />;
    render(list([d('a')]));
    act(() => host.querySelector<HTMLButtonElement>('.ds-dispatch-row__button')!.focus());
    render(list([]));
    expect(document.activeElement).toBe(head);
    head.remove();
  });

  it('a helper line that goes closes its space before it leaves the page', () => {
    render(panel([d('a', { helpers: [helper, { ...helper, id: 'h2' }] })]));
    render(panel([d('a', { helpers: [helper] })]));
    expect(host.querySelectorAll('.ds-process-list__item.ds-list-leave')).toHaveLength(1);
    pass();
    expect(host.querySelectorAll('.ds-process-list__item')).toHaveLength(1);
  });
});

describe('the helpers block of the chief of staff', () => {
  const one = (patch: Partial<Dispatch> = {}) => d('h', { departmentId: null, agent: 'reader', name: 'reader', ...patch });
  const block = (list: Dispatch[]) => <HelpersBlock dispatches={list} cosName="Ada" />;

  it('closes its space with what it showed, then renders nothing', () => {
    render(block([one()]));
    render(block([]));
    expect(host.querySelector('.ds-helpers.ds-list-leave')?.textContent).toContain('Task h');
    expect(host.querySelector('.ds-helpers')!.hasAttribute('inert')).toBe(true);
    pass();
    expect(host.querySelector('.ds-helpers')).toBeNull();
  });

  it('keeps an ended helper while the pointer is on it', () => {
    render(block([one()]));
    pointer('.ds-helpers', 'pointerenter');
    render(block([]));
    pass();
    expect(described()).toEqual(['Task h']);
    pointer('.ds-helpers', 'pointerleave');
    pass();
    expect(host.querySelector('.ds-helpers')).toBeNull();
  });

  it('each ended helper goes when its own time is up, with no new list', () => {
    // Due 2 s and 6 s from now: further apart than the grouping of removals, so only a timer can take the second one away.
    render(block([
      one({ id: 'a', description: 'Task a', state: 'done', endedAt: at(4) }),
      one({ id: 'b', description: 'Task b', state: 'done', endedAt: at(0), startedAt: at(90) }),
    ]));
    pass(2100);
    pass(1000);
    expect(described()).toEqual(['Task b']);
    pass(2400); // 5.5 s: not due yet
    expect(described()).toEqual(['Task b']);
    pass(600);
    pass();
    expect(host.querySelector('.ds-helpers')).toBeNull();
  });
});

const noop = () => undefined;
const departments: Department[] = [{ id: 'engineering', agent: 'max', persona: 'Max', role: 'Engineering' }];
const looks = { engineering: resolveLook({ subject: 'department', name: 'Max', entry: { colour: 'pink' }, roleDefault: CUSTOM_DEFAULT, picture: null }) };
const side = (p: { dispatches?: Dispatch[]; waiting?: WaitingItem[]; onAnswer?: () => void; onOpenItem?: (code: string) => void }) => (
  <LooksContext.Provider value={{ orgId: 'one', openLook: noop }}>
    <SidePanel orgId="one" cosName="Ada" waiting={p.waiting ?? []} departments={departments} dispatches={p.dispatches} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} onAnswer={p.onAnswer ?? noop} onOpenItem={p.onOpenItem} onChat={noop} onOpenChart={noop} held={heldOf('one', departments, looks)} revealWaiting={0} />
  </LooksContext.Provider>
);

describe('ended tasks under a department row', () => {
  const rows = '.ds-departments .ds-dept-list';

  it('wait while the pointer is on the rows, then go', () => {
    render(side({ dispatches: [d('a'), d('b', { startedAt: at(90) })] }));
    act(() => void host.querySelector(rows)!.parentElement!.dispatchEvent(new Event('pointerenter')));
    render(side({ dispatches: [d('b', { startedAt: at(90) })] }));
    pass();
    expect(described()).toEqual(['Task a', 'Task b']);
    act(() => void host.querySelector(rows)!.parentElement!.dispatchEvent(new Event('pointerleave')));
    pass();
    expect(described()).toEqual(['Task b']);
  });

  it('one that ends soon after another waits for the next group', () => {
    render(side({ dispatches: [d('a'), d('b', { startedAt: at(90) }), d('c', { startedAt: at(80) })] }));
    render(side({ dispatches: [d('b', { startedAt: at(90) }), d('c', { startedAt: at(80) })] }));
    pass(500);
    render(side({ dispatches: [d('c', { startedAt: at(80) })] }));
    pass(500);
    expect(described()).toEqual(['Task b', 'Task c']);
    pass();
    pass(); // its own movement ends
    expect(described()).toEqual(['Task c']);
  });
});

describe('a card that stops waiting by itself', () => {
  const cards = () => Array.from(host.querySelectorAll('.ds-waiting-card__title')).map((x) => x.textContent);
  const approve = (title: string) => act(() => [...Array.from(host.querySelectorAll('.ds-waiting-card')).find((c) => c.textContent!.includes(title))!.querySelectorAll('button')].find((b) => b.textContent === 'Approve')!.click());
  const items = [card('ACME-A1', 'Price'), card('ACME-A2', 'Plan')];

  it('stays under the pointer, keeps the count right, and sends nothing when pressed', () => {
    const onOpenItem = vi.fn();
    render(side({ waiting: items, onOpenItem }));
    pointer('.ds-waiting-list', 'pointerenter');
    render(side({ waiting: [items[1]], onOpenItem }));
    pass();
    expect(cards()).toEqual(['Price', 'Plan']);
    expect(host.querySelector('.ds-waiting-list .ds-section-head__count, .ds-waiting-list [aria-label="1 waiting on you"]')).not.toBeNull();
    approve('Price');
    expect(onOpenItem).toHaveBeenCalledWith('ACME-A1');
    expect(pendingStore.list('one')).toEqual([]);
    expect(host.querySelector('.ds-waiting-card__pending')).toBeNull();
    pointer('.ds-waiting-list', 'pointerleave');
    pass();
    expect(cards()).toEqual(['Plan']);
  });

  it('a card the person just answered goes at once, pointer on it or not', () => {
    render(side({ waiting: items }));
    pointer('.ds-waiting-list', 'pointerenter');
    approve('Price');
    expect(pendingStore.list('one')).toHaveLength(1);
    render(side({ waiting: [items[1]] }));
    pass();
    expect(cards()).toEqual(['Plan']);
  });
});
