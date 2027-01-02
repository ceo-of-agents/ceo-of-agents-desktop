// @vitest-environment jsdom
// The stream filter of the Timeline, mounted in App with the one over the cards: what it shows, what it counts and which colors it
// hands out. jsdom has no layout: the widths the chip row measures are stubbed, so it reports what it draws and can produce "+N".
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { streamColorNames } from '@ceo-of-agents/design-system';
import { App } from '../../src/renderer/App';
import { FOCUSABLE } from '../../src/renderer/ui/hooks';
import { resetOpenStates } from '../../src/renderer/timeline-logic';
import { filterTopics } from '../../src/renderer/timeline-streams-logic';
import { assignColors, NO_STREAM, type StreamColors } from '../../src/renderer/waiting-streams-logic';
import type { ChaptersInfo } from '../../src/shared/chapters';
import { EMPTY_BACKFILL } from '../../src/shared/chapters';
import type { StreamsInfo, StreamTopics } from '../../src/shared/streams';
import { buildTimeline, filterTimeline, type TimelineTopic } from '../../src/shared/timeline';
import type { AppEvent, OrgSummary, OrgView, ThreadEntry, WaitingItem } from '../../src/shared/types';
import { infoOf, stream, waitingItem } from './streams-sample';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Each test mounts the whole App and waits for it in real time: up to seconds on a slow Intel Mac (1245 ms in one CI run,
// 5033 ms in the next for the same test). A test cut off by the limit goes on running into the next ones, which then fail
// too, so the limit is far from what a healthy run takes.
vi.setConfig({ testTimeout: 30_000 });

// Today is Thursday 2026-12-10.
const NOW = '2026-12-10T15:00:00';

/** Slug (also the word its title and its message start with) and day. */
type Sample = [slug: string, day: string];
const WEEK: Sample[] = ['big1', 'big2', 'big3', 'big4', 'big5', 'big6', 'big7', 'big8', 'both', 'plain'].map((slug) => [slug, '2026-12-09']);
const TOPICS: Sample[] = [...WEEK, ['nov1', '2026-11-10'], ['nov2', '2026-11-12'], ['oct1', '2026-10-06']];
const titleOf = (slug: string) => `${slug[0].toUpperCase()}${slug.slice(1)} topic`;
const entryOf = ([slug, day]: Sample, i: number): ThreadEntry => ({ id: `e-${slug}`, kind: 'assistant', author: 'Ada', text: `[${titleOf(slug)}](coa:chapter/${slug})\n\nTalk about zebra ${slug}.`, time: new Date(`${day}T10:${String(i).padStart(2, '0')}:00`).toISOString() });
const chatOf = (topics: Sample[]) => [...topics].sort((a, b) => a[1].localeCompare(b[1])).map(entryOf);

const inStream = (slug: string, title: string, topics: string[], closed = false): StreamTopics => ({ slug, title, topics, ...(closed ? { closed: true as const } : {}) });
const TOPIC_STREAMS: StreamTopics[] = [
  inStream('big', 'Big', ['big1', 'big2', 'big3', 'big4', 'big5', 'big6', 'big7', 'big8', 'both']),
  inStream('side', 'Side', ['both', 'nov1']),
  inStream('old', 'Old', ['nov2'], true),
];
const OPEN = [stream('big', 'Big'), stream('side', 'Side')];
const infoWith = (topicStreams: StreamTopics[] | null, open = OPEN) => infoOf(open, { topicStreams });

const orgs: OrgSummary[] = ['o1', 'o2'].map((id) => ({ id, path: `/${id}`, name: id, cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null }));
const viewOf = (org: OrgSummary): OrgView => ({ org, departments: [], waiting: waiting[org.id], frameworkVersion: null, codePrefix: 'LUM', scheduledProblems: [] });
const chapters: ChaptersInfo = { cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: true, periods: { summaries: {}, problems: [] } };

let waiting: Record<string, WaitingItem[]>;
let infos: Record<string, StreamsInfo>;
let chats: Record<string, ThreadEntry[]>;
let readChapters: () => Promise<ChaptersInfo>;
let listeners: Array<(e: AppEvent) => void> = [];
let store: Map<string, string>;
/** The width of the chip row; 0 is a row not measured yet. */
let rowWidth: number;
let host: HTMLDivElement;
let root: Root;

const api: Record<string, unknown> = {
  listOrgs: async () => ({ orgs, activeOrgId: 'o1' }),
  activateOrg: async (id: string) => viewOf(orgs.find((o) => o.id === id)!),
  getThread: async (orgId: string, threadId: string) => ({ orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries: chats[orgId], streaming: '' }),
  getOrgChart: async () => new Promise(() => undefined),
  listTabs: async () => [],
  getDispatches: async () => [],
  getTips: async () => null,
  onEvent: (l: (e: AppEvent) => void) => {
    listeners.push(l);
    return () => { listeners = listeners.filter((x) => x !== l); };
  },
  getStreams: async (id: string) => infos[id],
  getStream: async () => new Promise(() => undefined),
  getChapters: async () => readChapters(),
};

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = () => wait(80);
const click = async (el: HTMLElement) => {
  await act(async () => { el.focus(); el.click(); });
  await settle();
};
const emit = async (e: AppEvent) => {
  await act(async () => { for (const l of [...listeners]) l(e); });
  await settle();
};

const toggle = () => q<HTMLButtonElement>('button.ds-tl-rail__toggle')!;
const openPanel = async () => {
  if (toggle().getAttribute('aria-expanded') !== 'true') await click(toggle());
};
const PANEL = '.ds-tl-panel__filters [role="group"]';
const CARDS = '.ds-waiting-list [role="group"][aria-label="Filter by stream"]';
const chips = (where = PANEL) => all<HTMLButtonElement>(`${where} .ds-stream-filter__row > button, ${where} .ds-stream-filter__row > * > button`);
const chip = (name: string, where = PANEL) => chips(where).find((b) => b.textContent!.startsWith(name))!;
const texts = (where = PANEL) => chips(where).map((b) => b.textContent);
const pressed = (where = PANEL) => chips(where).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
const colorOf = (el: Element) => /ds-chip--stream-(\w+)/.exec(el.className)?.[1] ?? null;
const stored = (orgId = 'o1'): Record<string, string | null> => JSON.parse(store.get(`coa.streamColors.${orgId}`) ?? '{}');
const status = () => q('.ds-tl-panel__status')!.textContent;
const announced = () => q('.ds-tl-panel__status [role="status"]')!.textContent;
const showAll = () => all<HTMLButtonElement>('.ds-tl-panel__status button').find((b) => b.textContent === 'Show all');
const periods = () => all('.ds-timeline-period .ds-section-head__toggle').map((b) => b.textContent!);
const period = (name: string) => all<HTMLButtonElement>('.ds-timeline-period .ds-section-head__toggle').find((b) => b.textContent!.includes(name))!;
const opened = () => all<HTMLButtonElement>('.ds-timeline-period .ds-section-head__toggle[aria-expanded="true"]').map((b) => b.textContent!.replace(/\d.*/, ''));
// A row on its way out is drawn until its exit ends, which jsdom never sees.
const stays = (el: Element) => !el.closest('.ds-list-leave');
const rows = () => all('.ds-tl-panel__body [data-topic-id]').filter(stays).map((r) => r.dataset.topicId!);
const more = () => all('[data-fk^="m:week"]').find(stays)?.textContent ?? null;
const hits = () => all('.ds-tl-hit').map((r) => r.dataset.topicId!);
const search = async (text: string) => {
  const input = q<HTMLInputElement>('.ds-tl-panel__search input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait(200);
};
/** The other org's chat takes its place when it is read: waits for one of its topics, however long the machine takes. */
const toOrg = async (id: string) => {
  await click(q(`.ds-org-rail [aria-label^="${id}"]`)!);
  const shows = () => document.querySelector('.thread-body')?.textContent?.includes(id === 'o1' ? 'zebra big1' : 'zebra menu1');
  for (let i = 0; i < 100 && !shows(); i++) await wait(20);
  await settle();
};
const mount = async () => {
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await settle();
  await settle();
};
const restart = async () => {
  await act(async () => root.unmount());
  resetOpenStates();
  listeners = [];
  await mount();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetOpenStates();
  listeners = [];
  rowWidth = 2000;
  waiting = { o1: [], o2: [] };
  infos = { o1: infoWith(TOPIC_STREAMS), o2: infoWith([inStream('menu', 'Menu', ['menu1'])], [stream('menu', 'Menu')]) };
  chats = { o1: chatOf(TOPICS), o2: chatOf([['menu1', '2026-12-09'], ['menu2', '2026-12-09']]) };
  readChapters = async () => chapters;
  store = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = real(element, pseudo);
    const size = element.matches('.ds-stream-filter__probe') ? rowWidth : element.matches('[data-measure]') ? 100 : element.matches('[data-measure] .ds-stream-chip__name') ? 60 : null;
    if (size !== null) Object.defineProperty(style, 'width', { value: `${size}px`, configurable: true });
    return style;
  });
  Object.assign(window, { coa: new Proxy(api, { get: (t, k: string) => t[k] ?? (async () => null) }) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  Element.prototype.scrollTo ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the chips of the Timeline', () => {
  it('count the topics of each stream, open or closed, with "No stream" last, and sit in the panel only', async () => {
    await mount();
    expect(q(PANEL)).toBeNull();
    await openPanel();
    expect(q(PANEL)!.getAttribute('aria-label')).toBe('Filter by stream');
    expect(texts()).toEqual(['All', 'Big 9', 'Side 2', 'Old 1', 'No stream 2']);
    expect(status()).toBe('');
    expect(showAll()).toBeUndefined();
    expect(q('.tl-dock .ds-tl-rail [role="group"]')).toBeNull();
    expect(all('.ds-timeline-topic .ds-chip')).toHaveLength(0);
  });

  it('show a topic of two streams once, count it in both chips and once in the total', async () => {
    await mount();
    await openPanel();
    await click(chip('Side'));
    await click(period('November'));
    expect(rows().sort()).toEqual(['both', 'nov1']);
    expect(announced()).toBe('2 of 13 topics.');
    await click(chip('Big'));
    expect(announced()).toBe('10 of 13 topics.');
    await search('zebra both');
    expect(hits()).toEqual(['both']);
  });

  it('show the topics of the closed stream, and of "No stream"', async () => {
    await mount();
    await openPanel();
    await click(chip('Old'));
    expect(announced()).toBe('1 of 13 topics.');
    await click(chip('Old'));
    await click(chip('No stream'));
    expect(announced()).toBe('2 of 13 topics.');
    await search('zebra');
    expect(hits().sort()).toEqual(['oct1', 'plain']);
  });

  it('count the topics shown in each period, hide the empty ones, split the week again and leave what is open', async () => {
    // The topic in view is one of the first rows: opening the panel leaves "and N more" closed.
    chats.o1 = chatOf([...TOPICS].reverse());
    await mount();
    await openPanel();
    const before = periods();
    const openedBefore = opened();
    expect(before.join()).toContain('10 topics');
    expect(more()).toBe('and 4 more topics');
    await click(chip('Big'));
    expect(periods()).toHaveLength(1);
    expect(periods()[0]).toContain('9 topics');
    expect(more()).toBe('and 3 more topics');
    await click(chip('Big'));
    await click(chip('Side'));
    expect(periods().map((p) => p.replace(/^\D*/, ''))).toEqual([expect.stringContaining('1 topic'), '1 topic']);
    expect(more()).toBeNull();
    await click(showAll()!);
    expect(periods()).toEqual(before);
    expect(opened()).toEqual(openedBefore);
    expect(document.activeElement).toBe(chip('All'));
  });

  it('keep the filter and the search apart: clearing one keeps the other', async () => {
    await mount();
    await openPanel();
    await click(chip('Side'));
    await search('zebra');
    expect(hits().sort()).toEqual(['both', 'nov1']);
    expect(status()).toBe('2 topics found Show all');
    await search('');
    expect(pressed()).toEqual(['Side 2']);
    expect(announced()).toBe('2 of 13 topics.');
    await search('zebra');
    await click(showAll()!);
    expect(hits()).toHaveLength(7);
    expect(status()).toBe('13 topics found');
    expect(q<HTMLInputElement>('.ds-tl-panel__search input')!.value).toBe('zebra');
    expect(document.activeElement).toBe(chip('All'));
  });

  it('say that nothing matches', async () => {
    await mount();
    await openPanel();
    await click(chip('Side'));
    await search('zebra oct1');
    expect(hits()).toHaveLength(0);
    expect(announced()).toBe('No topics match.');
    await click(showAll()!);
    expect(hits()).toEqual(['oct1']);
  });

  it('give way to a press on a rail period with nothing shown, and stay for one with something', async () => {
    await mount();
    await openPanel();
    await click(chip('Side'));
    const rail = () => all<HTMLButtonElement>('.ds-tl-rail__period');
    const november = () => rail().find((b) => b.textContent!.includes('Nov'))!;
    const october = () => rail().find((b) => b.textContent!.includes('Oct'))!;
    expect(rail().length).toBeGreaterThanOrEqual(3);
    await click(november());
    expect(pressed()).toEqual(['Side 2']);
    expect(period('November').getAttribute('aria-expanded')).toBe('true');
    await click(october());
    expect(pressed()).toEqual(['All']);
    expect(period('October').getAttribute('aria-expanded')).toBe('true');
  });

  it('keep a new topic of another stream hidden, and count it', async () => {
    await mount();
    await openPanel();
    await click(chip('Side'));
    await emit({ type: 'thread-entry', orgId: 'o1', threadId: 'cos', entry: entryOf(['fresh', '2026-12-10'], 30) });
    expect(announced()).toBe('2 of 14 topics.');
    expect(rows()).not.toContain('fresh');
    expect(texts()).toContain('No stream 3');
  });

  it('drop a chip that is gone, and are All when none is left', async () => {
    await mount();
    await openPanel();
    await click(chip('Old'));
    await click(toggle());
    infos.o1 = infoWith(TOPIC_STREAMS.slice(0, 2));
    await emit({ type: 'streams', orgId: 'o1' });
    infos.o1 = infoWith(TOPIC_STREAMS);
    await emit({ type: 'streams', orgId: 'o1' });
    await openPanel();
    expect(pressed()).toEqual(['All']);
  });

  it('close the "+N" popover alone on Escape, and are reached by Tab, not by the arrows', async () => {
    rowWidth = 220;
    await mount();
    window.innerWidth = 1000;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    await openPanel();
    const more = chips().find((b) => b.textContent!.startsWith('+'))!;
    expect(more.tabIndex).toBe(0);
    await click(more);
    const box = q<HTMLInputElement>('.ds-popover input[type="checkbox"]')!;
    await act(async () => { box.focus(); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    await wait(400);
    expect(q('.ds-popover')).toBeNull();
    expect(q('.ds-tl-panel')).not.toBeNull();
    const all_ = chip('All');
    await act(async () => { all_.focus(); all_.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(all_);
  });
});

describe('the chips in the floating Timeline', () => {
  const openFloating = async () => {
    rowWidth = 220;
    await mount();
    window.innerWidth = 1000;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    await openPanel();
    expect(q('.tl-dock')!.dataset.mode).toBe('overlay');
  };
  /** A key on the focused element; true when the app took it over. */
  const press = async (key: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    await act(async () => { document.activeElement!.dispatchEvent(event); });
    await wait(400);
    return event.defaultPrevented;
  };

  it('are Tab stops, and Tab wraps from the last stop to the first and back', async () => {
    await openFloating();
    const stops = all(`.ds-tl-panel :is(${FOCUSABLE})`).filter((el) => el.tabIndex >= 0 && !el.closest('[inert], [hidden]'));
    const first = stops[0];
    const last = stops[stops.length - 1];
    expect(first).toBe(q('.ds-tl-panel__search input'));
    expect(chips().length).toBeGreaterThan(1);
    for (const c of chips()) expect(stops.slice(1, -1)).toContain(c);
    last.focus();
    expect(await press('Tab')).toBe(true);
    expect(document.activeElement).toBe(first);
    expect(await press('Tab', true)).toBe(true);
    expect(document.activeElement).toBe(last);
    // Between the ends the browser moves focus by itself.
    chip('All').focus();
    expect(await press('Tab')).toBe(false);
    expect(await press('Tab', true)).toBe(false);
  });

  it('close the "+N" popover on the first Escape, and the panel on the second', async () => {
    await openFloating();
    const more = chips().find((b) => b.textContent!.startsWith('+'))!;
    await click(more);
    q<HTMLInputElement>('.ds-popover input[type="checkbox"]')!.focus();
    await press('Escape');
    expect(q('.ds-popover')).toBeNull();
    expect(q('.ds-tl-panel')).not.toBeNull();
    expect(document.activeElement).toBe(more);
    await press('Escape');
    expect(q('.ds-tl-panel')).toBeNull();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('the two filters and the colors', () => {
  const WAIT = [waitingItem('LUM-A1', { stream: 'big', title: 'Big task' }), waitingItem('LUM-A2', { stream: 'side', title: 'Side task' })];

  it('are independent, both ways, and give a stream one color', async () => {
    waiting.o1 = WAIT;
    await mount();
    await openPanel();
    await click(chip('Side', CARDS));
    expect(pressed()).toEqual(['All']);
    await click(chip('Big'));
    expect(pressed(CARDS)).toEqual(['Side 1']);
    expect(pressed()).toEqual(['Big 9']);
    for (const name of ['Big', 'Side']) {
      expect(colorOf(chip(name))).not.toBeNull();
      expect(colorOf(chip(name))).toBe(colorOf(chip(name, CARDS)));
    }
    expect(colorOf(chip('Old'))).not.toBeNull();
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => `s${i + 1}`);
  /** `n` streams, the first with the most topics. */
  const ranked = (n: number) => {
    const slugs: Sample[] = [];
    const streams = many(n).map((slug, i) => {
      const ids = Array.from({ length: n - i }, (_, j) => `${slug}x${j}`);
      slugs.push(...ids.map((id): Sample => [id, '2026-12-09']));
      return inStream(slug, `Stream ${i + 1}`, ids);
    });
    infos.o1 = infoWith(streams, many(n).map((slug, i) => stream(slug, `Stream ${i + 1}`)));
    chats.o1 = chatOf(slugs);
  };
  const colors = () => Object.fromEntries(chips().filter((b) => b.textContent!.startsWith('Stream')).map((b) => [b.textContent!.split(' ')[1], colorOf(b)]));

  it('hand six colors out, most topics first, never repeated, and pressing a chip changes none', async () => {
    ranked(7);
    await mount();
    await openPanel();
    const first = colors();
    expect(Object.values(first)).toEqual([...streamColorNames, null]);
    for (const name of ['Stream 7', 'Stream 2', 'All']) {
      await click(chip(name));
      expect(colors()).toEqual(first);
    }
  });

  it('leave the streams under "+N" neutral', async () => {
    ranked(7);
    rowWidth = 320;
    await mount();
    await openPanel();
    const drawn = Object.keys(colors()).length;
    expect(drawn).toBeLessThan(7);
    expect(Object.keys(stored())).toHaveLength(drawn);
  });

  it.each([['with the panel open', true], ['with the panel closed', false]])('let a new waiting stream take the color of the Timeline stream with the fewest topics, %s', async (_how, open) => {
    ranked(7);
    await mount();
    await openPanel();
    if (!open) await click(toggle());
    waiting.o1 = [waitingItem('LUM-A7', { stream: 's7' })];
    await emit({ type: 'org-view', orgId: 'o1', view: viewOf(orgs[0]) });
    expect(stored().s7).toBe(streamColorNames[5]);
    expect(stored().s6 ?? null).toBeNull();
    expect(Object.keys(stored()).filter((s) => s !== 's6')).toHaveLength(6);
  });

  const KEPT = { big: 'navy', side: 'plum', old: 'lime' };
  const keep = () => store.set('coa.streamColors.o1', JSON.stringify(KEPT));

  it.each([
    ['while the chapters load', () => { readChapters = () => new Promise(() => undefined); }],
    ['after the chapters could not be read', () => { readChapters = () => Promise.reject(new Error('no')); }],
    ['when the topics of the streams could not be read', () => { infos.o1 = infoWith(null); }],
    ['before the chips are measured', () => { rowWidth = 0; }],
  ])('keep the stored colors %s', async (_when, arrange) => {
    keep();
    arrange();
    await mount();
    await openPanel();
    expect(stored()).toEqual(KEPT);
  });

  it.each([
    ['the chapters load', () => new Promise<ChaptersInfo>(() => undefined)],
    ['the chapters could not be read', () => Promise.reject<ChaptersInfo>(new Error('no'))],
  ])('report nothing while %s, so a stream whose topics are not all there yet keeps its color', async (_when, read) => {
    // "Late" has a topic only the chapters know of.
    infos.o1 = infoWith([...TOPIC_STREAMS, inStream('late', 'Late', ['late1'])]);
    store.set('coa.streamColors.o1', JSON.stringify({ late: 'fuchsia' }));
    readChapters = read;
    await mount();
    await openPanel();
    expect(q(PANEL)).toBeNull();
    expect(stored()).toEqual({ late: 'fuchsia' });
  });

  it('keep them with the panel closed and after a restart, and free the one of a stream with no topic', async () => {
    store.set('coa.streamColors.o1', JSON.stringify({ ...KEPT, gone: 'blue' }));
    await mount();
    expect(stored()).toEqual(KEPT);
    await restart();
    expect(stored()).toEqual(KEPT);
    await openPanel();
    expect(Object.fromEntries(['Big', 'Side', 'Old'].map((n) => [n.toLowerCase(), colorOf(chip(n))]))).toEqual(KEPT);
  });

  it('keep the last report when the panel closes', async () => {
    ranked(7);
    rowWidth = 320;
    await mount();
    await openPanel();
    const shown = stored();
    await click(toggle());
    expect(stored()).toEqual(shown);
  });

  it('do not mix two orgs', async () => {
    await mount();
    await openPanel();
    await click(chip('Side'));
    const one = stored('o1');
    await toOrg('o2');
    await openPanel();
    expect(texts()).toEqual(['All', 'Menu 1', 'No stream 1']);
    expect(pressed()).toEqual(['All']);
    expect(Object.keys(stored('o2'))).toEqual(['menu']);
    await toOrg('o1');
    await openPanel();
    expect(pressed()).toEqual(['Side 2']);
    expect(stored('o1')).toEqual(one);
  });
});

describe('the rules of the Timeline filter', () => {
  const topic = (id: string, end: string): TimelineTopic => ({ id, title: id, start: end, end, startEntryId: null });
  const topics = [topic('a', '2026-12-01'), topic('b', '2026-12-02'), topic('c', '2026-12-03'), topic('d', '2026-11-03')];

  it('order the chips by topics, then latest topic, then name, and show none without a stream', () => {
    const info = infoWith([inStream('old', 'Alpha', ['a']), inStream('new', 'Zulu', ['c']), inStream('two', 'Two', ['a', 'b', 'elsewhere']), inStream('away', 'Away', ['elsewhere'])]);
    const view = filterTopics(topics, info, ['old', 'gone']);
    expect(view.streams.map((s) => [s.id, s.count])).toEqual([['two', 2], ['new', 1], ['old', 1]]);
    expect(view.none).toBe(1);
    expect(view.selected).toEqual(['old']);
    expect([...view.shown!]).toEqual(['a']);
    expect([...filterTopics(topics, info, [NO_STREAM]).shown!]).toEqual(['d']);
    for (const none of [infoWith([]), infoWith(null), { ...info, state: 'unreadable' as const }]) {
      expect(filterTopics(topics, none, ['old'])).toEqual({ streams: [], none: null, selected: [], shown: null });
    }
  });

  it('prune the tree and leave it as it is without a filter', () => {
    const tree = buildTimeline(topics, '2026-12-10', 'en');
    expect(filterTimeline(tree, null)).toBe(tree);
    const pruned = filterTimeline(tree, new Set(['d']));
    expect(pruned.map((n) => [n.id, n.topicCount])).toEqual([[tree.at(-1)!.id, 1]]);
    expect(pruned[0].meta).toBe('1 topic');
  });

  it('keep a color not waited for only while its stream has a topic, and hand none out until the visible ones are known', () => {
    const prev: StreamColors = new Map([['big', 'navy'], ['gone', 'blue']]);
    const info = infoWith(TOPIC_STREAMS);
    expect([...assignColors(prev, [], info)]).toEqual([['big', 'navy']]);
    expect(assignColors(prev, [], infoWith(null))).toBe(prev);
    expect([...assignColors(prev, [], info, [])]).toEqual([]);
  });
});
