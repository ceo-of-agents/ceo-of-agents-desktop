// @vitest-environment jsdom
// Every topic offers "read the details" and "go to chat": timeline rows, "picked up from", the details dialog and links in messages.
// Helpers follow timeline-keyboard-dom.test.tsx.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo, type ThreadCard } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { jumpToRow } from '../../src/renderer/jump-scroll';
import { readMessageSelection } from '../../src/renderer/selection';
import { resetOpenStates } from '../../src/renderer/timeline-logic';

vi.mock('../../src/renderer/jump-scroll', async (original) => {
  const real = await original<typeof import('../../src/renderer/jump-scroll')>();
  return { ...real, jumpToRow: vi.fn(real.jumpToRow) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i) });
const bot = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i) });

const TITLES: Record<string, string> = { alpha: 'Alpha topic', beta: 'Beta topic', gamma: 'Gamma topic', delta: 'Delta topic' };
const card = (slug: string, extra: Partial<ThreadCard> = {}): ThreadCard => ({
  slug, title: TITLES[slug], schema: 'thread/2', theme: '', opened: '2026-01-05', updated: '2026-01-05', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 10, problems: [], ...extra,
});

// Gamma has a card and no message here. Beta picks up alpha, delta picks up gamma.
const chat = [
  user('e1', 'An older question', 1),
  bot('e2', '[Alpha topic](coa:chapter/alpha)\n\nHello from alpha.', 2),
  user('e3', 'More about alpha', 3),
  bot('e6', '[Beta topic](coa:chapter/beta)\n\nWork on beta.', 6),
  bot('e7', '[Delta topic](coa:chapter/delta)\n\nWork on delta.', 7),
];
const links = [
  ...chat,
  bot('e8', 'See [Alpha topic](coa:chapter/alpha) and [Gamma topic](coa:chapter/gamma) and [Ghost](coa:chapter/ghost).', 8),
];
const cards = [card('alpha'), card('beta', { resumedFrom: 'alpha' }), card('gamma'), card('delta', { resumedFrom: 'gamma' })];
const info = (over: Partial<ChaptersInfo> = {}): ChaptersInfo => ({ cards, backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] }, ...over });

let ORG = 'o0';
let orgSeq = 0;
const noop = () => undefined;
let slot: HTMLDivElement;
let host: HTMLDivElement;
let root: Root | null = null;
const coa = { getChapters: vi.fn(), onEvent: vi.fn(), resumeChapter: vi.fn(), send: vi.fn() };
const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
const props = (entries: ThreadEntry[], streaming = '', extra: Record<string, unknown> = {}) => ({
  orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries, streaming, busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: noop,
  timelineSlot: slot, rightPanelOpen: false, ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-07T12:00:00'));
  ORG = `o${++orgSeq}`;
  resetOpenStates();
  host = document.createElement('div');
  slot = document.createElement('div');
  document.body.append(slot, host);
  setWidth(1440);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.mocked(jumpToRow).mockClear();
  coa.getChapters.mockReset().mockResolvedValue(info());
  coa.onEvent.mockReset().mockImplementation((_cb: (e: AppEvent) => void) => () => undefined);
  (window as unknown as { coa: unknown }).coa = coa;
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 800 });
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get: () => 90 });
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 600 });
  proto.scrollTo = function () {} as typeof proto.scrollTo;
  proto.scrollIntoView = function () {} as typeof proto.scrollIntoView;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  for (const k of ['clientHeight', 'clientWidth', 'offsetHeight', 'scrollHeight'] as const) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  host.remove();
  slot.remove();
  delete (window as unknown as { coa?: unknown }).coa;
  draftText.set(`${ORG}|cos`, '');
  document.getSelection()!.removeAllRanges();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mount = async (entries: ThreadEntry[] = chat, streaming = '', extra: Record<string, unknown> = {}) => {
  root = createRoot(host);
  await act(async () => root!.render(createElement(ThreadView, props(entries, streaming, extra))));
  await act(async () => { await Promise.resolve(); });
};
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 500)); });
const expand = () => $<HTMLButtonElement>('button.ds-tl-rail__toggle')!;
const isOpen = () => expand().getAttribute('aria-expanded') === 'true';
const open = async () => {
  expand().focus();
  await click(expand());
};
const active = () => document.activeElement as HTMLElement;
const main = (slug: string) => $<HTMLButtonElement>(`button[data-topic-id="${slug}"]`)!;
const rowOf = (slug: string) => main(slug).closest('li')!;
const detailsBtn = (slug: string) => rowOf(slug).querySelector<HTMLButtonElement>(`button[aria-label="Read the details: ${TITLES[slug]}"]`)!;
const chatBtn = (slug: string) => rowOf(slug).querySelector<HTMLButtonElement>(`button[aria-label="Go to chat: ${TITLES[slug]}"]`)!;
const picked = (slug: string) => $<HTMLButtonElement>(`button[data-fk="r:${slug}"]`)!;
const dialog = () => $('[role="dialog"]');
const goInDialog = () => Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Go to chat')!;
const flashed = () => $('.row-wrap.flash')?.getAttribute('data-entry-id') ?? null;
const said = (el: Element) => Array.from(el.querySelectorAll('[role="status"]'), (s) => s.textContent).join('');
const key = (target: Element, k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};

describe('timeline rows', () => {
  it('give every topic, the newest included, the same two buttons in the same order, and no button holds a button', async () => {
    await mount();
    await open();
    const rows = all('.ds-tl-panel .ds-timeline-topics__item--actions');
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      const title = row.querySelector('.ds-timeline-topic__title')!.textContent;
      expect(Array.from(row.querySelectorAll('.ds-timeline-topic-actions button'), (b) => b.getAttribute('aria-label'))).toEqual([`Read the details: ${title}`, `Go to chat: ${title}`]);
    }
    expect($('button button')).toBeNull();
  });
  it('go to the chat from the main area and from the chat button, without opening the dialog', async () => {
    await mount();
    await open();
    await click(main('alpha'));
    expect(jumpToRow).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'e2', slug: 'alpha' }));
    await click(chatBtn('beta'));
    expect(jumpToRow).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'e6', slug: 'beta' }));
    expect(dialog()).toBeNull();
  });
  it('open the dialog from the details button, without moving the chat', async () => {
    await mount();
    await open();
    await click(detailsBtn('alpha'));
    expect(dialog()!.textContent).toContain('Alpha topic');
    expect(jumpToRow).not.toHaveBeenCalled();
  });
  it('say a topic is not in this chat: a press only announces it, the details still open', async () => {
    await mount();
    await open();
    expect(main('gamma').textContent).toContain('Not in this chat');
    for (const button of [main('gamma'), chatBtn('gamma')]) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(said(rowOf('gamma')).trim()).toBe(button === main('gamma') ? '' : 'Not in this chat');
      await click(button);
      expect(said(rowOf('gamma')).trim()).toBe('Not in this chat');
    }
    expect(jumpToRow).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    await click(detailsBtn('gamma'));
    expect(dialog()!.textContent).toContain('Gamma topic');
  });
  it('follow "picked up from" to an earlier topic, or say it is not in this chat', async () => {
    await mount();
    await open();
    await click(picked('delta'));
    expect(picked('delta').getAttribute('aria-disabled')).toBe('true');
    expect(picked('delta').closest('li')!.textContent).toContain('Not in this chat');
    expect(jumpToRow).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(picked('beta').hasAttribute('aria-disabled')).toBe(false);
    await click(picked('beta'));
    expect(flashed()).toBe('e2');
  });
  it('say so when there is no topic yet', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [] }));
    await mount([user('e1', 'hi', 1)]);
    await open();
    expect($('.ds-tl-panel__body')!.textContent).toContain('No topics yet. They appear here as you talk.');
  });
});

describe('the details dialog', () => {
  const two = (): ThreadEntry => {
    const first = '[Alpha topic](coa:chapter/alpha)\n\nOne.';
    const text = `${first}\n\n[Beta topic](coa:chapter/beta)\n\nTwo.`;
    return { ...bot('r', text, 2), blockStarts: [0, first.length + 2] };
  };
  it('goes to the right topic when one reply holds two', async () => {
    await mount([user('u', 'hi', 1), two()]);
    await open();
    await click(detailsBtn('beta'));
    expect(goInDialog().hasAttribute('aria-disabled')).toBe(false);
    await click(goInDialog());
    expect(jumpToRow).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'r', slug: 'beta' }));
    await wait();
    expect(dialog()).toBeNull();
    expect(active().closest('[data-entry-id]')?.getAttribute('data-entry-id')).toBe('r');
  });
  it('shows "Go to chat" unavailable, with the reason, for a topic with no messages here', async () => {
    await mount();
    await open();
    await click(detailsBtn('gamma'));
    expect(goInDialog().getAttribute('aria-disabled')).toBe('true');
    expect(dialog()!.textContent).toContain('Not in this chat');
    await click(goInDialog());
    expect(dialog()).not.toBeNull();
    expect(jumpToRow).not.toHaveBeenCalled();
  });
});

describe('links in messages', () => {
  const body = () => $('[data-entry-id="e8"] .ds-markdown')!;
  const linkTo = (title: string) => Array.from(body().querySelectorAll<HTMLElement>('[role="link"]')).find((l) => l.textContent === title)!;
  const linkDetails = (title: string) => body().querySelector<HTMLButtonElement>(`button[aria-label="Read the details: ${title}"]`)!;
  it('offer both actions; an unavailable topic keeps its details; an unknown one is plain text', async () => {
    await mount(links);
    expect(body().querySelectorAll('.ds-topic-link')).toHaveLength(2);
    expect(body().textContent).toContain('Ghost.');
    expect(linkTo('Ghost')).toBeUndefined();
    await click(linkDetails('Alpha topic'));
    expect(dialog()!.textContent).toContain('Alpha topic');
    expect(jumpToRow).not.toHaveBeenCalled();
    await click(dialog()!.querySelector('button[aria-label="Close"]'));
    await wait();
    await click(linkTo('Alpha topic'));
    expect(flashed()).toBe('e2');
    expect(dialog()).toBeNull();
    vi.mocked(jumpToRow).mockClear();
    expect(linkTo('Gamma topic').getAttribute('aria-disabled')).toBe('true');
    await click(linkTo('Gamma topic'));
    expect(jumpToRow).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(said(linkTo('Gamma topic').closest('.ds-topic-link')!).trim()).toBe('Not in this chat');
    await click(linkDetails('Gamma topic'));
    expect(dialog()!.textContent).toContain('Gamma topic');
  });
  it('are plain text in a department chat', async () => {
    await mount(links, '', { isCos: false, threadId: 'dept', tabStatus: 'open' });
    expect(body().querySelector('.ds-topic-link, button, [role="link"]')).toBeNull();
    expect(body().textContent).toContain('Gamma topic');
  });
  it('leave a streaming topic marker as plain text, and keep a streaming link inside a sentence', async () => {
    const live = () => $('.live-row .ds-markdown')!;
    await mount(chat, 'Before.\n\n[Alpha topic](coa:chapter/alpha)');
    expect(live().textContent).toContain('Alpha topic');
    expect(live().querySelector('.ds-topic-link, button, [role="link"]')).toBeNull();
    expect(live().querySelector('.stream-caret')).not.toBeNull();
    await act(async () => root!.render(createElement(ThreadView, props(chat, '[Alpha topic](coa:chapter/alpha)\n\nMore text'))));
    expect(live().querySelector('.ds-topic-link')).toBeNull();
    await act(async () => root!.render(createElement(ThreadView, props(chat, 'As in [Alpha topic](coa:chapter/alpha), yes'))));
    expect(live().querySelector('.ds-topic-link')).not.toBeNull();
  });
  it('leave the reason and the tooltips out of a selected passage', async () => {
    await mount(links);
    const range = document.createRange();
    // From the reply into the next node outside it, so the passage is read from the DOM.
    range.setStart(body(), 0);
    range.setEndAfter($('[data-entry-id="e8"]')!);
    document.getSelection()!.addRange(range);
    const text = readMessageSelection(host)!.text;
    expect(text).toContain('Gamma topic');
    expect(text).not.toContain('Not in this chat');
    expect(text).not.toContain('Go to chat');
  });
});

describe('keyboard', () => {
  const stops = () => all<HTMLElement>('.ds-tl-panel .ds-timeline button').filter((el) => el.tabIndex >= 0);
  const withPass = () => coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'done', mode: 'find' } }));
  const pass = () => $<HTMLButtonElement>('.ds-tl-panel__passes button')!;
  const lastRow = () => all<HTMLElement>('.ds-tl-panel .ds-timeline-topics__item--actions').pop()!;

  it('walks a row with Right and Left and goes from row to row with Up and Down, one Tab stop in the list', async () => {
    await mount();
    await open();
    const [first, second] = all<HTMLButtonElement>('.ds-tl-panel button[data-topic-id]');
    act(() => first.focus());
    const [details, go] = Array.from(first.closest('li')!.querySelectorAll<HTMLButtonElement>('.ds-timeline-topic-actions button'));
    key(first, 'ArrowRight');
    expect(active()).toBe(details);
    key(details, 'ArrowRight');
    expect(active()).toBe(go);
    key(go, 'ArrowRight');
    expect(active()).toBe(go);
    key(go, 'ArrowLeft');
    expect(active()).toBe(details);
    key(details, 'ArrowLeft');
    expect(active()).toBe(first);
    act(() => go.focus());
    key(go, 'ArrowDown');
    expect(active().closest('.ds-timeline-topic-actions')).toBeNull();
    expect(active()).not.toBe(first);
    key(active(), 'ArrowUp');
    expect(active()).toBe(first);
    act(() => second.focus());
    expect(stops()).toEqual([second]);
  });
  it('never lands on an action button when coming up from under the list', async () => {
    withPass();
    await mount();
    await open();
    act(() => pass().focus());
    key(pass(), 'ArrowUp');
    expect(active().closest('.ds-timeline-topic-actions')).toBeNull();
    expect(active().closest('li')).toBe(lastRow());
  });
  it('leaves Tab from an action button to the browser while a Tab stop follows it', async () => {
    setWidth(960);
    withPass();
    await mount();
    await open();
    const action = lastRow().querySelector<HTMLButtonElement>('.ds-timeline-topic-actions button')!;
    act(() => action.focus());
    expect(key(action, 'Tab').defaultPrevented).toBe(false);
  });
  it('keeps Tab inside the floating panel from the single stop and from an action button, at both ends', async () => {
    setWidth(960);
    await mount();
    await open();
    const tabbable = () => all<HTMLElement>('.ds-tl-panel button, .ds-tl-panel input').filter((el) => el.tabIndex >= 0 && !el.closest('[inert], [hidden]'));
    const [first] = tabbable();
    const last = tabbable().pop()!;
    expect(last.closest('.ds-timeline')).not.toBeNull();
    act(() => last.focus());
    expect(key(active(), 'Tab').defaultPrevented).toBe(true);
    expect(active()).toBe(first);
    expect(key(first, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(active().tabIndex).toBe(0);
    expect(active().closest('.ds-timeline')).not.toBeNull();
    const action = lastRow().querySelectorAll<HTMLButtonElement>('.ds-timeline-topic-actions button')[1];
    act(() => action.focus());
    expect(key(action, 'Tab').defaultPrevented).toBe(true);
    expect(active()).toBe(first);
  });
});

describe('floating panel', () => {
  const press = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  it('stays open behind the details dialog, also on a press in it, and gives focus back to the details button', async () => {
    setWidth(960);
    await mount();
    await open();
    const button = detailsBtn('alpha');
    button.focus();
    await press(button);
    await click(button);
    expect(isOpen()).toBe(true);
    await press(dialog()!);
    await press(dialog()!.parentElement!);
    expect(isOpen()).toBe(true);
    await click(dialog()!.querySelector('button[aria-label="Close"]'));
    await wait();
    expect(isOpen()).toBe(true);
    expect(active()).toBe(button);
  });
  it('closes with the dialog on "Go to chat", and focus ends on the message', async () => {
    setWidth(960);
    await mount();
    await open();
    detailsBtn('alpha').focus();
    await click(detailsBtn('alpha'));
    goInDialog().focus();
    await click(goInDialog());
    await wait();
    expect(dialog()).toBeNull();
    expect(isOpen()).toBe(false);
    expect(active().closest('[data-entry-id]')?.getAttribute('data-entry-id')).toBe('e2');
  });
});
