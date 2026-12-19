// @vitest-environment jsdom
// The two passes over an already backfilled chat (redo the topics, write the missing lines): the quiet buttons under the timeline tree show only under their
// conditions, a click shows the estimate for that mode and starts nothing, and Start runs the pass. jsdom has no layout: sizes are fixed like in chapters-dom.test.tsx.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type BackfillChapter, type ChaptersInfo } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { backfillPasses } from '../../src/renderer/chapter-logic';
import { draftText } from '../../src/renderer/draft-text';
import { resetOpenStates } from '../../src/renderer/timeline-logic';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i) });
const bot = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i) });
const chat = [user('e1', 'An older question', 1), bot('e2', 'An older answer', 2), user('e3', 'Another one', 3), bot('e4', '[Beta topic](coa:chapter/beta)\n\nWork on beta.', 4)];
const old = (slug: string, line?: string): BackfillChapter => ({ slug, title: `Old ${slug}`, startEntryId: 'e1', source: 'backfill', ...(line ? { line, lineAsOf: '2026-01-05' } : {}) });

let ORG = 'o0';
let orgSeq = 0;
const noop = () => undefined;
let slot: HTMLDivElement;
let host: HTMLDivElement;
let root: Root | null = null;
const props = () => ({
  orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries: chat, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: onSet, timelineSlot: slot, rightPanelOpen: false,
});
const info = (over: Partial<ChaptersInfo> = {}): ChaptersInfo => ({ cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: true, periods: { summaries: {}, problems: [] }, ...over });
let onSet = vi.fn();
const coa = {
  getChapters: vi.fn(), onEvent: vi.fn(), resumeChapter: vi.fn(), send: vi.fn(),
  estimateChapterBackfill: vi.fn(), startChapterBackfill: vi.fn(), pauseChapterBackfill: vi.fn(), dismissChapterBackfill: vi.fn(),
};

beforeEach(() => {
  onSet = vi.fn();
  ORG = `o${++orgSeq}`;
  resetOpenStates();
  host = document.createElement('div');
  slot = document.createElement('div');
  document.body.append(slot, host);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  coa.getChapters.mockReset().mockResolvedValue(info());
  coa.onEvent.mockReset().mockImplementation((_cb: (e: AppEvent) => void) => () => undefined);
  coa.resumeChapter.mockReset().mockResolvedValue({ ok: true });
  coa.send.mockReset().mockResolvedValue(undefined);
  coa.estimateChapterBackfill.mockReset().mockResolvedValue({ ok: true, estimate: { cap: '30d', entries: 12, chars: 500, inputTokens: 2000, outputTokens: 400, calls: 2, model: 'haiku', from: at(1), to: at(4) } });
  coa.startChapterBackfill.mockReset().mockResolvedValue({ ok: true, status: { ...EMPTY_BACKFILL, status: 'running' } });
  coa.pauseChapterBackfill.mockReset().mockResolvedValue(null);
  coa.dismissChapterBackfill.mockReset().mockResolvedValue(undefined);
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
});

const mount = async (over: Partial<ChaptersInfo>, open = true) => {
  coa.getChapters.mockResolvedValue(info(over));
  if (root) act(() => root!.unmount());
  host.replaceChildren();
  root = createRoot(host);
  await act(async () => root!.render(createElement(ThreadView, props())));
  await act(async () => { await Promise.resolve(); });
  // The panel is drawn only while it is open: the passes live in it.
  if (open) await act(async () => void document.querySelector<HTMLButtonElement>('button.ds-tl-rail__toggle')!.click());
};
const passes = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.ds-tl-pass')).map((b) => b.textContent);
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const flush = () => act(async () => { await Promise.resolve(); });
const pass = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('.ds-tl-pass')).find((b) => b.textContent === label)!;
const dialog = () => document.querySelector('[role="dialog"]');
const startBtn = () => Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Start') as HTMLButtonElement;
const done = { ...EMPTY_BACKFILL, status: 'done' as const };

describe('backfillPasses', () => {
  it('offers redo for backfilled chapters or a finished first run, lines for a chapter with no line, and nothing during or after a half run', () => {
    expect(backfillPasses(null)).toEqual([]);
    expect(backfillPasses(info())).toEqual([]);
    expect(backfillPasses(info({ backfillChapters: [old('a', 'Line.')] }))).toEqual(['redo']);
    expect(backfillPasses(info({ backfill: done }))).toEqual(['redo']);
    expect(backfillPasses(info({ backfill: { ...done, mode: 'redo' }, backfillChapters: [old('a', 'Line.')] }))).toEqual([]);
    expect(backfillPasses(info({ backfill: { ...done, mode: 'redo' }, backfillChapters: [old('a')] }))).toEqual(['lines']);
    expect(backfillPasses(info({ backfillChapters: [old('a')] }))).toEqual(['redo', 'lines']);
    expect(backfillPasses(info({ backfill: { ...EMPTY_BACKFILL, status: 'running' }, backfillChapters: [old('a')] }))).toEqual([]);
    expect(backfillPasses(info({ backfill: { ...EMPTY_BACKFILL, status: 'paused' }, backfillChapters: [old('a')] }))).toEqual([]);
    expect(backfillPasses(info({ backfill: { ...EMPTY_BACKFILL, status: 'failed' }, backfillChapters: [old('a')] }))).toEqual([]);
    expect(backfillPasses(info({ notReady: 'updateOrg', backfillChapters: [old('a')] }))).toEqual([]);
  });
});

describe('the passes under the timeline', () => {
  it('show only under their conditions', async () => {
    await mount({});
    expect(passes()).toEqual([]);
    await mount({ backfillChapters: [old('a', 'Line.')] });
    expect(passes()).toEqual(['Redo topics with the new rules']);
  });

  it('show both, and "Write missing lines" alone after a finished redo', async () => {
    await mount({ backfillChapters: [old('a'), old('b', 'Line.')] });
    expect(passes()).toEqual(['Redo topics with the new rules', 'Write missing lines']);
    await mount({ backfill: { ...done, mode: 'redo' }, backfillChapters: [old('a')] });
    expect(passes()).toEqual(['Write missing lines']);
  });

  it('redo: a click shows the estimate for redo and starts nothing; Start runs redo', async () => {
    await mount({ backfillChapters: [old('a', 'Line.')], backfill: done });
    expect(coa.estimateChapterBackfill).not.toHaveBeenCalled();
    await click(pass('Redo topics with the new rules'));
    await flush();
    expect(coa.estimateChapterBackfill).toHaveBeenCalledWith(ORG, '30d', 'redo');
    expect(dialog()?.textContent).toContain('Redo topics with the new rules');
    expect(dialog()?.textContent).toContain('12 messages in 2 calls with haiku');
    expect(coa.startChapterBackfill).not.toHaveBeenCalled();
    await click(startBtn());
    await flush();
    expect(coa.startChapterBackfill).toHaveBeenCalledWith(ORG, '30d', 'redo');
    expect(coa.startChapterBackfill).toHaveBeenCalledTimes(1);
  });

  it('a floating panel gets out of the way of the dialog without saving the closed state; a docked one stays', async () => {
    const expandBtn = () => document.querySelector<HTMLButtonElement>('button.ds-tl-rail__toggle')!;
    const wide = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 960 });
    await mount({ backfillChapters: [old('a', 'Line.')], backfill: done }, false);
    await click(expandBtn());
    onSet.mockClear();
    await click(pass('Redo topics with the new rules'));
    await flush();
    expect(expandBtn().getAttribute('aria-expanded')).toBe('false');
    expect(onSet).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    await mount({ backfillChapters: [old('a', 'Line.')], backfill: done }, false);
    await click(expandBtn());
    await click(pass('Redo topics with the new rules'));
    await flush();
    expect(expandBtn().getAttribute('aria-expanded')).toBe('true');
    expect(dialog()).not.toBeNull();
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: wide });
  });

  it('lines: a click shows the estimate for lines (no range to pick) and starts nothing; Start runs lines', async () => {
    await mount({ backfillChapters: [old('a')] });
    await click(pass('Write missing lines'));
    await flush();
    expect(coa.estimateChapterBackfill).toHaveBeenCalledWith(ORG, '30d', 'lines');
    expect(dialog()?.querySelector('input[type="radio"]')).toBeNull();
    expect(coa.startChapterBackfill).not.toHaveBeenCalled();
    await click(startBtn());
    await flush();
    expect(coa.startChapterBackfill).toHaveBeenCalledWith(ORG, '30d', 'lines');
  });

  it('are not offered while a run is going or waits to continue', async () => {
    await mount({ backfillChapters: [old('a')], backfill: { ...EMPTY_BACKFILL, status: 'running', mode: 'lines' } });
    expect(passes()).toEqual([]);
    await mount({ backfillChapters: [old('a')], backfill: { ...EMPTY_BACKFILL, status: 'paused' } });
    expect(passes()).toEqual([]);
  });
});
