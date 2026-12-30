// @vitest-environment jsdom
// The streams of the waiting items: which one an item shows, the tag on the card and the slide, and the cards under their streams.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidePanel } from '../../src/renderer/SidePanel';
import { WaitingFocus } from '../../src/renderer/WaitingFocus';
import { buildDeck } from '../../src/renderer/focus-logic';
import { groupWaiting } from '../../src/renderer/panel-logic';
import { pendingStore } from '../../src/renderer/pending-send';
import { streamWaiting } from '../../src/renderer/streams-logic';
import { groupByStream, openStreams, STREAM_COLORS, streamColors, streamOfItem } from '../../src/renderer/waiting-streams-logic';
import type { StreamsInfo } from '../../src/shared/streams';
import type { WaitingEntry, WaitingGroupBy, WaitingItem } from '../../src/shared/types';
import { heldOf } from './held';
import { infoOf, stream, waitingItem } from './streams-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Open: flour (it lists A2, and A3 whose marker says otherwise) and shop. Closed: oven, and old, merged into flour.
const OPEN = [stream('flour', 'Flour contract', '2026-12-20', { items: ['A2', 'A3', 'A5', 'A6'] }), stream('shop', 'Second shop')];
const INFO = infoOf(OPEN, { aliases: { flour: 'flour', shop: 'shop', oven: 'oven', old: 'flour' } });

describe('the stream of an item', () => {
  const slugOf = (item: WaitingItem, info: StreamsInfo | null = INFO, closing?: Set<string>) => streamOfItem(item, info, closing)?.slug ?? null;

  it.each([
    ['a marker on an open stream', 'A1', 'shop', 'shop'],
    ['a marker on a stream merged into an open one', 'A1', 'old', 'flour'],
    ['no marker, listed under "To tag"', 'A2', undefined, 'flour'],
    ['no marker, not listed', 'A1', undefined, null],
    ['the marker and the list disagree: the marker wins', 'A3', 'shop', 'shop'],
    ['a marker on a closed stream', 'A1', 'oven', null],
    ['a marker on a closed stream, listed by an open one: the marker still wins', 'A5', 'oven', null],
    ['a marker on an unknown stream', 'A1', 'nobody', null],
    ['a marker that is a name of every object', 'A1', 'constructor', null],
    ['a marker nobody knows, listed by an open one', 'A6', 'nobody', 'flour'],
  ])('%s', (_what, code, marker, expected) => {
    const item = waitingItem(code, { stream: marker });
    expect(slugOf(item)).toBe(expected);
    // The view of a stream lists exactly the items that show it.
    const views = OPEN.filter((s) => streamWaiting([item], INFO.aliases, s.slug, s.items).length > 0).map((s) => s.slug);
    expect(views).toEqual(expected ? [expected] : []);
  });

  it('is none while the streams are not read, hidden or unreadable, or while the stream is closing', () => {
    const item = waitingItem('A1', { stream: 'flour' });
    expect(slugOf(item, null)).toBeNull();
    expect(slugOf(item, { ...INFO, state: 'hidden' })).toBeNull();
    expect(slugOf(item, { ...INFO, state: 'unreadable' })).toBeNull();
    expect(slugOf(item, INFO, new Set(['flour']))).toBeNull();
    expect(openStreams(INFO, new Set(['flour'])).map((s) => s.slug)).toEqual(['shop']);
    expect(openStreams({ ...INFO, state: 'hidden' })).toEqual([]);
    expect(openStreams(null)).toEqual([]);
  });

  it('is never the one of the parent', () => {
    expect(slugOf(waitingItem('B2', { parent: 'B1' }))).toBeNull();
  });
});

describe('the colour of a stream', () => {
  const opened = (slug: string, day: string) => stream(slug, slug, '2026-12-20', { opened: day });
  const four = [opened('d', '2026-10-04'), opened('b', '2026-10-02'), opened('c', '2026-10-03'), opened('a', '2026-10-01')];
  it('follows the order they were opened in, whatever the order of the section', () => {
    expect([...streamColors(infoOf(four))]).toEqual(['a', 'b', 'c', 'd'].map((slug, i) => [slug, STREAM_COLORS[i]]));
    expect([...streamColors(infoOf([...four].reverse()))]).toEqual([...streamColors(infoOf(four))]);
  });
  it('stays when a new stream opens, which takes the next colour or starts over', () => {
    const more = streamColors(infoOf([opened('new', '2026-12-01'), ...four]));
    for (const [slug, color] of streamColors(infoOf(four))) expect(more.get(slug)).toBe(color);
    expect(more.get('new')).toBe(STREAM_COLORS[0]);
  });
  it('is none while the streams are not read', () => expect(streamColors(null).size).toBe(0));
});

const ITEMS: WaitingItem[] = [
  waitingItem('B1', { urgency: 'low' }),
  waitingItem('B2', { urgency: 'low', stream: 'shop' }),
  waitingItem('B3', { stream: 'flour' }),
  waitingItem('B4', { parent: 'B3', stream: 'shop' }),
  waitingItem('B5', { parent: 'B3' }),
  waitingItem('B6', { urgency: 'high', stream: 'shop' }),
];

describe('the cards under their streams', () => {
  const grouped = (items: WaitingItem[], open = OPEN) =>
    groupByStream(groupWaiting(items), open, (g) => streamOfItem(g.item, INFO)).map((g) => [g.stream?.slug ?? null, g.rows.map((r) => [r.item.code, ...r.children.map((c) => c.code)].join('+'))]);

  it('follows the order of the open streams, "no stream" last; inside, the pending order, a child with its parent', () => {
    expect(grouped(ITEMS)).toEqual([['flour', ['B3+B4+B5']], ['shop', ['B6', 'B2']], [null, ['B1']]]);
  });
  it('leaves out a stream with no item, and "no stream" when every item has one', () => {
    expect(grouped([ITEMS[1]])).toEqual([['shop', ['B2']]]);
    expect(grouped([])).toEqual([]);
  });
  it('loses no row whose stream is not among the open ones', () => {
    expect(grouped(ITEMS, [OPEN[1]])).toEqual([['shop', ['B6', 'B2']], [null, ['B1', 'B3+B4+B5']]]);
  });
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  (window as unknown as { coa: unknown }).coa = { openExternal: vi.fn() };
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  pendingStore.clear();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const noop = () => undefined;
const onOpen = vi.fn();
const onOpenItem = vi.fn();
const onGroup = vi.fn();
const panel = (info: StreamsInfo | null, groupBy: WaitingGroupBy | undefined, waiting: WaitingEntry[] = ITEMS, closing = new Set<string>()) => {
  for (const f of [onOpen, onOpenItem, onGroup]) f.mockClear();
  act(() => root.render(
    <SidePanel
      orgId="o1" cosName="Ada" waiting={waiting} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} onAnswer={noop} onChat={noop} onOpenChart={noop} held={heldOf('o1', [])} revealWaiting={0}
      onOpenItem={onOpenItem} onOpenFocus={noop} waitingGroupBy={groupBy} onGroupWaiting={onGroup}
      streams={{ orgId: 'o1', cosName: 'Ada', info, openSlug: null, closing, onOpen, onRefresh: async () => undefined }}
    />,
  ));
};
const section = () => document.querySelector<HTMLElement>('.ds-waiting-list')!;
const choice = (word: 'Urgency' | 'Stream') => [...section().querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Group by"] button')].find((b) => b.textContent === word) ?? null;
const titleOfHead = (h: Element) => h.querySelector('.ds-waiting-group-head__title')!.textContent;
const headings = () => [...section().querySelectorAll('[data-waiting-stream]')].map(titleOfHead);
const headOf = (slug: string) => section().querySelector<HTMLElement>(`[data-waiting-stream="${slug}"]`)!;
const countOf = (slug: string) => headOf(slug).querySelector('.ds-waiting-group-head__count')?.textContent ?? null;
/** The top cards and the headings, in the order of the page. */
const rows = () => [...section().querySelectorAll('.ds-waiting-list__item')].map((li) => li.querySelector('.ds-waiting-group-head__title')?.textContent ?? li.querySelector('.ds-waiting-card__title')?.textContent?.trim());
const tagIn = (root_: ParentNode, title: string) => root_.querySelector<HTMLButtonElement>(`button[aria-label="Open stream: ${title}"]`);
const cardOf = (title: string) => [...section().querySelectorAll<HTMLElement>('.ds-waiting-card')].find((c) => c.querySelector('.ds-waiting-card__title')?.textContent === title)!;
const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));

describe('the panel', () => {
  it('shows the stream as a tag that opens it and not the item; a child shows its own or none', () => {
    panel(INFO, 'urgency');
    const tag = tagIn(cardOf('Item B6'), 'Second shop')!;
    expect(tag.textContent).toBe('Second shop');
    click(tag);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('shop');
    expect(onOpenItem).not.toHaveBeenCalled();
    expect(tagIn(cardOf('Item B4'), 'Second shop')).not.toBeNull();
    expect(cardOf('Item B5').querySelector('.ds-chip--action')).toBeNull();
    expect(cardOf('Item B1').querySelector('.ds-chip--action')).toBeNull();
  });

  it('by urgency, the default, is the one list in the pending order, with no heading', () => {
    for (const by of [undefined, 'urgency'] as const) {
      panel(INFO, by);
      expect(rows()).toEqual(['Item B6', 'Item B1', 'Item B2', 'Item B3']);
      expect(choice('Urgency')!.getAttribute('aria-pressed')).toBe('true');
      expect(choice('Stream')!.getAttribute('aria-pressed')).toBe('false');
    }
    click(choice('Stream')!);
    expect(onGroup).toHaveBeenCalledExactlyOnceWith('stream');
  });

  it('by stream puts the cards under the open streams, "No stream" last, and counts the same', () => {
    panel(INFO, 'stream');
    expect(rows()).toEqual(['Flour contract', 'Item B3', 'Second shop', 'Item B6', 'Item B2', 'No stream', 'Item B1']);
    expect(section().querySelector('.ds-section-head__badge')!.textContent).toBe('6');
    expect(['flour', 'shop', ''].map(countOf)).toEqual(['3', '2', '1']);
    expect(choice('Stream')!.getAttribute('aria-pressed')).toBe('true');
    click(choice('Urgency')!);
    expect(onGroup).toHaveBeenCalledExactlyOnceWith('urgency');
  });

  it('a heading opens its stream and has the dot of its tags; "No stream" is plain text', () => {
    panel(INFO, 'urgency');
    const dot = (el: Element) => el.querySelector<HTMLElement>('.ds-look-dot')?.style.backgroundColor;
    const onTag = dot(tagIn(cardOf('Item B6'), 'Second shop')!);
    panel(INFO, 'stream');
    expect(onTag).toMatch(/^var\(--color-look-/);
    expect(dot(headOf('shop'))).toBe(onTag);
    const button = headOf('shop').querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Open stream: Second shop, 2 waiting on you');
    click(button);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('shop');
    expect(headOf('').querySelector('button, .ds-look-dot')).toBeNull();
  });

  it('by stream a card has no tag under its own stream; a child of another stream keeps its own', () => {
    panel(INFO, 'stream');
    const tags = [...section().querySelectorAll('.ds-chip--action')].map((tag) => [tag.closest('.ds-waiting-card')!.querySelector('.ds-waiting-card__title')!.textContent, tag.textContent]);
    expect(tags).toEqual([['Item B4', 'Second shop']]);
  });

  it('puts a line it cannot read under "No stream", never under the last stream', () => {
    panel(INFO, 'stream', [ITEMS[1], { unparsed: '- A broken line' }]);
    expect(rows()).toEqual(['Second shop', 'Item B2', 'No stream', 'A broken line']);
  });

  it.each([
    ['not read yet', null],
    ['hidden', { ...INFO, state: 'hidden' as const }],
    ['unreadable', { ...INFO, state: 'unreadable' as const }],
    ['with none open', infoOf([])],
  ])('streams %s: no control, no tag and the plain list, also with "stream" saved', (_what, info) => {
    panel(info, 'stream');
    expect(choice('Stream')).toBeNull();
    expect(headings()).toEqual([]);
    expect(section().querySelector('.ds-chip--action')).toBeNull();
    expect(rows()).toEqual(['Item B6', 'Item B1', 'Item B2', 'Item B3']);
  });

  it('a stream that is closing has no heading and no tag, as in the Streams section', () => {
    panel(INFO, 'stream', ITEMS, new Set(['flour']));
    expect(headings()).toEqual(['Second shop', 'No stream']);
    expect(tagIn(section(), 'Flour contract')).toBeNull();
  });

  it('keeps the card of an answered item under its stream while it leaves', () => {
    panel(INFO, 'stream');
    act(() => void pendingStore.start('o1', 'B6', 'done', undefined, noop));
    panel(INFO, 'stream', ITEMS.filter((i) => i.code !== 'B6'));
    const order = rows();
    expect(order.slice(order.indexOf('Second shop'), order.indexOf('No stream'))).toEqual(['Second shop', 'Item B6', 'Item B2']);
    expect(headings()).toEqual(['Flour contract', 'Second shop', 'No stream']);
  });
});

describe('the focus view', () => {
  it('shows the tag on the slide, opens the stream from it, and keeps its own order', () => {
    const onOpenStream = vi.fn();
    act(() => root.render(<WaitingFocus open orgId="o-focus" items={ITEMS} onClose={noop} onReply={noop} streamOf={(i) => streamOfItem(i, INFO)} onOpenStream={onOpenStream} />));
    const slide = () => document.querySelector<HTMLElement>('[aria-roledescription="slide"]:not([inert])')!;
    expect(slide().getAttribute('aria-label')).toBe('1 of 6: Item B6');
    click(tagIn(slide(), 'Second shop')!);
    expect(onOpenStream).toHaveBeenCalledExactlyOnceWith('shop');
    expect(buildDeck(ITEMS, new Set()).map((i) => i.code)).toEqual(['B6', 'B1', 'B2', 'B3', 'B4', 'B5']);
  });
});
