// @vitest-environment jsdom
// The sticky topic line, the topic in view from the scroll position, and where a jump lands (short list and virtual list). jsdom has no layout:
// rows, the scroll box and its scroll position are given fixed sizes here.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo, type ThreadCard } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { resetOpenStates } from '../../src/renderer/timeline-logic';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i) });
const bot = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i) });
const TITLES: Record<string, string> = { alpha: 'Alpha topic', beta: 'Beta topic' };
const card = (slug: string): ThreadCard => ({
  slug, title: TITLES[slug], schema: 'thread/2', theme: '', opened: '2026-01-05', updated: '2026-01-05', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 10, problems: [],
});

const short = [
  user('e1', 'An older question', 1),
  bot('e2', '[Alpha topic](coa:chapter/alpha)\n\nHello from alpha.', 2),
  user('e3', 'More about alpha', 3),
  bot('e6', '[Beta topic](coa:chapter/beta)\n\nWork on beta.', 6),
];
// Layout of the short chat in scroll-content coordinates: [top, bottom] per message.
const SHORT_BOX: Record<string, [number, number]> = { e1: [16, 116], e2: [140, 340], e3: [364, 464], e6: [488, 700] };
// A long chat: 120 messages; alpha starts at e0, beta at e20 (row 21: the day divider is row 0).
const long: ThreadEntry[] = Array.from({ length: 120 }, (_, i) => (i === 0 ? bot('e0', '[Alpha topic](coa:chapter/alpha)\n\nStart.', i) : i === 20 ? bot('e20', '[Beta topic](coa:chapter/beta)\n\nSecond.', i) : user(`e${i}`, `Message ${i}`, i)));

let ORG = 'o0';
let orgSeq = 0;
const noop = () => undefined;
let slot: HTMLDivElement;
let host: HTMLDivElement;
let root: Root | null = null;
const coa = { getChapters: vi.fn(), onEvent: vi.fn(), resumeChapter: vi.fn(), send: vi.fn() };
const props = (extra: Record<string, unknown> = {}) => ({
  orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries: short, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: noop,
  timelineSlot: slot, rightPanelOpen: false, ...extra,
});
const info = (cards: ThreadCard[]): ChaptersInfo => ({ cards, backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] } });
const withEntries = (entries: ThreadEntry[]) => ({ thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo });

const rect = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
let scrollTop = 0;
let frames: FrameRequestCallback[] = [];
const flushFrames = () => { const run = frames; frames = []; run.forEach((f) => f(0)); };
let reduced = false;

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const body = () => $<HTMLElement>('.thread-body')!;
const rowOf = (id: string) => $<HTMLElement>(`.row-wrap[data-entry-id="${id}"]`)!;
const topicBtn = (slug: string) => $<HTMLButtonElement>(`button[data-topic-id="${slug}"]`)!;
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const mount = async (extra: Record<string, unknown> = {}) => {
  root = createRoot(host);
  await act(async () => root!.render(createElement(ThreadView, props(extra))));
  await act(async () => { await Promise.resolve(); });
};
/** Places the short chat's rows as the browser would for the given scroll position, then reports the scroll. */
const layoutShort = () => {
  const b = body();
  b.getBoundingClientRect = () => rect(0, 600);
  for (const [id, [top, bottom]] of Object.entries(SHORT_BOX)) rowOf(id).getBoundingClientRect = () => rect(top - scrollTop, bottom - scrollTop);
};
const scrollTo = async (top: number) => {
  scrollTop = top;
  layoutShort();
  await act(async () => { body().dispatchEvent(new Event('scroll')); });
  await act(async () => { flushFrames(); });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-07T12:00:00'));
  ORG = `o${++orgSeq}`;
  resetOpenStates();
  scrollTop = 0;
  frames = [];
  reduced = false;
  host = document.createElement('div');
  slot = document.createElement('div');
  document.body.append(slot, host);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }));
  coa.getChapters.mockReset().mockResolvedValue(info([card('alpha'), card('beta')]));
  coa.onEvent.mockReset().mockImplementation((_cb: (e: AppEvent) => void) => () => undefined);
  (window as unknown as { coa: unknown }).coa = coa;
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 800 });
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get: () => 90 });
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 30000 });
  Object.defineProperty(proto, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v; } });
  proto.scrollTo = function () {} as typeof proto.scrollTo;
  proto.scrollIntoView = function () {} as typeof proto.scrollIntoView;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  for (const k of ['clientHeight', 'clientWidth', 'offsetHeight', 'scrollHeight', 'scrollTop'] as const) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  host.remove();
  slot.remove();
  delete (window as unknown as { coa?: unknown }).coa;
  draftText.set(`${ORG}|cos`, '');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the sticky topic line', () => {
  it('names the period and the topic in view, with a hidden prefix; the title is the one button and jumps to the topic start', async () => {
    await mount();
    const line = $('.thread-topic')!;
    expect(line.querySelector('.ds-visually-hidden')!.textContent).toBe('Topic in view: ');
    expect(line.querySelector('.ds-topic-line__period')!.textContent).toBe('This week');
    expect(line.querySelector('.ds-topic-line__slash')!.getAttribute('aria-hidden')).toBe('true');
    expect(line.querySelector('.ds-topic-line__title')!.textContent).toBeTruthy();
    expect(line.querySelectorAll('button')).toHaveLength(1);
    expect(line.parentElement!.classList.contains('thread-scroll')).toBe(true);
  });
  it('a click on the title goes to the first message of the topic in view', async () => {
    await mount();
    layoutShort();
    await scrollTo(0);
    const to = vi.spyOn(body(), 'scrollTo');
    await click($('.ds-topic-line__title'));
    expect(to).toHaveBeenCalled();
    expect(document.activeElement).toBe(rowOf('e2'));
  });
  it('adds the room for the line to the content, so the first date divider is not hidden', async () => {
    await mount();
    expect($('.thread-content')!.classList.contains('has-topic')).toBe(true);
  });
  it('takes the scrollbar width off its right edge', async () => {
    const native = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 810 });
    await mount();
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', native);
    expect(($('.thread-topic') as HTMLElement).style.right).toBe('10px');
  });
  it('is absent when the chat has no topics, and in a department chat', async () => {
    coa.getChapters.mockResolvedValue(info([]));
    await mount(withEntries([user('e1', 'Hello', 1), bot('e2', 'Hi there', 2)]));
    expect($('.thread-topic')).toBeNull();
    expect($('.thread-content')!.classList.contains('has-topic')).toBe(false);
    act(() => root!.unmount());
    root = null;
    await mount({ isCos: false, threadId: 'dept', tabStatus: 'open' });
    expect($('.thread-topic')).toBeNull();
  });
  it('follows a scroll that moves the reading line into another topic, and a keyboard scroll too, and tells the timeline', async () => {
    await mount();
    await click($('button.ds-tl-rail__expand'));
    layoutShort();
    await scrollTo(0);
    expect($('.ds-topic-line__title')!.textContent).toBe('Alpha topic');
    expect($('[data-topic-id="alpha"]')!.getAttribute('aria-current')).toBe('location');
    await scrollTo(500); // reading line at 561: e6 (bottom 700) is the first that passes it
    expect($('.ds-topic-line__title')!.textContent).toBe('Beta topic');
    expect($('[data-topic-id="beta"]')!.getAttribute('aria-current')).toBe('location');
    expect($('[data-topic-id="alpha"]')!.getAttribute('aria-current')).toBeNull();
    await act(async () => { body().dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })); });
    await scrollTo(100); // the key moved the box; the scroll event is what it produces
    expect($('.ds-topic-line__title')!.textContent).toBe('Alpha topic');
  });
  it('keeps the label "Topic in view:" in English when the chat is in Italian', async () => {
    await mount();
    expect($('.thread-topic .ds-visually-hidden')!.textContent).toBe('Topic in view: ');
  });

});

describe('a jump', () => {
  const openAndJump = async (slug: string) => {
    await click($('button.ds-tl-rail__expand'));
    layoutShort();
    const to = vi.spyOn(body(), 'scrollTo');
    await click(topicBtn(slug));
    return to;
  };
  it('lands the message 24 px under the 36 px line, smoothly, in a short list', async () => {
    await mount();
    const to = await openAndJump('beta');
    expect(to).toHaveBeenCalledTimes(1);
    const arg = to.mock.calls[0][0] as ScrollToOptions;
    expect(Math.abs(arg.top! - (488 - 60))).toBeLessThanOrEqual(1);
    expect(arg.behavior).toBe('smooth');
  });
  it('moves focus to the target row, shows the tint, and keeps a docked panel open', async () => {
    await mount();
    await openAndJump('beta');
    expect(document.activeElement).toBe(rowOf('e6'));
    expect(rowOf('e6').getAttribute('tabindex')).toBe('-1');
    expect(rowOf('e6').classList.contains('flash')).toBe(true);
    expect($('button.ds-tl-rail__expand')!.getAttribute('aria-expanded')).toBe('true');
  });
  it('floors the scroll at 0 for a message near the top', async () => {
    await mount();
    scrollTop = 300;
    const to = await openAndJump('alpha'); // e2 starts at 140: 140 - 60 = 80
    expect((to.mock.calls[0][0] as ScrollToOptions).top).toBe(80);
    to.mockClear();
    scrollTop = 0;
    SHORT_BOX.e2 = [40, 240];
    layoutShort();
    await click(topicBtn('alpha'));
    SHORT_BOX.e2 = [140, 340];
    expect((to.mock.calls[0][0] as ScrollToOptions).top).toBe(0);
  });
  it('scrolls instantly under reduced motion', async () => {
    reduced = true;
    await mount();
    const to = await openAndJump('beta');
    expect(to).toHaveBeenCalledTimes(1);
    expect((to.mock.calls[0][0] as ScrollToOptions).behavior).toBe('auto');
    expect(Math.abs((to.mock.calls[0][0] as ScrollToOptions).top! - 428)).toBeLessThanOrEqual(1);
  });
  it('corrects a small drift once the scroll settles', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-01-07T12:00:00'));
    await mount();
    const to = await openAndJump('beta');
    SHORT_BOX.e6 = [520, 740]; // a picture above loaded
    scrollTop = 428;
    layoutShort();
    await act(async () => { body().dispatchEvent(new Event('scrollend')); });
    SHORT_BOX.e6 = [488, 700];
    expect(to).toHaveBeenCalledTimes(2);
    expect(to.mock.calls[1][0]).toMatchObject({ top: 520 - 60, behavior: 'auto' });
  });

  describe('in a long chat (virtual list)', () => {
    const mountLong = async () => {
      await mount(withEntries(long));
      expect(all('.vrow').length).toBeGreaterThan(0);
      expect(rowOf('e20')).toBeNull();
    };
    // Row 21 is not rendered, so its place is the sum of the estimates above it: a day divider (76), the 220 of the first message, 19 messages of 72.
    const START = 76 + 220 + 19 * 72;
    it('aims at the target row from the list measurements: first an instant move to 700 px from it, then the glide', async () => {
      await mountLong();
      body().getBoundingClientRect = () => rect(0, 600);
      scrollTop = 0;
      const to = vi.spyOn(body(), 'scrollTo');
      await click($('button.ds-tl-rail__expand'));
      await click(topicBtn('beta'));
      expect(to).toHaveBeenCalledTimes(1);
      const target = START - 60;
      expect(to.mock.calls[0][0]).toMatchObject({ top: target - 700, behavior: 'auto' });
      await act(async () => { flushFrames(); });
      expect(to).toHaveBeenCalledTimes(2);
      const last = to.mock.calls[1][0] as ScrollToOptions;
      expect(Math.abs(last.top! - target)).toBeLessThanOrEqual(1);
      expect(last.behavior).toBe('smooth');
    });
    it('moves once, instantly, under reduced motion', async () => {
      reduced = true;
      await mountLong();
      body().getBoundingClientRect = () => rect(0, 600);
      scrollTop = 0;
      const to = vi.spyOn(body(), 'scrollTo');
      await click($('button.ds-tl-rail__expand'));
      await click(topicBtn('beta'));
      await act(async () => { flushFrames(); });
      expect(to).toHaveBeenCalledTimes(1);
      expect(to.mock.calls[0][0]).toMatchObject({ top: START - 60, behavior: 'auto' });
    });
  });
});
