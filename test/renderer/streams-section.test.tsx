// @vitest-environment jsdom
// The Streams section of the side panel: what it shows, the banner that works out the first streams, and its two dialogs.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidePanel } from '../../src/renderer/SidePanel';
import { StreamsSection, type StreamsSectionProps } from '../../src/renderer/StreamsSection';
import { bannerOf, sectionBody, streamDate, streamWaiting, rowName, rowDate } from '../../src/renderer/streams-logic';
import { EMPTY_STREAM_FIND, type StreamFind, type StreamsInfo } from '../../src/shared/streams';
import { heldOf } from './held';
import { infoOf, stream, streams, waitingItem } from './streams-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const none = new Set<string>();
const find = (patch: Partial<StreamFind>): StreamFind => ({ ...EMPTY_STREAM_FIND, ...patch });
const fresh = (patch: Partial<StreamsInfo> = {}) => infoOf([], patch);

describe('what the section shows', () => {
  it('offers the search only to an org that never had a stream, with enough topics, updated, open and not dismissed', () => {
    expect(bannerOf(fresh())).toBe('offer');
    expect(bannerOf(fresh({ topicCount: 4 }))).toBeNull();
    expect(bannerOf(fresh({ everOpened: true }))).toBeNull();
    expect(bannerOf(fresh({ dismissed: true }))).toBeNull();
    expect(bannerOf(fresh({ readOnly: true }))).toBeNull();
    expect(bannerOf(fresh({ state: 'hidden' }))).toBeNull();
    // A run under way stays, also once a stream was opened in chat.
    expect(bannerOf(infoOf(streams(1), { find: find({ status: 'running' }) }))).toBe('running');
  });
  it('is hidden, loading, unreadable, or rows and empty text', () => {
    expect(sectionBody(null, none, false, true).kind).toBe('loading');
    expect(sectionBody(null, none).kind).toBe('hidden');
    expect(sectionBody(fresh({ state: 'hidden' }), none).kind).toBe('hidden');
    expect(sectionBody(fresh({ state: 'unreadable' }), none).kind).toBe('unreadable');
    expect(sectionBody(infoOf(streams(1)), new Set(['s1']))).toMatchObject({ kind: 'content', rows: [], banner: null, empty: true });
  });
  it('dates rows with the year only outside the current one, and names a row', () => {
    const now = new Date('2026-12-29T12:00:00');
    expect(streamDate('2026-12-27', now)).toBe('27 Dec');
    expect(streamDate('2025-12-15', now)).toBe('15 Dec 2025');
    expect(rowName(stream('a', 'Second shop', '2026-12-22'))).toBe('Second shop, last event 22 December 2026, Where Second shop stands.');
    expect(rowName(stream('a', 'New oven', '2026-12-22', { line: null }))).toContain('No summary yet');
    expect(rowName(stream('a', 'Old', '2026-12-22', { unreadable: true }))).toContain('This stream could not be read.');
    expect(rowDate(stream('a', 'Second shop', '2026-12-27'), now)).toBe('Last event 27 Dec');
    expect(rowDate(stream('a', 'Second shop', '2025-12-27'), now)).toBe('Last event 27 Dec 2025');
    const quiet = stream('a', 'New oven', '2026-12-27', { lastEvent: null, opened: '2026-12-22' });
    expect(rowDate(quiet, now)).toBe('Opened 22 Dec');
    expect(rowName(quiet)).toBe('New oven, opened 22 December 2026, Where New oven stands.');
    const undated = { ...quiet, opened: null };
    expect(rowDate(undated, now)).toBe('');
    expect(rowName(undated)).toBe('New oven, Where New oven stands.');
  });
  it('lists the items of a stream that ask: urgent first, then by due date; an unknown slug means none', () => {
    const items = [
      waitingItem('A1', { stream: 'x', due: '2026-12-01' }),
      waitingItem('A2', { stream: 'x', urgency: 'high', due: '2027-01-01' }),
      waitingItem('A3', { stream: 'old' }),
      waitingItem('A4', { stream: 'x', action: 'wait' }),
      waitingItem('A5', { stream: 'unknown' }),
      waitingItem('A6'),
    ];
    expect(streamWaiting(items, { x: 'x', old: 'x' }, 'x').map((i) => i.code)).toEqual(['A2', 'A1', 'A3']);
    expect(streamWaiting(items, {}, 'x')).toEqual([]);
  });
  it('shows a listed item unless its marker names another known stream, once', () => {
    const items = [
      waitingItem('A1'),
      waitingItem('A2', { stream: 'unknown' }),
      waitingItem('A3', { stream: 'y' }),
      waitingItem('A4', { stream: 'x' }),
      waitingItem('A5', { stream: 'old' }),
    ];
    const codes = streamWaiting(items, { x: 'x', y: 'y', old: 'x' }, 'x', ['A1', 'A2', 'A3', 'A4', 'A9']).map((i) => i.code);
    expect(codes).toEqual(['A1', 'A2', 'A4', 'A5']);
  });
});

let host: HTMLDivElement;
let root: Root;
const api = {
  dismissStreamFind: vi.fn(async () => undefined),
  pauseStreamFind: vi.fn(async () => null),
  startStreamFind: vi.fn(async (..._a: unknown[]) => ({ ok: true, find: EMPTY_STREAM_FIND })),
  estimateStreamFind: vi.fn(async () => ({ ok: true, estimate: { topics: 1, calls: 1, inputTokens: 1200, outputTokens: 300, model: 'sonnet' } })),
  createStreams: vi.fn(async (_org: string, ids: string[]) => ({ created: ids, failed: [] as string[], existing: [] as string[] })),
};
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockClear());
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  (window as unknown as { coa: unknown }).coa = api;
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const onOpen = vi.fn();
const props = (info: StreamsInfo | null, extra: Partial<StreamsSectionProps> = {}): StreamsSectionProps => ({ orgId: 'o1', cosName: 'Ada', info, openSlug: null, closing: none, onOpen, onRefresh: async () => undefined, ...extra });
const render = (info: StreamsInfo | null, extra: Partial<StreamsSectionProps> = {}) => act(() => root.render(<StreamsSection {...props(info, extra)} open onToggle={() => undefined} />));
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[data-stream-row]')];
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
const click = (el: HTMLElement) => act(async () => { el.click(); });
const count = () => $('.streams .ds-section-head__count')?.textContent;

describe('the section', () => {
  it('sits between Waiting on you and Departments, and is absent when the org is not updated', () => {
    const panel = (info: StreamsInfo) => act(() => root.render(<SidePanel orgId="o1" cosName="Ada" waiting={[]} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} onAnswer={() => undefined} onChat={() => undefined} onOpenChart={() => undefined} held={heldOf('o1', [])} revealWaiting={0} streams={props(info)} />));
    const titles = () => [...document.querySelectorAll('.ds-section-head__title')].map((e) => e.textContent);
    panel(infoOf(streams(1)));
    expect(titles()).toEqual(['Waiting on you', 'Streams', 'Departments']);
    panel(fresh({ state: 'hidden' }));
    expect(titles()).toEqual(['Waiting on you', 'Departments']);
  });

  it('shows skeletons on the first read, the unreadable state with Try again, and the empty text', async () => {
    // An org without streams shows nothing at all while it is read, not even skeletons.
    render(null);
    expect($('.streams')).toBeNull();
    render(null, { hasStreams: true });
    expect($('.streams .ds-skeleton')).not.toBeNull();
    const onRefresh = vi.fn(async () => undefined);
    render(fresh({ state: 'unreadable' }), { onRefresh });
    expect($('.streams')!.textContent).toContain('Streams could not be read.');
    await click(button('Try again'));
    expect(onRefresh).toHaveBeenCalled();
    render(fresh({ topicCount: 2 }));
    expect($('.streams__empty')!.textContent).toBe('No streams yet. Ada suggests one when a subject keeps coming back.');
  });

  it('opens a stream from its row and marks the open one', async () => {
    render(infoOf(streams(2)), { openSlug: 's2' });
    expect(count()).toBe('2');
    expect(rows()[1].getAttribute('aria-current')).toBe('location');
    await click(rows()[0]);
    expect(onOpen).toHaveBeenLastCalledWith('s1');
  });

  it('shows five of many, and Show all focuses the sixth', async () => {
    render(infoOf(streams(8)));
    expect(rows()).toHaveLength(5);
    expect(count()).toBe('8');
    await click(button('Show all 8'));
    expect(rows()).toHaveLength(8);
    expect(document.activeElement).toBe(rows()[5]);
    await click(button('Show less'));
    expect(rows()).toHaveLength(5);
  });

  it('keeps the order while the pointer is over the list', async () => {
    const list = streams(2);
    render(infoOf(list));
    await act(async () => { $('.streams ul')!.dispatchEvent(new Event('pointerenter')); });
    render(infoOf([list[1], list[0]]));
    expect(rows().map((r) => r.dataset.streamRow)).toEqual(['s1', 's2']);
    await act(async () => { $('.streams ul')!.dispatchEvent(new Event('pointerleave')); });
    expect(rows().map((r) => r.dataset.streamRow)).toEqual(['s2', 's1']);
  });

  it('shows no count and no filled button with the banner; No thanks is one press and focuses the header', async () => {
    render(fresh());
    expect($('[data-banner="offer"]')!.textContent).toContain('Ada can work them out from your history.');
    expect(count()).toBeUndefined();
    expect($('.streams .ds-button--primary')).toBeNull();
    await click(button('No thanks'));
    expect(api.dismissStreamFind).toHaveBeenCalledWith('o1');
    expect($('[data-banner]')).toBeNull();
    expect($('.streams__empty')).not.toBeNull();
    expect(document.activeElement).toBe($('.streams .ds-section-head__toggle'));
  });

  it('has a text and buttons for every state of a run, and reads out failed, ready and nothing but not progress', async () => {
    const live = () => [...document.querySelectorAll('.sr-only[role="status"]')][0].textContent;
    render(fresh({ find: find({ status: 'running', done: 1, total: 4 }) }));
    expect($('[data-banner]')!.textContent).toContain('part 2 of 4');
    await click(button('Pause'));
    expect(api.pauseStreamFind).toHaveBeenCalled();
    render(fresh({ find: find({ status: 'running', done: 2, total: 4 }) }));
    expect(live()).toBe('');
    render(fresh({ find: find({ status: 'paused', done: 2, total: 4 }) }));
    await click(button('Continue'));
    expect(api.startStreamFind).toHaveBeenCalledWith('o1');
    render(fresh({ find: find({ status: 'failed', done: 2, total: 4, error: 'timeout' }) }));
    expect(live()).toContain('The search stopped at part 3 of 4');
    render(fresh({ find: find({ status: 'ready', suggestions: [{ id: 'a', title: 'A', line: 'a', facts: 1 }] }) }));
    expect(live()).toBe('1 stream suggested');
    expect($('.ds-dialog')).toBeNull();
    render(fresh({ find: find({ status: 'nothing' }) }));
    expect(live()).toContain('No lasting subjects found yet.');
    await click(button('Hide'));
    expect(api.dismissStreamFind).toHaveBeenCalled();
  });

  it('shows the part being worked on, never more than the parts there are', async () => {
    const banner = () => $('[data-banner]')!.textContent;
    render(fresh({ find: find({ status: 'running', done: 0, total: 1 }) }));
    expect(banner()).toContain('part 1 of 1');
    render(fresh({ find: find({ status: 'paused', done: 1, total: 1 }) }));
    expect(banner()).toContain('Paused at part 1 of 1');
  });

  it('keeps keyboard focus in the section when Pause and Continue change the buttons', async () => {
    const at = (status: StreamFind['status']) => fresh({ find: find({ status, done: 1, total: 4 }) });
    const press = async (name: string, next: StreamFind['status']) => {
      button(name).focus();
      await click(button(name));
      render(at(next));
      await wait();
      expect(document.activeElement).not.toBe(document.body);
      return document.activeElement!.textContent;
    };
    render(at('running'));
    expect(await press('Pause', 'paused')).toBe('Continue');
    expect(await press('Continue', 'running')).toBe('Pause');
  });

  it('asks for the estimate before anything, and starts only on Start', async () => {
    render(fresh());
    await click(button('Find my streams'));
    await wait();
    expect($('.ds-dialog')!.textContent).toContain('About 1 topic in 1 call with sonnet: roughly 1,200 tokens read');
    expect(api.startStreamFind).not.toHaveBeenCalled();
    await click(button('Start'));
    expect(api.startStreamFind).toHaveBeenCalledTimes(1);
  });
});

const suggestions = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, title: `Subject ${i}`, line: `Line ${i}`, facts: n - i }));
const ready = (n: number, patch: Partial<StreamFind> = {}) => fresh({ find: find({ status: 'ready', suggestions: suggestions(n), ...patch }) });
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.streams-choose input[type="checkbox"]')];
const primary = () => $<HTMLButtonElement>('.ds-dialog .ds-button--primary')!;

describe('choosing the streams', () => {
  const open = async (info: StreamsInfo) => {
    render(info);
    await click(button('Choose'));
  };
  it('starts with nothing ticked and the filled button disabled; more than thirty wait behind a button', async () => {
    await open(ready(34, { incomplete: true }));
    expect(boxes()).toHaveLength(30);
    expect(boxes().some((b) => b.checked)).toBe(false);
    expect(primary().textContent).toBe('Create streams');
    expect(primary().disabled).toBe(true);
    await click(button('Show 4 more'));
    expect(boxes()).toHaveLength(34);
    await click(button('Try again'));
    expect(api.startStreamFind).toHaveBeenCalledWith('o1', { retry: true });
  });

  it('says why a retry did not start, and keeps keyboard focus', async () => {
    await open(ready(2, { incomplete: true }));
    api.startStreamFind.mockImplementationOnce(async () => ({ ok: false, reason: 'closedOrg' }) as never);
    await click(button('Try again'));
    await wait();
    expect($('[data-banner="ready"]')!.textContent).toContain('This org is closed, so nothing can be written.');
    await click(button('Choose'));
    api.startStreamFind.mockImplementationOnce(async () => { throw new Error('gone'); });
    await click(button('Try again'));
    await wait();
    expect($('[data-banner="ready"]')!.textContent).toContain('Claude Code');
    button('Choose').focus();
    await click(button('Choose'));
    button('Try again').focus();
    await click(button('Try again'));
    render(fresh({ find: find({ status: 'running', done: 0, total: 2 }) }));
    await wait();
    expect($('[data-banner]')!.textContent).not.toContain('Claude Code');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('creates once on a double press, focuses the first new row and announces', async () => {
    await open(ready(3));
    await click(boxes()[0]);
    await click(boxes()[2]);
    expect(primary().textContent).toBe('Create 2 streams');
    api.createStreams.mockImplementationOnce(async () => ({ created: ['s2', 's1'], failed: [], existing: [] }));
    await act(async () => { primary().click(); primary().click(); });
    expect(api.createStreams).toHaveBeenCalledTimes(1);
    expect(api.createStreams).toHaveBeenCalledWith('o1', ['g0', 'g2']);
    render(infoOf(streams(2), { find: find({ status: 'ready', suggestions: suggestions(3) }) }));
    await wait();
    expect(document.activeElement).toBe(rows()[0]);
    expect($('[data-banner]')).toBeNull();
    expect(document.querySelector('.sr-only[role="status"]')!.textContent).toBe('2 streams created');
  });

  it('stays open on a partial failure with only the failed ones ticked', async () => {
    await open(ready(3));
    await click(boxes()[0]);
    await click(boxes()[1]);
    api.createStreams.mockImplementationOnce(async () => ({ created: ['s1'], failed: ['g1'], existing: [] }));
    await click(primary());
    expect($('.ds-dialog')!.textContent).toContain('1 stream could not be created. Try again.');
    expect(boxes().filter((b) => b.checked)).toHaveLength(1);
    expect(boxes()).toHaveLength(2);
  });
});

describe('suggestions whose stream is there by now', () => {
  const choose = async (info: StreamsInfo, extra: Partial<StreamsSectionProps> = {}) => {
    render(info, extra);
    button('Choose').focus();
    await click(button('Choose'));
  };
  const said = () => document.querySelector('.sr-only[role="status"]')!.textContent;

  it('reads again before the dialog opens, and does not open it when nothing is ready', async () => {
    const onRefresh = vi.fn(async () => { render(fresh({ everOpened: true }), { onRefresh }); });
    await choose(ready(2), { onRefresh });
    await wait();
    expect(onRefresh).toHaveBeenCalled();
    expect($('.ds-dialog')).toBeNull();
    expect($('[data-banner]')).toBeNull();
    expect(document.activeElement).toBe($('.streams .ds-section-head__toggle'));
  });
  it('announces only what was really made', async () => {
    await choose(ready(3));
    await click(boxes()[0]);
    await click(boxes()[1]);
    api.createStreams.mockImplementationOnce(async () => ({ created: ['s1'], failed: [], existing: ['g1'] }));
    await click(primary());
    expect(said()).toBe('1 stream created');
  });
  it('stays with the remaining ones, nothing ticked, when nothing was made', async () => {
    await choose(ready(3));
    await click(boxes()[0]);
    api.createStreams.mockImplementationOnce(async () => ({ created: [], failed: [], existing: ['g0'] }));
    primary().focus();
    await click(primary());
    await wait();
    expect(boxes()).toHaveLength(2);
    expect(boxes().some((b) => b.checked)).toBe(false);
    expect($('.ds-dialog')!.textContent).not.toContain('could not be created');
    expect(said()).not.toContain('created');
    expect(document.activeElement).toBe(boxes()[0]);
  });
  it('closes when none remain', async () => {
    await choose(ready(1));
    await click(boxes()[0]);
    api.createStreams.mockImplementationOnce(async () => ({ created: [], failed: [], existing: ['g0'] }));
    await click(primary());
    render(fresh({ everOpened: true }));
    await wait();
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect($('.ds-dialog')).toBeNull();
    expect(said()).not.toContain('created');
    expect(document.activeElement).toBe($('.streams .ds-section-head__toggle'));
  });
  it('moves the focus to the header when the banner goes while it holds it', async () => {
    render(ready(1));
    button('Choose').focus();
    render(fresh({ everOpened: true }));
    expect(document.activeElement).toBe($('.streams .ds-section-head__toggle'));
  });
});

describe('the banner and its dialogs with the keyboard', () => {
  const escape = () => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  const gone = () => act(async () => { await new Promise((r) => setTimeout(r, 600)); });
  it.each([
    ['Find my streams', fresh()],
    ['Choose', ready(2)],
  ])('Escape closes only the dialog of %s and returns to its button', async (name, info) => {
    const escaped = vi.fn();
    window.addEventListener('keydown', escaped);
    render(info);
    button(name).focus();
    await click(button(name));
    await wait();
    expect($('.ds-dialog')).not.toBeNull();
    await escape();
    await gone();
    window.removeEventListener('keydown', escaped);
    expect($('.ds-dialog')).toBeNull();
    expect(escaped).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button(name));
  });
  it('puts the focus on the header after Start', async () => {
    render(fresh(), { onRefresh: async () => { render(fresh({ find: find({ status: 'running', total: 2 }) })); } });
    button('Find my streams').focus();
    await click(button('Find my streams'));
    await wait();
    await click(button('Start'));
    await gone();
    expect(document.activeElement).toBe($('.streams .ds-section-head__toggle'));
  });
  it('keeps the focus on the banner through Try again', async () => {
    render(fresh({ find: find({ status: 'failed', done: 1, total: 4, error: 'timeout' }) }));
    button('Continue').focus();
    await click(button('Continue'));
    render(fresh({ find: find({ status: 'running', done: 1, total: 4 }) }));
    expect(document.activeElement).toBe(button('Pause'));
  });
});
