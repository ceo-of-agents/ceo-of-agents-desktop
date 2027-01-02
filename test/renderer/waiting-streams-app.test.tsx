// @vitest-environment jsdom
// The stream filter and the stream labels mounted in App: what the panel and the focus view share, and the way back from a stream.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { AppEvent, OrgSummary, OrgView, ThreadEntry, WaitingItem } from '../../src/shared/types';
import type { StreamsInfo } from '../../src/shared/streams';
import { infoOf, stream, waitingItem } from './streams-sample';

// Room for the waits on the screen: their limit is longer than the default of a test.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const orgs: OrgSummary[] = ['o1', 'o2'].map((id) => ({ id, path: `/${id}`, name: id, cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null }));
// Titles without codes: a code in a title is drawn as a link.
const ALL: WaitingItem[] = [waitingItem('LUM-A1', { stream: 'flour', title: 'Flour task' }), waitingItem('LUM-A2', { stream: 'shop', title: 'Shop task' }), waitingItem('LUM-A3', { title: 'Plain task' })];
let waiting: Record<string, WaitingItem[]>;
const viewOf = (org: OrgSummary): OrgView => ({ org, departments: [], waiting: waiting[org.id], frameworkVersion: null, codePrefix: 'LUM', scheduledProblems: [] });
const entries: ThreadEntry[] = [{ id: 'e1', kind: 'assistant', author: 'Ada', text: 'Still waiting: LUM-A2. See [the launch](coa:item/LUM-A9).', time: '2026-12-14T09:00:00' }];

let host: HTMLDivElement;
let root: Root;
let listeners: Array<(e: AppEvent) => void> = [];
let infos: Record<string, StreamsInfo>;

const api: Record<string, unknown> = {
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
  getStream: async (_org: string, slug: string) => ({ ok: true, stream: { ...stream(slug, slug[0].toUpperCase() + slug.slice(1), '2026-12-20'), events: [], topics: [] } }),
  getChapters: async () => ({ cards: [], backfillChapters: [], backfill: { status: 'none' }, dismissed: true, periods: { summaries: {}, problems: [] } }),
};

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Polls until the screen shows what is asked. Past the limit it goes on, and the assertion or step after it fails. */
const until = async (ready: () => unknown) => {
  for (const end = Date.now() + 10_000; !ready() && Date.now() < end;) await wait(20);
};
const click = (el: Element) => act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); });
const emit = (e: AppEvent) => act(async () => { for (const l of [...listeners]) l(e); });
const key = (k: string, target: EventTarget = document.activeElement!) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const byText = (text: string, within = 'body') => [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent!.trim() === text);
const chips = () => [...document.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Filter by stream"] button')];
const chip = (name: string) => chips().find((b) => b.textContent!.startsWith(name))!;
const pressed = () => chips().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
const slide = () => q('.ds-focus-view [aria-roledescription="slide"]:not([inert])');
const at = () => slide()?.getAttribute('aria-label');
const heading = () => q('.stream-view h2');
const streamTitle = () => heading()?.textContent;
const label = (within: string, name: string) => q<HTMLButtonElement>(`${within} button[aria-label="Open stream: ${name}"]`)!;
const viewGone = () => !q('.ds-focus-view');
// Until its departments and looks are in, up to 1.5 s, the app keeps drawing the org left: wait for a chip only the chosen one has.
const toOrg = async (id: 'o1' | 'o2') => {
  await click(q(`.ds-org-rail [aria-label^="${id}"]`)!);
  await until(() => chip(id === 'o1' ? 'Flour' : 'Menu'));
};
const openCard = async (title: string) => {
  await click([...document.querySelectorAll('.ds-waiting-card__title-button')].find((b) => b.textContent === title)!);
  await until(() => at()?.includes(title));
};
const openFocus = async () => {
  await click(q('button[aria-label="Open focus view"]')!);
  await until(slide);
};
const fromSlide = async (name: string) => {
  await click(label('.ds-focus-view__slide', name));
  await until(() => viewGone() && streamTitle() === name);
};
const panelStream = async (slug: string) => {
  await click(q(`[data-stream-row="${slug}"]`)!);
  await until(() => streamTitle()?.toLowerCase() === slug);
};

beforeEach(async () => {
  listeners = [];
  waiting = { o1: ALL, o2: [waitingItem('LUM-B1', { stream: 'menu', title: 'Menu task' })] };
  infos = { o1: infoOf([stream('flour', 'Flour'), stream('shop', 'Shop')]), o2: infoOf([stream('menu', 'Menu')]) };
  Object.assign(window, { coa: new Proxy(api, { get: (t, k: string) => t[k] ?? (async () => null) }) });
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  // The streams and the thread are both in.
  await until(() => chip('Flour') && [...document.querySelectorAll('main button')].some((b) => b.textContent!.includes('Shop task')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  globalThis.localStorage?.clear?.();
});

describe('the filter in the app', () => {
  it('drives the focus view, and is kept per org', async () => {
    await click(chip('Flour'));
    await openFocus();
    expect(at()).toBe('1 of 1: Flour task');
    await click(byText('Back to app')!);
    await until(viewGone);
    await toOrg('o2');
    expect(pressed()).toEqual(['All']);
    await toOrg('o1');
    expect(pressed().join()).toContain('Flour');
  });

  it('opens a view never opened before on the first item shown, after the filter moved while it was closed', async () => {
    await click(chip('Shop'));
    await click(chip('Flour'));
    await openFocus();
    expect(at()).toBe('1 of 2: Flour task');
  });

  it('loses a stream that empties, for good', async () => {
    await click(chip('Flour'));
    waiting.o1 = ALL.slice(1);
    await emit({ type: 'org-view', orgId: 'o1', view: viewOf(orgs[0]) });
    await until(() => !chip('Flour'));
    waiting.o1 = ALL;
    await emit({ type: 'org-view', orgId: 'o1', view: viewOf(orgs[0]) });
    await until(() => chip('Flour'));
    expect(pressed()).toEqual(['All']);
  });

  it('is left alone when a chat link opens a hidden item, and that opening goes through the whole list', async () => {
    await click(chip('Flour'));
    const link = [...document.querySelectorAll<HTMLElement>('main button')].find((b) => b.textContent!.includes('Shop task'))!;
    await click(link);
    await until(slide);
    expect(at()).toContain('of 3: Shop task');
    expect(pressed().join()).toContain('Flour');
  });

  it('is left alone when a stream row opens a hidden item', async () => {
    await click(chip('Flour'));
    await panelStream('shop');
    await until(() => q('[data-stream-item="LUM-A2"]'));
    await click(q('[data-stream-item="LUM-A2"] button') ?? q('[data-stream-item="LUM-A2"]')!);
    await until(slide);
    expect(at()).toContain('of 3: Shop task');
    expect(pressed().join()).toContain('Flour');
  });
});

describe('a group card and the streams', () => {
  const group = (slug?: string) => [
    waitingItem('LUM-A9', { action: 'wait', title: 'Beta launch', ...(slug ? { stream: slug } : {}) }),
    waitingItem('LUM-A10', { parent: 'LUM-A9', title: 'Store copy' }),
  ];
  const groupCard = () => [...document.querySelectorAll('.ds-waiting-card__title')].find((x) => x.textContent === 'Beta launch');
  const read = async (items: WaitingItem[]) => {
    waiting.o1 = [...ALL, ...items];
    await emit({ type: 'org-view', orgId: 'o1', view: viewOf(orgs[0]) });
    await until(groupCard);
  };

  it('opens the detail of a group the filter hides from a chat link, and a child over the whole list', async () => {
    await read(group());
    await click(chip('Flour'));
    await until(() => pressed().join().includes('Flour'));
    expect(groupCard()).toBeUndefined();
    await click(byText('the launch', 'main')!);
    await until(() => q('.group-detail'));
    expect(q('.group-detail')).not.toBeNull();
    await click(q('[data-group-item="LUM-A10"]')!);
    await until(() => at() === '4 of 4: Store copy');
    expect(at()).toBe('4 of 4: Store copy');
    expect(pressed().join()).toContain('Flour');
  });

  it('opens the stream, not the detail, from its label', async () => {
    await read(group('shop'));
    await click(groupCard()!.closest('.ds-waiting-card')!.querySelector('button[aria-label="Open stream: Shop"]')!);
    await until(() => streamTitle() === 'Shop');
    expect(streamTitle()).toBe('Shop');
    expect(q('.group-detail')).toBeNull();
    expect(q('.ds-focus-view')).toBeNull();
  });
});

describe('back from a stream opened by a slide', () => {
  const toShop = async () => {
    await openCard('Shop task');
    expect(at()).toContain('Shop task');
    await fromSlide('Shop');
    await until(() => document.activeElement === heading());
    expect(streamTitle()).toBe('Shop');
    expect(document.activeElement).toBe(heading());
  };

  it.each(['button', 'Escape'])('returns to the item over the chat, by %s', async (how) => {
    await toShop();
    expect(byText('Back to chat', '.stream-view')).toBeUndefined();
    if (how === 'button') await click(byText('Back', '.stream-view')!);
    else await key('Escape');
    await until(() => !q('.stream-view') && slide() && document.activeElement === slide());
    expect(q('.stream-view')).toBeNull();
    expect(at()).toContain('Shop task');
    expect(document.activeElement).toBe(slide());
    await click(byText('Back to app')!);
    await until(() => viewGone() && document.activeElement !== document.body);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('returns over the stream that was there, which then leads to the chat', async () => {
    await panelStream('flour');
    await toShop();
    await click(byText('Back', '.stream-view')!);
    await until(() => streamTitle() === 'Flour' && slide());
    expect(streamTitle()).toBe('Flour');
    expect(at()).toContain('Shop task');
    expect(byText('Back to chat', '.stream-view')).toBeDefined();
  });

  it('only closes the detail when it is over that stream', async () => {
    await panelStream('shop');
    await openCard('Shop task');
    await fromSlide('Shop');
    expect(q('.ds-focus-view')).toBeNull();
    expect(streamTitle()).toBe('Shop');
    expect(byText('Back to chat', '.stream-view')).toBeDefined();
  });

  it('is forgotten by Cmd+W, which shows the chat', async () => {
    await toShop();
    await emit({ type: 'menu', command: 'close-tab' } as AppEvent);
    await until(() => !q('.stream-view'));
    expect(q('.stream-view')).toBeNull();
    await panelStream('shop');
    expect(byText('Back to chat', '.stream-view')).toBeDefined();
  });

  it('is forgotten by a stream opened from the panel', async () => {
    await toShop();
    await panelStream('flour');
    await panelStream('shop');
    expect(byText('Back', '.stream-view')).toBeUndefined();
    expect(byText('Back to chat', '.stream-view')).toBeDefined();
  });

  it('is forgotten by a change of org', async () => {
    await toShop();
    await toOrg('o2');
    await toOrg('o1');
    await panelStream('shop');
    expect(byText('Back to chat', '.stream-view')).toBeDefined();
  });

  it('is not offered once the item no longer waits', async () => {
    await toShop();
    waiting.o1 = [ALL[0], ALL[2]];
    await emit({ type: 'org-view', orgId: 'o1', view: viewOf(orgs[0]) });
    await until(() => byText('Back to chat', '.stream-view'));
    expect(byText('Back', '.stream-view')).toBeUndefined();
    expect(byText('Back to chat', '.stream-view')).toBeDefined();
  });
});
