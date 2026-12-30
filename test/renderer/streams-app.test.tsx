// @vitest-environment jsdom
// Streams mounted in App: the view in place of the chat, the moves out of it, and closing with its undo.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { AppEvent, OrgSummary, OrgView, ThreadEntry, WaitingItem } from '../../src/shared/types';
import type { StreamsInfo } from '../../src/shared/streams';
import { infoOf, stream, waitingItem } from './streams-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const orgs: OrgSummary[] = ['o1', 'o2'].map((id) => ({ id, path: `/${id}`, name: id, cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null }));
const items: WaitingItem[] = [waitingItem('LUM-A1', { stream: 'flour' }), waitingItem('LUM-A2', { stream: 'flour' })];
const viewOf = (org: OrgSummary): OrgView => ({ org, departments: [], waiting: items, frameworkVersion: null, codePrefix: 'LUM', scheduledProblems: [] });
const entries: ThreadEntry[] = [{ id: 'e1', kind: 'user', author: 'You', text: 'Flour?', time: '2026-12-14T09:00:00' }];

let host: HTMLDivElement;
let root: Root;
let listeners: Array<(e: AppEvent) => void> = [];
let infos: Record<string, StreamsInfo>;
const closeStream = vi.fn(async (_org: string, slug: string): Promise<{ ok: true } | { ok: false; reason: string }> => {
  infos.o1 = infoOf(infos.o1.open.filter((s) => s.slug !== slug), { everOpened: true });
  return { ok: true };
});

const setPendingStreamCloses = vi.fn(async (_pending: Array<{ orgId: string; slug: string }>) => undefined);
const sets = () => setPendingStreamCloses.mock.calls.map((c) => c[0].map((p) => `${p.orgId}/${p.slug}`));

const api: Record<string, unknown> = {
  setPendingStreamCloses,
  listOrgs: async () => ({ orgs, activeOrgId: 'o1' }),
  activateOrg: async (id: string) => viewOf(orgs.find((o) => o.id === id)!),
  getThread: async (orgId: string, threadId: string) => ({ orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries, streaming: '' }),
  getOrgChart: async () => new Promise(() => undefined),
  listTabs: async () => [],
  getDispatches: async () => [],
  getTips: async () => null,
  onEvent: (l: (e: AppEvent) => void) => {
    listeners.push(l);
    return () => { listeners = listeners.filter((x) => x !== l); };
  },
  getStreams: async (id: string) => infos[id],
  getStream: async (_org: string, slug: string) => ({ ok: true, stream: { ...stream(slug, 'Flour', '2026-12-20'), events: [{ date: '2026-12-20', kind: 'done', text: 'The contract was signed.' }], topics: ['flour-prices'] } }),
  getChapters: async () => ({ cards: [], backfillChapters: [{ slug: 'flour-prices', title: 'Flour prices', startEntryId: 'e1', source: 'backfill' }], backfill: { status: 'none' }, dismissed: true, periods: { summaries: {}, problems: [] } }),
  closeStream,
};

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = (el: Element) => act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); });
const emit = (e: AppEvent) => act(async () => { for (const l of [...listeners]) l(e); });
const row = (slug: string) => q(`[data-stream-row="${slug}"]`);
const view = () => q('main .stream-view, .stream-view');
const heading = () => q('.stream-view h2');
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
const key = (k: string, target: EventTarget = document.activeElement!) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const composer = () => q<HTMLTextAreaElement>('textarea');

async function mount() {
  closeStream.mockClear();
  setPendingStreamCloses.mockClear();
  listeners = [];
  infos = { o1: infoOf([stream('flour', 'Flour'), stream('shop', 'Second shop')]), o2: infoOf([stream('menu', 'Menu')]) };
  (window as unknown as { coa: unknown }).coa = new Proxy(api, { get: (t, k: string) => t[k] ?? (async () => null) });
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await settle();
}
let mounted = false;
const start = async () => { await mount(); mounted = true; };
const unmount = async () => { if (mounted) await act(async () => root.unmount()); mounted = false; };
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  document.body.innerHTML = '';
  globalThis.localStorage?.clear?.();
});

const openFlour = async () => {
  await click(row('flour')!);
  await settle();
};
const closeFlour = async () => {
  await openFlour();
  vi.useFakeTimers();
  await click(button('Close stream'));
  await later(50);
};

describe('the stream view', () => {
  it('opens in place of the chat with focus on its heading; Escape returns to the row', async () => {
    await start();
    await openFlour();
    expect(composer()).toBeNull();
    expect(document.activeElement).toBe(heading());
    expect(row('flour')!.getAttribute('aria-current')).toBe('location');
    expect(view()!.textContent).toContain('The contract was signed.');
    await openFlour();
    expect(view()).not.toBeNull();
    await key('Escape');
    await settle();
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(row('flour'));
  });

  it('opens from the tag of a waiting card and of a slide, with focus on its heading and the focus view gone', async () => {
    await start();
    const tag = (within: string) => q(`${within} button[aria-label="Open stream: Flour"]`)!;
    await click(tag('.ds-waiting-card'));
    await settle();
    expect(document.activeElement).toBe(heading());
    await key('Escape');
    await settle();
    expect(view()).toBeNull();
    await click(q('button[aria-label="Open focus view"]')!);
    await settle();
    await click(tag('.ds-focus-view__slide'));
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(q('.ds-focus-view')).toBeNull();
    expect(view()).not.toBeNull();
    expect(document.activeElement).toBe(heading());
  });

  it('saves the grouping of the waiting items and shows it', async () => {
    const setSettings = vi.fn(async (_org: string, patch: object) => ({ ...patch }));
    api.setSettings = setSettings;
    await start();
    await click(document.querySelectorAll('[role="group"][aria-label="Group by"] button')[1]);
    await settle();
    expect(setSettings).toHaveBeenCalledExactlyOnceWith('o1', { waitingGroupBy: 'stream' });
    expect(q('[data-waiting-stream="flour"] .ds-waiting-group-head__title')!.textContent).toBe('Flour');
    delete api.setSettings;
  });

  it('closes on Cmd+W and on a change of org', async () => {
    await start();
    await openFlour();
    await emit({ type: 'menu', command: 'close-tab' } as AppEvent);
    await settle();
    expect(view()).toBeNull();
    await openFlour();
    await click(q('.ds-org-rail [aria-label^="o2"]')!);
    await settle();
    expect(view()).toBeNull();
    await click(q('.ds-org-rail [aria-label^="o1"]')!);
    await settle();
    expect(view()).toBeNull();
  });

  it('opens the focus view at a waiting item, with Back to stream, and returns to the item', async () => {
    await start();
    await openFlour();
    const item = q('[data-stream-item="LUM-A2"]')!;
    await click(item);
    await settle();
    expect(q('.ds-focus-view')!.textContent).toContain('Back to stream');
    expect(q('.ds-focus-view')!.textContent).toContain('Item LUM-A2');
    expect(view()).not.toBeNull();
    await key('Escape');
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(q('.ds-focus-view')).toBeNull();
    expect(document.activeElement).toBe(item);
  });

  it('goes to the chat at a topic', async () => {
    await start();
    await openFlour();
    await click([...document.querySelectorAll('.stream-view .ds-timeline-topic')].find((e) => e.textContent!.includes('Flour prices'))!);
    await settle();
    expect(view()).toBeNull();
    expect(composer()).not.toBeNull();
  });

  it('shows that the stream is gone when it goes while open', async () => {
    await start();
    await openFlour();
    infos.o1 = infoOf([stream('shop', 'Second shop')]);
    await emit({ type: 'streams', orgId: 'o1' });
    await settle();
    expect(view()!.textContent).toContain('This stream is no longer open.');
  });
});

describe('the banner under an open view', () => {
  const offering = () => {
    infos.o1 = { ...infos.o1, everOpened: false, topicCount: 8 };
  };
  const reread = () => emit({ type: 'streams', orgId: 'o1' } as AppEvent);
  it('Escape on a banner button closes the view and focuses the row', async () => {
    await start();
    offering();
    await reread();
    await openFlour();
    button('Find my streams').focus();
    await key('Escape');
    await settle();
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(row('flour'));
  });
  it('Escape in the dialog closes the dialog only', async () => {
    await start();
    offering();
    await reread();
    await openFlour();
    button('Find my streams').focus();
    await click(button('Find my streams'));
    await settle();
    expect(q('.ds-dialog')).not.toBeNull();
    await key('Escape');
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(q('.ds-dialog')).toBeNull();
    expect(view()).not.toBeNull();
    expect(document.activeElement).toBe(button('Find my streams'));
  });
});

describe('closing a stream', () => {
  it('hides the row, focuses the composer and writes only when the undo time ends, once', async () => {
    await start();
    await closeFlour();
    expect(row('flour')).toBeNull();
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(composer());
    expect(q('.ds-toast')!.textContent).toContain('Stream closed. 2 items still wait on you. You can reopen it from the chat.');
    await later(7000);
    expect(closeStream).not.toHaveBeenCalled();
    await later(1500);
    expect(closeStream).toHaveBeenCalledTimes(1);
    expect(closeStream).toHaveBeenCalledWith('o1', 'flour');
    await later(10000);
    expect(closeStream).toHaveBeenCalledTimes(1);
    expect(row('flour')).toBeNull();
    // Reopened later by chat: it shows again.
    infos.o1 = infoOf([stream('flour', 'Flour'), stream('shop', 'Second shop')]);
    await emit({ type: 'streams', orgId: 'o1' });
    await later(50);
    expect(row('flour')).not.toBeNull();
  });

  it('Undo brings back the row and the view, and nothing is written', async () => {
    await start();
    await closeFlour();
    await click(button('Undo'));
    await later(20000);
    expect(closeStream).not.toHaveBeenCalled();
    expect(row('flour')).not.toBeNull();
    expect(document.activeElement).toBe(heading());
  });

  it('Undo after moving to another view brings back the row only', async () => {
    await start();
    await closeFlour();
    await click(row('shop')!);
    await later(50);
    const focused = document.activeElement;
    await act(async () => { button('Undo').click(); });
    await later(50);
    expect(row('flour')).not.toBeNull();
    expect(row('shop')!.getAttribute('aria-current')).toBe('location');
    expect(document.activeElement).toBe(focused);
  });

  it('says which closes wait: none on load, one on press, none on Undo and when the write is asked for', async () => {
    await start();
    expect(sets()).toEqual([[]]);
    await closeFlour();
    await click(button('Undo'));
    expect(sets()).toEqual([[], ['o1/flour'], []]);
    setPendingStreamCloses.mockClear();
    await click(button('Close stream'));
    await later(9000);
    expect(closeStream).toHaveBeenCalledTimes(1);
    expect(sets()).toEqual([['o1/flour'], []]);
    // A new page knows none, whatever the last one said.
    await click(row('shop')!);
    await later(50);
    await click(button('Close stream'));
    await unmount();
    vi.useRealTimers();
    document.body.innerHTML = '';
    await start();
    expect(sets()).toEqual([[]]);
  });

  it('a list of events that is too long: still open, and no Try again', async () => {
    await start();
    closeStream.mockImplementationOnce(async () => ({ ok: false, reason: 'tooLarge' }));
    await closeFlour();
    await later(9000);
    expect(row('flour')).not.toBeNull();
    expect(q('.ds-toast--error')!.textContent).toContain('its list of events is too long. It is still open.');
    expect(button('Try again')).toBeUndefined();
  });

  it('never writes itself when the app goes away during the undo time', async () => {
    await start();
    await closeFlour();
    await unmount();
    await vi.advanceTimersByTimeAsync(20000);
    expect(closeStream).not.toHaveBeenCalled();
  });

  it('writes two closes made together, each once, and leaves the plain empty text', async () => {
    await start();
    await closeFlour();
    await click(row('shop')!);
    await later(50);
    await click(button('Close stream'));
    await later(20000);
    expect(closeStream.mock.calls.map((c) => c[1]).sort()).toEqual(['flour', 'shop']);
    expect(q('.streams__empty')).not.toBeNull();
    expect(q('[data-banner]')).toBeNull();
  });

  it('a failed write brings the row back with a toast that tries again; gone counts as closed', async () => {
    await start();
    closeStream.mockImplementationOnce(async () => ({ ok: false, reason: 'failed' }));
    await closeFlour();
    await later(9000);
    expect(row('flour')).not.toBeNull();
    expect(q('.ds-toast--error')!.textContent).toContain('The stream could not be closed. It is still open.');
    closeStream.mockImplementationOnce(async () => {
      infos.o1 = infoOf([stream('shop', 'Second shop')]);
      return { ok: false, reason: 'gone' };
    });
    await click(button('Try again'));
    await later(2000);
    expect(closeStream).toHaveBeenCalledTimes(2);
    expect(row('flour')).toBeNull();
    expect(q('.ds-toast--error')).toBeNull();
  });
});
