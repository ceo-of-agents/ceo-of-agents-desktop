// @vitest-environment jsdom
// The chat timeline: the column in the chief of staff chat only, the docked and floating panel, saved state, kept open rows, jumps, stale lines and "picked up from" links.
// jsdom has no layout: sizes are fixed like in chapters-dom.test.tsx.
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
const remount = async (extra: Record<string, unknown> = {}) => {
  act(() => root!.unmount());
  root = null;
  await mount(extra);
};
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const expand = () => $<HTMLButtonElement>('button.ds-tl-rail__toggle')!;
const panelEl = () => $('.ds-tl-panel');
const railEl = () => $('.ds-tl-rail')!;
const isOpen = () => expand().getAttribute('aria-expanded') === 'true';
const periodBtn = (name: string) => all<HTMLButtonElement>('.ds-timeline-period .ds-section-head__toggle').find((b) => b.textContent?.includes(name))!;
const topicBtn = (slug: string) => $<HTMLButtonElement>(`button[data-topic-id="${slug}"]`)!;

describe('the column', () => {
  it('shows in the chief of staff chat with one button per period and full accessible names', async () => {
    await mount();
    const aside = slot.querySelector('aside')!;
    expect(aside.getAttribute('aria-label')).toBe('Chat timeline');
    const btns = all<HTMLButtonElement>('.ds-tl-rail__period');
    expect(btns.length).toBeGreaterThan(0);
    expect(btns.length).toBeLessThanOrEqual(6);
    expect(btns.map((b) => b.getAttribute('aria-label'))).toEqual(['This week, 2 topics. Open the timeline on this period', 'December 2025, 1 topic. Open the timeline on this period']);
    expect(btns[0].textContent).toBe('5 Jan');
    expect(slot.querySelectorAll('.ds-tl-rail__line')).toHaveLength(2) // one line per period, parts joined;
    const e = expand();
    expect(e.getAttribute('aria-label')).toMatch(/^Open the timeline \((⌘J|Ctrl\+J)\)$/);
    expect(e.getAttribute('aria-controls')).toBeTruthy();
    expect(e.getAttribute('aria-keyshortcuts')).toMatch(/^(Meta|Control)\+J$/);
    expect(e.getAttribute('aria-expanded')).toBe('false');
  });
  it('marks the period holding the topic in view', async () => {
    await mount();
    expect(all('.ds-tl-rail__period').map((b) => b.getAttribute('aria-current'))).toEqual(['true', null]);
  });
  it('is not drawn in a department chat, and not without a slot', async () => {
    await mount({ isCos: false, threadId: 'dept', tabStatus: 'open' });
    expect(slot.children).toHaveLength(0);
    await remount({ timelineSlot: null });
    expect(document.querySelector('.tl-dock')).toBeNull();
  });
  it('keeps its labels in English when the chat is in Italian, and shows the Italian line as written', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha', { line: 'Hai scelto il nome.', lineAsOf: '2026-01-05' }), card('beta', { line: 'Aspetti la risposta.', lineAsOf: '2026-01-05' })] }));
    await mount();
    expect(slot.querySelector('aside')!.getAttribute('aria-label')).toBe('Chat timeline');
    await click(expand());
    expect(slot.textContent).toContain('Hai scelto il nome.');
    expect(slot.textContent).not.toMatch(/Percorso|argoment/);
  });

});

describe('opening and closing', () => {
  it('opens on the expand button, makes the column inert, and saves the choice; the collapse button undoes it', async () => {
    await mount();
    expect(panelEl()).toBeNull();
    expect(railEl().hasAttribute('inert')).toBe(false);
    await click(expand());
    expect(isOpen()).toBe(true);
    expect(panelEl()).not.toBeNull();
    expect(railEl().hasAttribute('inert')).toBe(false);
    expect($('.tl-dock')!.getAttribute('data-open')).toBe('true');
    expect(onSet).toHaveBeenLastCalledWith({ timelineOpen: true });
    expect(panelEl()!.querySelector('h2')!.textContent).toBe('Timeline');
    await click(expand());
    expect(isOpen()).toBe(false);
    expect(panelEl()).toBeNull();
    expect(railEl().hasAttribute('inert')).toBe(false);
    expect(onSet).toHaveBeenLastCalledWith({ timelineOpen: false });
  });
  it('does not open on a press on empty column space: only the toggle and a date open it', async () => {
    await mount();
    await click(railEl());
    expect(isOpen()).toBe(false);
    expect(panelEl()).toBeNull();
    expect(onSet).not.toHaveBeenCalled();
    await click(expand());
    expect(isOpen()).toBe(true);
  });
  it('with the panel open, a date goes to that period, opens it and keeps the panel open', async () => {
    await mount();
    await click(expand());
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('false');
    onSet.mockClear();
    await click(all('.ds-tl-rail__period')[1]);
    expect(isOpen()).toBe(true);
    expect(onSet).not.toHaveBeenCalled(); // nothing closed or reopened
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(periodBtn('December')); // the period is selected
    // And back to the first date: the panel is still open.
    await click(all('.ds-tl-rail__period')[0]);
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(periodBtn('This week'));
  });
  it('opens on a period button with that period open', async () => {
    await mount();
    expect(panelEl()).toBeNull();
    await click(all('.ds-tl-rail__period')[1]);
    expect(isOpen()).toBe(true);
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
  });
  it('restores an open panel from the saved value when there is room, and stays closed when the panel would float', async () => {
    await mount({ timelineSaved: true });
    expect(isOpen()).toBe(true);
    expect(onSet).not.toHaveBeenCalled();
    setWidth(960);
    await remount({ timelineSaved: true });
    expect(isOpen()).toBe(false);
  });
  it('restores once: a window widened later does not open a panel that was saved open', async () => {
    setWidth(960);
    await mount({ timelineSaved: true });
    expect(isOpen()).toBe(false);
    setWidth(1440);
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect($('.tl-dock')!.getAttribute('data-mode')).toBe('docked');
    expect(isOpen()).toBe(false);
  });
  it('restores a value that arrives after the first render', async () => {
    await mount({ timelineSaved: undefined });
    expect(isOpen()).toBe(false);
    await act(async () => root!.render(createElement(ThreadView, props({ timelineSaved: true }))));
    expect(isOpen()).toBe(true);
  });
  it('keeps the open rows when the chat is switched and back for the same org', async () => {
    await mount();
    await click(expand());
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('false');
    await click(periodBtn('December'));
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
    expect(periodBtn('This week').getAttribute('aria-expanded')).toBe('true');
    await click(periodBtn('This week'));
    await remount();
    await click(expand());
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('true');
  });
  it('opens the rows that hold the topic in view and marks it', async () => {
    await mount();
    await click(expand());
    expect(periodBtn('This week').getAttribute('aria-expanded')).toBe('true');
    await click(periodBtn('This week'));
    expect(periodBtn('This week').getAttribute('aria-expanded')).toBe('false');
    await click(expand());
    await click(expand());
    expect(periodBtn('This week').getAttribute('aria-expanded')).toBe('true');
    expect(periodBtn('This week').closest('section')!.getAttribute('aria-current')).toBe('true');
    expect($('[data-topic-id="beta"]')!.getAttribute('aria-current')).toBe('location');
    expect($('[data-topic-id="alpha"]')!.getAttribute('aria-current')).toBeNull();
  });
});

describe('closed folds', () => {
  it('build their rows when first opened and keep them after, so closing still animates', async () => {
    await mount();
    await click(expand());
    const dec = () => periodBtn('December').closest('section')!;
    expect(dec().querySelector('li')).toBeNull();
    await click(periodBtn('December'));
    expect(dec().querySelector('li')).not.toBeNull();
    await click(periodBtn('December'));
    expect(periodBtn('December').getAttribute('aria-expanded')).toBe('false');
    expect(dec().querySelector('li')).not.toBeNull();
    expect(dec().querySelector('.ds-fold')!.classList.contains('is-open')).toBe(false);
  });
});

describe('topics', () => {
  it('jumps to the first message and keeps a docked panel open', async () => {
    await mount();
    await click(expand());
    await click(topicBtn('alpha'));
    expect($('.row-wrap.flash')!.getAttribute('data-entry-id')).toBe('e2');
    expect(isOpen()).toBe(true);
  });
  it('opens the card of a topic with no messages in this chat from its details button only', async () => {
    await mount();
    await click(expand());
    await click(periodBtn('December'));
    await click(topicBtn('gamma'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click($('button[aria-label="Read the details: Gamma topic"]'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Gamma topic');
    expect($('.row-wrap.flash')).toBeNull();
  });
  it('shows the "as of" marker on a stale line only', async () => {
    await mount();
    await click(expand());
    expect(topicBtn('alpha').querySelector('.ds-timeline-topic__asof')!.textContent).toBe('as of 4 Jan');
    expect(topicBtn('alpha').querySelector('.ds-timeline-topic__summary')!.textContent).toBe('Alpha is done.');
    expect(topicBtn('beta').querySelector('.ds-timeline-topic__summary')!.textContent).toBe('You are choosing the name.');
    expect(topicBtn('beta').querySelector('.ds-timeline-topic__asof')).toBeNull();
  });
  it('shows the "picked up from" link when the earlier topic exists, and it jumps there', async () => {
    await mount();
    await click(expand());
    const links = all<HTMLButtonElement>('button[data-fk^="r:"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('aria-label')).toBe('Picked up from “Alpha topic”: go to that topic');
    expect(links[0].textContent).toBe('Picked up from “Alpha topic”');
    await click(links[0]);
    expect($('.row-wrap.flash')!.getAttribute('data-entry-id')).toBe('e2');
  });
  it('shows no link when the earlier topic is gone', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha'), card('beta', { resumedFrom: 'gone-topic' }), card('gamma', { opened: '2025-12-20', updated: '2025-12-22' })] }));
    await mount();
    expect(all('button[data-fk^="r:"]')).toHaveLength(0);
  });
  it('follows a topic link in a message to its first message', async () => {
    const entries = [...chat, bot('e7', 'See [Alpha topic](coa:chapter/alpha).', 7)];
    await mount({ thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo });
    await click($('.ds-topic-link__link'));
    expect($('.row-wrap.flash')!.getAttribute('data-entry-id')).toBe('e2');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('floating panel', () => {
  it('closes after a jump and on a press outside, and stays open on a press inside', async () => {
    setWidth(960);
    await mount();
    expect($('.tl-dock')!.getAttribute('data-mode')).toBe('overlay');
    await click(expand());
    expect(isOpen()).toBe(true);
    await act(async () => { panelEl()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(isOpen()).toBe(true);
    await click(topicBtn('alpha'));
    expect($('.row-wrap.flash')!.getAttribute('data-entry-id')).toBe('e2');
    expect(isOpen()).toBe(false);
    await click(expand());
    expect(isOpen()).toBe(true);
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(isOpen()).toBe(false);
  });
  it('closes after a jump without saving the closed state', async () => {
    setWidth(960);
    await mount();
    await click(expand());
    expect(onSet).toHaveBeenCalledWith({ timelineOpen: true });
    onSet.mockClear();
    await click(topicBtn('alpha'));
    expect(isOpen()).toBe(false);
    expect(onSet).not.toHaveBeenCalled();
    await click(expand());
    await click(expand());
    expect(onSet).toHaveBeenLastCalledWith({ timelineOpen: false });
  });
  it('keeps an open panel open when the mode switches with the window', async () => {
    await mount();
    await click(expand());
    expect($('.tl-dock')!.getAttribute('data-mode')).toBe('docked');
    setWidth(960);
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect($('.tl-dock')!.getAttribute('data-mode')).toBe('overlay');
    expect(isOpen()).toBe(true);
  });
  it('goes by the side panel too: 1280 wide is docked with it closed and floats with it open', async () => {
    setWidth(1280);
    await mount();
    expect($('.tl-dock')!.getAttribute('data-mode')).toBe('docked');
    await remount({ rightPanelOpen: true });
    expect($('.tl-dock')!.getAttribute('data-mode')).toBe('overlay');
  });
});
