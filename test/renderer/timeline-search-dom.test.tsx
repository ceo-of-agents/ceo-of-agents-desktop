// @vitest-environment jsdom
// The timeline search box and the column tooltip. Helpers follow timeline-dom.test.tsx.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo, type ThreadCard } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView, VIRTUAL_MIN_ROWS } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { resetOpenStates } from '../../src/renderer/timeline-logic';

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
let onSet: ReturnType<typeof vi.fn>;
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
const info = (over: Partial<ChaptersInfo> = {}): ChaptersInfo => ({ cards: defaultCards(), backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] }, chatLanguage: 'en', ...over });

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
const expand = () => $<HTMLButtonElement>('.tl-expand')!;
const isOpen = () => expand().getAttribute('aria-expanded') === 'true';
const periodBtn = (name: string) => all<HTMLButtonElement>('.tl-period').find((b) => b.textContent?.includes(name))!;


const typeIn = async (text: string, wait = 150) => {
  const input = $<HTMLInputElement>('.tl-search-input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, wait)); });
};
const hits = () => all<HTMLButtonElement>('.tl-hit');
const status = () => $('.tl-status')!.textContent;
const withThread = (entries: ThreadEntry[]) => ({ thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo });

describe('search', () => {
  it('finds a message without accents or case, and reports the count', async () => {
    const entries = [...chat, user('e7', 'Perché non funziona?', 7)];
    await mount(withThread(entries));
    await click(expand());
    await typeIn('PERCHE');
    expect(status()).toBe('1 topic found');
    expect(hits()).toHaveLength(1);
    expect(hits()[0].querySelector('mark')!.textContent).toBe('Perché');
    expect(hits()[0].querySelector('.tl-snip strong')!.textContent).toBe('You:');
  });
  it('waits for the pause before searching and ignores spaces only', async () => {
    await mount();
    await click(expand());
    await typeIn('alpha', 0);
    expect(hits()).toHaveLength(0);
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(hits().length).toBeGreaterThan(0);
    await typeIn('   ');
    expect(hits()).toHaveLength(0);
    expect($('.tl-tree')).not.toBeNull();
  });
  it('finds a message that is not rendered in the virtual window', async () => {
    const filler = Array.from({ length: VIRTUAL_MIN_ROWS + 40 }, (_, i) => (i % 2 ? bot(`f${i}`, `Filler ${i}`, 10 + i) : user(`f${i}`, `Filler ${i}`, 10 + i)));
    const entries = [chat[0], chat[1], user('e3', 'A rare zebra remark', 3), ...filler.map((e) => e), chat[3]];
    await mount(withThread(entries));
    expect(document.body.textContent).not.toContain('rare zebra');
    await click(expand());
    await typeIn('zebra');
    expect(hits()).toHaveLength(1);
    expect(hits()[0].textContent).toContain('rare zebra');
    // jsdom has no layout, so the list cannot scroll the target into its window: the click must still be accepted and keep the query.
    await click(hits()[0]);
    expect($<HTMLInputElement>('.tl-search-input')!.value).toBe('zebra');
  });
  it('shows 7 hits, then the rest on request; the empty state says what was searched', async () => {
    const cards = [...defaultCards(), ...Array.from({ length: 9 }, (_, i) => card('alpha', { slug: `n${i}`, title: `Needle ${i}`, line: 'a needle here' }))];
    coa.getChapters.mockResolvedValue(info({ cards }));
    await mount();
    await click(expand());
    await typeIn('needle');
    expect(status()).toBe('9 topics found');
    expect(hits()).toHaveLength(7);
    const more = $<HTMLButtonElement>('.tl-more')!;
    expect(more.textContent).toBe('Show 2 more topics');
    await click(more);
    expect(hits()).toHaveLength(9);
    expect($('.tl-more')).toBeNull();
    await typeIn('zzz');
    expect(hits()).toHaveLength(0);
    expect(status()).toBe('No topic mentions “zzz”. Try another word.');
  });
  it('jumps to the matched message and keeps the query; the clear button restores the tree and its open rows', async () => {
    await mount();
    await click(expand());
    await click(periodBtn('December'));
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
    expect($('.tl-search-clear')).toBeNull();
    await typeIn('more about');
    expect($('.tl-tree')).toBeNull();
    await click(hits()[0]);
    expect($('.row-wrap.flash')!.getAttribute('data-entry-id')).toBe('e3');
    expect($<HTMLInputElement>('.tl-search-input')!.value).toBe('more about');
    expect(hits()).toHaveLength(1);
    expect(isOpen()).toBe(true);
    await click($('.tl-search-clear'));
    expect($<HTMLInputElement>('.tl-search-input')!.value).toBe('');
    expect($('.tl-search-clear')).toBeNull();
    expect(document.activeElement).toBe($('.tl-search-input'));
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
  });
  it('opens the card for a topic with no messages here, and a floating panel closes after a jump but keeps the query', async () => {
    setWidth(960);
    await mount();
    await click(expand());
    await typeIn('gamma');
    await click(hits()[0]);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Gamma topic');
    await typeIn('hello from');
    await click(hits()[0]);
    expect(isOpen()).toBe(false);
    expect($<HTMLInputElement>('.tl-search-input')!.value).toBe('hello from');
  });
  it('puts the cursor in the search box when a click opens the panel', async () => {
    await mount();
    await click(expand());
    expect(document.activeElement).toBe($('.tl-search-input'));
  });
});

describe('column tooltip', () => {
  const btn = () => all<HTMLButtonElement>('.tl-rail-btn')[0];
  const focus = (el: HTMLElement) => act(async () => { el.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); el.focus(); });
  it('shows at once on keyboard focus with name, summary and count', async () => {
    await mount();
    await focus(btn());
    const tip = $('[role="tooltip"]')!;
    expect(tip.querySelector('.tl-tip-name')!.textContent).toBe('This week');
    expect(tip.querySelector('.tl-tip-sum')!.textContent).toContain('You followed');
    expect(tip.querySelector('.tl-tip-meta')!.textContent).toMatch(/2 topics/);
    expect(btn().getAttribute('aria-describedby')).toBe(tip.id);
    await act(async () => btn().blur());
    expect($('[role="tooltip"]')).toBeNull();
    expect(btn().getAttribute('aria-describedby')).toBeNull();
  });
  it('does not show on a mouse focus, nor when focus returns to the button after the panel closes', async () => {
    await mount();
    const real = HTMLElement.prototype.matches;
    let visible = false;
    vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, sel: string) {
      return sel === ':focus-visible' ? visible : real.call(this, sel);
    });
    await focus(btn());
    expect($('[role="tooltip"]')).toBeNull();
    await act(async () => btn().blur());
    visible = true;
    await act(async () => {
      btn().click();
    });
    expect(isOpen()).toBe(true);
    await click($('.tl-head .icon-btn'));
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(btn());
    expect($('[role="tooltip"]')).toBeNull();
    await act(async () => btn().blur());
    await focus(btn());
    expect($('[role="tooltip"]')).not.toBeNull();
  });
  it('shows on hover only after 300 ms, and hides on leave', async () => {
    await mount();
    await act(async () => { btn().dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect($('[role="tooltip"]')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
    expect($('[role="tooltip"]')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect($('[role="tooltip"]')).not.toBeNull();
    await act(async () => { btn().dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); });
    expect($('[role="tooltip"]')).toBeNull();
  });
  it('is not shown while the panel is open', async () => {
    await mount();
    await focus(btn());
    expect($('[role="tooltip"]')).not.toBeNull();
    await click(btn());
    expect(isOpen()).toBe(true);
    expect($('[role="tooltip"]')).toBeNull();
  });
});
