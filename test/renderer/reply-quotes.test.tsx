// @vitest-environment jsdom
// The quote at the top of a reply: which messages it lists, and that a click scrolls to the message and marks it highlighted (short chat and
// virtualised chat). jsdom has no layout: the scroll box gets a fixed size and every row a fixed height, like thread-typing-perf.test.tsx.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i) });
const reply = (id: string, text: string, i: number, answers?: string[]): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i), ...(answers ? { answers } : {}) });

const noop = () => undefined;
const props = (entries: ThreadEntry[]) => ({
  orgId: 'o1', threadId: 'cos' as const, title: 'Ada', thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: noop,
});

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 800 });
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get: () => 90 });
  Object.defineProperty(proto, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return parseFloat(this.querySelector<HTMLElement>('.vlist')?.style.height || '0') || 600;
    },
  });
  const tops = new WeakMap<Element, number>();
  Object.defineProperty(proto, 'scrollTop', { configurable: true, get(this: Element) { return tops.get(this) ?? 0; }, set(this: Element, v: number) { tops.set(this, v); } });
  proto.scrollTo = function (this: HTMLElement, o?: ScrollToOptions | number) {
    tops.set(this, Math.max(0, Math.min(typeof o === 'object' ? o.top ?? 0 : 0, this.scrollHeight - 600)));
    queueMicrotask(() => this.dispatchEvent(new Event('scroll')));
  } as typeof proto.scrollTo;
});
afterEach(() => {
  for (const k of ['clientHeight', 'clientWidth', 'offsetHeight', 'scrollHeight', 'scrollTop'] as const) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mount = async (entries: ThreadEntry[]) => {
  const root = createRoot(host);
  await act(async () => root.render(createElement(ThreadView, props(entries))));
  return root;
};
const rowOf = (id: string) => host.querySelector<HTMLElement>(`.row-wrap[data-entry-id="${id}"]`);
const quotes = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.reply-quote'));

describe('reply quotes', () => {
  const chat = [
    user('u1', 'Plan the launch\nwith a long second line', 1),
    user('u2', 'Also check the budget', 2),
    reply('a0', 'Aside', 3),
    reply('a1', 'Here is the plan.', 4, ['u1', 'u2']),
  ];

  it('shows the first line of each answered message as a button with a name and the whole text as tooltip', async () => {
    const root = await mount(chat);
    const [first, second] = quotes();
    expect(quotes()).toHaveLength(2);
    expect(first.textContent).toBe('Plan the launch');
    expect(first.title).toBe('Plan the launch\nwith a long second line');
    expect(first.getAttribute('aria-label')).toBe('Go to your message: Plan the launch');
    expect(second.textContent).toBe('Also check the budget');
    expect(rowOf('a1')!.contains(first)).toBe(true);
    expect(rowOf('a0')!.querySelector('.reply-quote')).toBeNull();
    act(() => root.unmount());
  });

  it('shows no quote for a reply right after its only message, and none for an old log without answers', async () => {
    const root = await mount([user('u1', 'Hi', 1), reply('a1', 'Hello', 2, ['u1']), user('u2', 'Again', 3), reply('a2', 'Old reply', 4)]);
    expect(quotes()).toHaveLength(0);
    act(() => root.unmount());
  });

  it('marks the message highlighted on click, then clears it', async () => {
    vi.useFakeTimers();
    const root = await mount(chat);
    expect(rowOf('u1')!.classList.contains('flash')).toBe(false);
    await act(async () => quotes()[0].click());
    expect(rowOf('u1')!.classList.contains('flash')).toBe(true);
    expect(rowOf('u2')!.classList.contains('flash')).toBe(false);
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(rowOf('u1')!.classList.contains('flash')).toBe(false);
    act(() => root.unmount());
  });

  it('scrolls to the message in a short chat', async () => {
    const root = await mount(chat);
    const body = host.querySelector<HTMLElement>('.thread-body')!;
    const rect = (top: number) => ({ top, bottom: top + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    rowOf('u2')!.getBoundingClientRect = () => rect(300);
    body.getBoundingClientRect = () => rect(0);
    const to = vi.spyOn(body, 'scrollTo');
    await act(async () => quotes()[1].click());
    expect(to.mock.calls[0][0]).toMatchObject({ top: 276 });
    act(() => root.unmount());
  });

  it('folds more than two messages into "N messages" that opens the list', async () => {
    const entries = [user('u1', 'one', 1), user('u2', 'two', 2), user('u3', 'three', 3), reply('a1', 'All three.', 4, ['u1', 'u2', 'u3'])];
    const root = await mount(entries);
    expect(quotes()).toHaveLength(1);
    const fold = quotes()[0];
    expect(fold.textContent).toBe('3 messages');
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    await act(async () => fold.click());
    expect(quotes().map((q) => q.textContent)).toEqual(['3 messages', 'one', 'two', 'three']);
    expect(quotes()[0].getAttribute('aria-expanded')).toBe('true');
    await act(async () => quotes()[3].click());
    expect(rowOf('u3')!.classList.contains('flash')).toBe(true);
    act(() => root.unmount());
  });

  it('reaches a message of a long chat that is not in the DOM, scrolling by index', async () => {
    const long: ThreadEntry[] = Array.from({ length: 300 }, (_, i) => (i % 2 === 0 ? user(`e${i}`, `Question ${i}`, i) : reply(`e${i}`, `Answer ${i}`, i)));
    long.push(reply('last', 'Summing up.', 400, ['e0', 'e100']));
    const root = await mount(long);
    expect(rowOf('e0')).toBeNull();
    const body = host.querySelector<HTMLElement>('.thread-body')!;
    const before = body.scrollTop;
    await act(async () => quotes()[0].click());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(body.scrollTop).toBeLessThan(before);
    expect(rowOf('e0')).not.toBeNull();
    expect(rowOf('e0')!.classList.contains('flash')).toBe(true);
    act(() => root.unmount());
  });
});
