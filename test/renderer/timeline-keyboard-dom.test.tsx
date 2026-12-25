// @vitest-environment jsdom
// The timeline keyboard: the Cmd/Ctrl+J shortcut (key and menu), focus in and out of the panel, arrow keys in the column and the panel, the floating
// panel's focus trap and Esc, and the ARIA names. Helpers follow timeline-dom.test.tsx.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo, type ThreadCard } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { resetOpenStates } from '../../src/renderer/timeline-logic';
import { requestTimelineToggle, TOGGLE_DEDUP_MS } from '../../src/renderer/timeline-shortcut';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i) });
const bot = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i) });

const TITLES: Record<string, string> = { alpha: 'Alpha topic', beta: 'Beta topic', gamma: 'Gamma topic' };
const card = (slug: string, extra: Partial<ThreadCard> = {}): ThreadCard => ({
  slug, title: TITLES[slug], schema: 'thread/2', theme: '', opened: '2026-01-05', updated: '2026-01-05', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 10, problems: [], ...extra,
});

const chat = [
  user('e1', 'An older question', 1),
  bot('e2', '[Alpha topic](coa:chapter/alpha)\n\nHello from alpha.', 2),
  user('e3', 'More about alpha', 3),
  bot('e6', '[Beta topic](coa:chapter/beta)\n\nWork on beta.', 6),
];

let ORG = 'o0';
let orgSeq = 0;
const noop = () => undefined;
let onSet: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
let slot: HTMLDivElement;
const props = (extra: Record<string, unknown> = {}) => ({
  orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries: chat, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: onSet,
  timelineSlot: slot, rightPanelOpen: false, ...extra,
});
const defaultCards = (): ThreadCard[] => [
  card('alpha', { line: 'Alpha is done.', lineAsOf: '2026-01-04' }),
  card('beta', { line: 'You are choosing the name.', lineAsOf: '2026-01-05', resumedFrom: 'alpha' }),
  card('gamma', { opened: '2025-12-20', updated: '2025-12-22' }),
];
const info = (over: Partial<ChaptersInfo> = {}): ChaptersInfo => ({ cards: defaultCards(), backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] }, ...over });

let host: HTMLDivElement;
let root: Root | null = null;
const coa = { getChapters: vi.fn(), onEvent: vi.fn(), resumeChapter: vi.fn(), send: vi.fn() };
const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-07T12:00:00'));
  ORG = `o${++orgSeq}`;
  resetOpenStates();
  onSet = vi.fn();
  host = document.createElement('div');
  slot = document.createElement('div');
  document.body.append(slot, host);
  setWidth(1440);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  coa.getChapters.mockReset().mockResolvedValue(info());
  coa.onEvent.mockReset().mockImplementation((_cb: (e: AppEvent) => void) => () => undefined);
  coa.resumeChapter.mockReset().mockResolvedValue({ ok: true });
  coa.send.mockReset().mockResolvedValue(undefined);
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
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mount = async (extra: Record<string, unknown> = {}) => {
  root = createRoot(host);
  await act(async () => root!.render(createElement(ThreadView, props(extra))));
  await act(async () => { await Promise.resolve(); });
};
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const expand = () => $<HTMLButtonElement>('button.ds-tl-rail__toggle')!;
const railEl = () => $('.ds-tl-rail')!;
const isOpen = () => expand().getAttribute('aria-expanded') === 'true';
const periodBtn = (name: string) => all<HTMLButtonElement>('.ds-timeline-period .ds-section-head__toggle').find((b) => b.textContent?.includes(name))!;
const topicBtn = (slug: string) => $<HTMLButtonElement>(`button[data-topic-id="${slug}"]`)!;

const composer = () => $<HTMLTextAreaElement>('textarea')!;
const search = () => $<HTMLInputElement>('.ds-tl-panel__search input')!;
const active = () => document.activeElement;
const setPlatform = (platform: string) => Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
const key = (target: Element, k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};
/** What the arrow keys visit, in order, as keys: "s" the search box, "p:<id>" a period button, otherwise the item's own data-fk. Items in a closed period are out. */
const keyOf = (el: HTMLElement): string | undefined =>
  el.matches('input[type="search"]') ? 's' : el.matches('.ds-section-head__toggle') ? 'p:' + el.closest('section')!.dataset.nodeId : el.dataset.fk;
const visibleEls = () => all<HTMLElement>('.ds-tl-panel button, .ds-tl-panel input').filter((el) => !el.closest('[inert], [hidden]') && keyOf(el) !== undefined);
const fks = () => visibleEls().map(keyOf);
const open = async (opener: HTMLElement = expand()) => {
  opener.focus();
  await click(opener);
};
afterEach(() => {
  delete (navigator as unknown as Record<string, unknown>).platform;
  vi.restoreAllMocks();
});

describe('the shortcut', () => {
  it('Cmd+J on macOS toggles from the composer and from inside the panel, and gives focus back to the composer', async () => {
    setPlatform('MacIntel');
    await mount();
    composer().focus();
    const ev = key(composer(), 'j', { metaKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(isOpen()).toBe(true);
    expect(active()).toBe(search());
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
    key(search(), 'j', { metaKey: true });
    expect(isOpen()).toBe(false);
    expect(active()).toBe(composer());
  });
  it('Ctrl+J elsewhere toggles from the composer and from inside the panel', async () => {
    setPlatform('Win32');
    await mount();
    composer().focus();
    key(composer(), 'j', { ctrlKey: true });
    expect(isOpen()).toBe(true);
    key(search(), 'J', { ctrlKey: true });
    expect(isOpen()).toBe(false);
  });
  it('ignores other chords: Cmd+J off macOS, Ctrl+J on macOS, Shift or Alt added, a held key', async () => {
    setPlatform('Win32');
    await mount();
    key(composer(), 'j', { metaKey: true });
    key(composer(), 'j', { ctrlKey: true, shiftKey: true });
    key(composer(), 'j', { ctrlKey: true, altKey: true });
    key(composer(), 'j', { ctrlKey: true, repeat: true });
    key(composer(), 'k', { ctrlKey: true });
    expect(isOpen()).toBe(false);
    setPlatform('MacIntel');
    key(composer(), 'j', { ctrlKey: true });
    expect(isOpen()).toBe(false);
  });
  it('toggles on the menu event', async () => {
    await mount();
    expect(requestTimelineToggle('menu')).toBe(true);
    await act(async () => { await Promise.resolve(); });
    expect(isOpen()).toBe(true);
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
    expect(requestTimelineToggle('menu')).toBe(true);
    await act(async () => { await Promise.resolve(); });
    expect(isOpen()).toBe(false);
  });
  it('counts the key and the menu event of one press as one toggle', async () => {
    setPlatform('MacIntel');
    await mount();
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000);
    act(() => { requestTimelineToggle('menu'); });
    key(composer(), 'j', { metaKey: true });
    expect(isOpen()).toBe(true);
    now.mockReturnValue(5000 + TOGGLE_DEDUP_MS + 1);
    key(composer(), 'j', { metaKey: true });
    expect(isOpen()).toBe(false);
    now.mockReturnValue(5000 + 2 * TOGGLE_DEDUP_MS + 2);
    key(composer(), 'j', { metaKey: true });
    expect(isOpen()).toBe(true);
    now.mockReturnValue(5000 + 2 * TOGGLE_DEDUP_MS + 5);
    act(() => { requestTimelineToggle('menu'); });
    expect(isOpen()).toBe(true);
  });
  it('does nothing while a modal dialog is open, and leaves the key alone', async () => {
    setPlatform('MacIntel');
    await mount();
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    const ev = key(composer(), 'j', { metaKey: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(requestTimelineToggle('menu')).toBe(false);
    expect(isOpen()).toBe(false);
    const native = document.createElement('dialog');
    native.setAttribute('open', '');
    modal.remove();
    document.body.append(native);
    expect(key(composer(), 'j', { metaKey: true }).defaultPrevented).toBe(false);
    expect(isOpen()).toBe(false);
    native.remove();
    expect(key(composer(), 'j', { metaKey: true }).defaultPrevented).toBe(true);
    expect(isOpen()).toBe(true);
  });
  it('does nothing in a department chat (no chat has a timeline to toggle)', async () => {
    await mount({ isCos: false, threadId: 'dept', tabStatus: 'open' });
    expect(requestTimelineToggle('menu')).toBe(false);
    setPlatform('MacIntel');
    const ev = key(document.body, 'j', { metaKey: true });
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('focus', () => {
  it('goes to the search box when the panel opens, by the expand button and by a period button', async () => {
    await mount();
    await open();
    expect(active()).toBe(search());
    await click(expand());
    await open(all<HTMLButtonElement>('.ds-tl-rail__period')[1]);
    expect(active()).toBe(search());
  });
  it('returns to the expand button on Esc and on the collapse button', async () => {
    await mount();
    await open();
    key(search(), 'Escape');
    expect(isOpen()).toBe(false);
    expect(active()).toBe(expand());
    await open();
    await click(expand());
    expect(active()).toBe(expand());
  });
  it('returns to the column button that opened the panel', async () => {
    await mount();
    const btn = all<HTMLButtonElement>('.ds-tl-rail__period')[1];
    await open(btn);
    key(periodBtn('December'), 'Escape');
    expect(isOpen()).toBe(false);
    expect(active()).toBe(btn);
  });
  it('returns to the composer when the shortcut opened it, and to the expand button when the opener is gone', async () => {
    setPlatform('MacIntel');
    await mount();
    composer().focus();
    key(composer(), 'j', { metaKey: true });
    key(search(), 'Escape');
    expect(active()).toBe(composer());
    const temp = document.createElement('button');
    document.body.append(temp);
    temp.focus();
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
    key(temp, 'j', { metaKey: true });
    expect(isOpen()).toBe(true);
    temp.remove();
    key(search(), 'Escape');
    expect(active()).toBe(expand());
  });
  it('is restored by its key when a render removes the focused "more" button', async () => {
    const many = Array.from({ length: 9 }, (_, i) => card(`d${i}`, { title: `Topic ${i}` }));
    coa.getChapters.mockResolvedValue(info({ cards: many }));
    await mount();
    await open();
    const more = $<HTMLButtonElement>('button[data-fk^="m:"]')!;
    expect(more).not.toBeNull();
    const before = fks().indexOf(more.dataset.fk);
    more.focus();
    await click(more);
    // The button leaves with an exit animation; the first topic it revealed takes the focus at once.
    expect(keyOf(active() as HTMLElement)).toMatch(/^t:/);
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect($('button[data-fk^="m:"]')).toBeNull();
    expect(active()).toBe(visibleEls()[before]);
    expect(keyOf(active() as HTMLElement)).toMatch(/^t:/);
  });
});

describe('arrow keys', () => {
  it('move between the expand button and the column buttons', async () => {
    await mount();
    const btns = all<HTMLButtonElement>('.ds-tl-rail__period');
    btns[0].focus();
    expect(key(btns[0], 'ArrowDown').defaultPrevented).toBe(true);
    expect(active()).toBe(btns[1]);
    key(btns[1], 'ArrowDown');
    expect(active()).toBe(btns[1]);
    key(btns[1], 'ArrowUp');
    expect(active()).toBe(btns[0]);
    key(btns[0], 'ArrowUp');
    expect(active()).toBe(expand());
    key(expand(), 'ArrowUp');
    expect(active()).toBe(expand());
    key(expand(), 'ArrowDown');
    expect(active()).toBe(btns[0]);
  });
  it('open the panel on a column button with Enter or Space (the native click) and put the cursor in the search box', async () => {
    await mount();
    const btn = all<HTMLButtonElement>('.ds-tl-rail__period')[1];
    btn.focus();
    await click(btn);
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
    expect(active()).toBe(search());
  });
  it('move through the visible items of the panel in order and skip the closed folds', async () => {
    await mount();
    await open();
    const visible = fks();
    expect(visible[0]).toBe('s');
    expect(visible).toContain('p:' + periodBtn('This week').closest('section')!.dataset.nodeId);
    expect(visible.some((k) => k?.startsWith('t:gamma'))).toBe(false);
    expect(visible.some((k) => k?.startsWith('r:'))).toBe(true);
    key(search(), 'ArrowDown');
    expect(keyOf(active() as HTMLElement)).toBe(visible[1]);
    for (let i = 2; i < visible.length; i++) key(active()!, 'ArrowDown');
    expect(keyOf(active() as HTMLElement)).toBe(visible[visible.length - 1]);
    expect(periodBtn('December')).toBe(active());
    key(active()!, 'ArrowDown');
    expect(active()).toBe(periodBtn('December'));
    for (let i = visible.length - 1; i > 0; i--) key(active()!, 'ArrowUp');
    expect(active()).toBe(search());
    key(search(), 'ArrowUp');
    expect(active()).toBe(search());
  });
  it('Right opens a closed period, Left closes an open one or moves to the parent period', async () => {
    await mount();
    await open();
    const dec = periodBtn('December');
    dec.focus();
    key(dec, 'ArrowRight');
    expect(dec.getAttribute('aria-expanded')).toBe('true');
    expect(fks()).toContain('t:gamma');
    const gamma = topicBtn('gamma');
    gamma.focus();
    key(gamma, 'ArrowLeft');
    expect(active()).toBe(dec);
    key(dec, 'ArrowLeft');
    expect(dec.getAttribute('aria-expanded')).toBe('false');
    expect(fks()).not.toContain('t:gamma');
    key(dec, 'ArrowLeft');
    expect(active()).toBe(dec);
  });
  it('Enter on a topic jumps; the arrow keys keep their job in the search box', async () => {
    await mount();
    await open();
    search().focus();
    expect(key(search(), 'ArrowLeft').defaultPrevented).toBe(false);
    expect(key(search(), 'ArrowRight').defaultPrevented).toBe(false);
    await click(topicBtn('alpha'));
    expect($('.row-wrap.flash')!.getAttribute('data-entry-id')).toBe('e2');
    expect(isOpen()).toBe(true);
  });
});

describe('the floating panel', () => {
  it('keeps Tab inside, wraps at both ends, and closes on Esc with focus back on the opener', async () => {
    setWidth(960);
    await mount();
    await open();
    const items = all<HTMLElement>('.ds-tl-panel button, .ds-tl-panel input').filter((el) => !el.closest('.ds-fold[data-open="false"]'));
    const first = items[0];
    const last = items[items.length - 1];
    last.focus();
    expect(key(last, 'Tab').defaultPrevented).toBe(true);
    expect(active()).toBe(first);
    expect(key(first, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(active()).toBe(last);
    // Focus on the page body (a press on an empty spot of the panel): Tab comes back in.
    (active() as HTMLElement).blur();
    key(document.body, 'Tab');
    expect(active()).toBe(first);
    key(document.body, 'Escape');
    expect(isOpen()).toBe(false);
    expect(active()).toBe(expand());
  });
  it('leaves Tab alone when focus is outside the panel (a dialog opened from it)', async () => {
    setWidth(960);
    await mount();
    await open();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(key(outside, 'Tab').defaultPrevented).toBe(false);
    expect(key(outside, 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(active()).toBe(outside);
    outside.remove();
  });
  it('does not trap Tab when docked', async () => {
    await mount();
    await open();
    const last = all<HTMLElement>('.ds-tl-panel button').filter((el) => !el.closest('.ds-fold[data-open="false"]')).pop()!;
    last.focus();
    expect(key(last, 'Tab').defaultPrevented).toBe(false);
  });
  it('leaves focus on the target row after a jump', async () => {
    setWidth(960);
    await mount();
    await open();
    await click(topicBtn('alpha'));
    expect(isOpen()).toBe(false);
    expect(active()).not.toBe(expand());
  });
});

describe('names for assistive tech', () => {
  it('names the controls, the open state and the shortcut for the platform', async () => {
    setPlatform('MacIntel');
    await mount();
    expect(expand().getAttribute('aria-keyshortcuts')).toBe('Meta+J');
    expect(expand().getAttribute('aria-label')).toBe('Open the timeline (⌘J)');
    await open();
    expect($('.ds-tl-panel__shortcut')!.textContent).toBe('⌘J');
    expect(all('.ds-timeline-period .ds-section-head__toggle').every((b) => b.getAttribute('aria-controls') && document.getElementById(b.getAttribute('aria-controls')!))).toBe(true);
    expect(all('.ds-timeline-period .ds-section-head__toggle').every((b) => b.hasAttribute('aria-expanded'))).toBe(true);
    expect(all('.tl-dock svg').every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(railEl().hasAttribute('inert')).toBe(false);
  });
  it('shows Ctrl+J elsewhere', async () => {
    setPlatform('Linux x86_64');
    await mount();
    expect(expand().getAttribute('aria-keyshortcuts')).toBe('Control+J');
    expect(expand().getAttribute('aria-label')).toBe('Open the timeline (Ctrl+J)');
    await open();
    expect($('.ds-tl-panel__shortcut')!.textContent).toBe('Ctrl+J');
  });
});
