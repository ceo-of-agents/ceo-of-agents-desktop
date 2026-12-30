// @vitest-environment jsdom
// The summary and the open questions on the page of a stream: what is shown, its freshness, the fold and the focus.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { OrgSummary, OrgView, WaitingItem } from '../../src/shared/types';
import type { StreamDetail, StreamDigest, StreamsInfo } from '../../src/shared/streams';
import { infoOf, stream, waitingItem } from './streams-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const orgs: OrgSummary[] = [{ id: 'o1', path: '/o1', name: 'o1', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null }];
const lines = (n: number) => Array.from({ length: n }, (_, i) => `Summary line ${i + 1}.`);
const digestOf = (patch: Partial<StreamDigest> = {}): StreamDigest => ({ asOf: '2026-12-22', lines: lines(3), questions: ['Who tests first?', 'Which address?'], newer: 0, ...patch });
const detail = (slug: string, patch: Partial<StreamDetail> = {}): StreamDetail => ({ ...stream(slug, slug), events: [{ date: '2026-12-20', kind: 'done', text: 'The contract was signed.' }], topics: [], ...patch });

let root: Root;
let info: StreamsInfo;
let waiting: WaitingItem[];
let details: Record<string, StreamDetail>;

const api: Record<string, unknown> = {
  listOrgs: async () => ({ orgs, activeOrgId: 'o1' }),
  activateOrg: async (): Promise<OrgView> => ({ org: orgs[0], departments: [], waiting, frameworkVersion: null, codePrefix: 'LUM', scheduledProblems: [] }),
  getThread: async (orgId: string, threadId: string) => ({ orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries: [], streaming: '' }),
  getOrgChart: async () => new Promise(() => undefined),
  listTabs: async () => [],
  getDispatches: async () => [],
  getTips: async () => null,
  onEvent: () => () => undefined,
  getStreams: async () => info,
  getStream: async (_org: string, slug: string) => ({ ok: true, stream: details[slug] }),
  getChapters: async () => ({ cards: [], backfillChapters: [], backfill: { status: 'none' }, dismissed: true, periods: { summaries: {}, problems: [] } }),
};

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const click = (el: Element) => act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); });
const open = async (slug: string) => {
  await click(q(`[data-stream-row="${slug}"]`)!);
  await settle();
};
const button = (name: string) => all('.stream-view button').find((b) => b.textContent === name);
const headings = () => all('.stream-view h3').map((h) => h.textContent);
const note = () => q('.stream-view .ds-group-heading__note')?.textContent;
/** The list a heading labels. */
const listOf = (title: string) => {
  const id = all('.stream-view h3').find((h) => h.textContent === title)!.id;
  return q(`.stream-view ul[aria-labelledby="${id}"]`)!;
};
const items = (title: string) => [...listOf(title).children].map((li) => li.textContent);

async function start(flour: Partial<StreamDetail> = {}, patch: Partial<StreamsInfo> = {}, waits: WaitingItem[] = [waitingItem('LUM-A1', { stream: 'flour' })]) {
  // Only the clock: the year decides how a date reads.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-29T12:00:00'));
  info = infoOf([stream('flour', 'flour'), stream('shop', 'shop')], patch);
  waiting = waits;
  details = { flour: detail('flour', flour), shop: detail('shop', { digest: digestOf({ lines: lines(4) }) }) };
  (window as unknown as { coa: unknown }).coa = new Proxy(api, { get: (t, k: string) => t[k] ?? (async () => null) });
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await settle();
  await open('flour');
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  document.body.innerHTML = '';
  globalThis.localStorage?.clear?.();
});

describe('the summary of a stream', () => {
  it.each([
    [0, 'As of 22 Dec'],
    [1, 'As of 22 Dec, 1 newer event not included'],
    [2, 'As of 22 Dec, 2 newer events not included'],
    [null, 'As of 22 Dec, some events have changed since'],
  ])('says how far behind it is (newer %s)', async (newer, text) => {
    await start({ digest: digestOf({ newer }) });
    expect(note()).toBe(text);
  });

  it('stands with the open questions between what waits and the events, each list labeled by its heading', async () => {
    await start({ digest: digestOf() });
    expect(headings()).toEqual(['Waiting on you', 'Summary', 'Open questions', 'Latest events']);
    expect(items('Summary')).toEqual(lines(3));
    expect(items('Open questions')).toEqual(['Who tests first?', 'Which address?']);
    expect(listOf('Open questions').querySelector('button, a')).toBeNull();
    expect(button('Show full summary')).toBeUndefined();
  });

  it('adds nothing to the page without one', async () => {
    await start();
    expect(headings()).toEqual(['Waiting on you', 'Latest events']);
  });

  it('has no group for no open questions, and follows the line when nothing waits', async () => {
    await start({ digest: digestOf({ questions: [] }) }, {}, []);
    expect(headings()).toEqual(['Summary', 'Latest events']);
    expect(q('.stream-view__stand')!.nextElementSibling!.querySelector('h3')!.textContent).toBe('Summary');
  });

  it.each([4, 5])('folds %i lines after three; showing all moves the focus to the page heading without scrolling', async (n) => {
    await start({ digest: digestOf({ lines: lines(n) }) });
    expect(items('Summary')).toEqual(lines(3));
    const heading = q('.stream-view h2')!;
    const focus = vi.spyOn(heading, 'focus');
    await click(button('Show full summary')!);
    expect(items('Summary')).toEqual(lines(n));
    expect(button('Show full summary')).toBeUndefined();
    expect(document.activeElement).toBe(heading);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('starts folded again on another stream', async () => {
    await start({ digest: digestOf({ lines: lines(4) }) });
    await click(button('Show full summary')!);
    await open('shop');
    expect(items('Summary')).toEqual(lines(3));
    expect(button('Show full summary')).toBeDefined();
  });

  it('is shown in a read-only org, where only Close stream is missing', async () => {
    await start({ digest: digestOf() }, { readOnly: true });
    expect(items('Summary')).toEqual(lines(3));
    expect(button('Close stream')).toBeUndefined();
  });

  it('is something recorded, with no events, items or topics', async () => {
    await start({ digest: digestOf(), events: [] }, {}, []);
    expect(headings()).toEqual(['Summary', 'Open questions']);
    expect(q('.stream-view__nothing')).toBeNull();
  });
});
