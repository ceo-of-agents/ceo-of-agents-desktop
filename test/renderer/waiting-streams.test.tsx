// @vitest-environment jsdom
// The streams of the waiting items: which one an item shows, its color, what the stream filter shows, and the panel and focus view.
import { act, createElement, forwardRef, StrictMode, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { streamColorNames } from '@ceo-of-agents/design-system';
import { SidePanel } from '../../src/renderer/SidePanel';
import { WaitingFocus } from '../../src/renderer/WaitingFocus';
import { pendingStore } from '../../src/renderer/pending-send';
import { streamWaiting } from '../../src/renderer/streams-logic';
import { useStreamColors, useStreamSelection } from '../../src/renderer/useWaitingStreams';
import { assignColors, filterWaiting, loadColors, NO_STREAM, openStreams, pruneSelection, saveColors, shownCodes, streamName, streamOfItem, type StreamColors } from '../../src/renderer/waiting-streams-logic';
import type { ScheduledProblem } from '../../src/shared/scheduled';
import type { StreamsInfo } from '../../src/shared/streams';
import type { OrgView, WaitingEntry, WaitingItem } from '../../src/shared/types';
import { countOnYou } from '../../src/shared/waiting';
import { heldOf } from './held';
import { infoOf, stream, streams as manyStreams, waitingItem } from './streams-sample';

// The list itself, unchanged; its `filterKey` is noted at each render.
const { filterKeys } = vi.hoisted(() => ({ filterKeys: [] as (string | undefined)[] }));
vi.mock('@ceo-of-agents/design-system', async (importOriginal) => {
  const real = await importOriginal<typeof import('@ceo-of-agents/design-system')>();
  const WaitingList = forwardRef<HTMLElement, ComponentProps<typeof real.WaitingList>>((props, ref) => {
    filterKeys.push(props.filterKey);
    return createElement(real.WaitingList, { ...props, ref });
  });
  return { ...real, WaitingList };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Open: flour (it lists A2, and A3 whose marker says otherwise) and shop. Closed: oven, and old, merged into flour.
const OPEN = [stream('flour', 'Flour contract', '2026-12-20', { items: ['A2', 'A3', 'A5'] }), stream('shop', 'Second shop')];
const INFO = infoOf(OPEN, { aliases: { flour: 'flour', shop: 'shop', oven: 'oven', old: 'flour' } });
// B6 (shop, urgent), B1 (none), B2 (shop) with children B4 (shop) and B5 (none), B3 (flour).
const ITEMS: WaitingItem[] = [
  waitingItem('B1'),
  waitingItem('B2', { stream: 'shop' }),
  waitingItem('B3', { stream: 'flour' }),
  waitingItem('B4', { stream: 'shop', parent: 'B2' }),
  waitingItem('B5', { parent: 'B2' }),
  waitingItem('B6', { stream: 'shop', urgency: 'high' }),
];
const problem = (taskId: string): ScheduledProblem => ({ taskId, name: taskId, kind: 'failed', key: 'k', owner: 'cos' }) as ScheduledProblem;
const UNREAD: WaitingEntry = { unparsed: '- A broken line' };

const view = (waiting: readonly WaitingEntry[], selected: string[] = [], problems: ScheduledProblem[] = [], info: StreamsInfo | null = INFO, closing?: Set<string>) => filterWaiting(waiting, problems, info, closing, selected);

describe('the stream of an item', () => {
  const slugOf = (item: WaitingItem, info: StreamsInfo | null = INFO, closing?: Set<string>) => streamOfItem(item, info, closing)?.slug ?? null;

  it.each([
    ['a marker on an open stream', 'A1', 'shop', 'shop'],
    ['a marker on a stream merged into an open one', 'A1', 'old', 'flour'],
    ['no marker, listed under "To tag"', 'A2', undefined, 'flour'],
    ['no marker, not listed', 'A1', undefined, null],
    ['a marker nobody knows on a listed code', 'A5', 'nope', 'flour'],
    ['a marker on a closed stream, listed or not', 'A3', 'oven', null],
    ['a marker named like an object property', 'A1', 'constructor', null],
  ])('%s', (_what, code, marker, slug) => {
    expect(slugOf(waitingItem(code, { stream: marker }))).toBe(slug);
  });

  it('is the one whose view lists the item', () => {
    const all = ['A1', 'A2', 'A3', 'A5'].map((code, i) => waitingItem(code, { stream: [undefined, 'shop', 'old', 'nope'][i] }));
    for (const s of OPEN) expect(streamWaiting(all, INFO.aliases, s.slug, s.items).map((i) => i.code)).toEqual(all.filter((i) => slugOf(i) === s.slug).map((i) => i.code));
  });

  it('is none until the streams are read, and for a stream that is closing', () => {
    const item = waitingItem('A1', { stream: 'shop' });
    for (const info of [null, { ...INFO, state: 'hidden' as const }, { ...INFO, state: 'unreadable' as const }]) {
      expect(slugOf(item, info)).toBeNull();
      expect(openStreams(info)).toEqual([]);
    }
    expect(slugOf(item, INFO, new Set(['shop']))).toBeNull();
  });
});

const NO_COLORS: StreamColors = new Map();
const eight = manyStreams(8);
const info8 = infoOf(eight);
const on = (slug: string, since = '2026-12-01', code = `A-${slug}`) => waitingItem(code, { stream: slug, since });
const colorsOf = (colors: StreamColors) => Object.fromEntries(colors);

describe('the colors', () => {
  it('gives six different colors, and the seventh stays neutral when one frees', () => {
    const items = eight.slice(0, 7).map((s, i) => on(s.slug, `2026-12-0${i + 1}`));
    const first = assignColors(NO_COLORS, items, info8);
    expect([...first.values()]).toEqual([...streamColorNames, null]);
    const freed = assignColors(first, items.slice(1), info8);
    expect(freed.has('s1')).toBe(false);
    expect(freed.get('s7')).toBeNull();
    // The next to start takes the free one, not the neutral one.
    expect(assignColors(freed, [...items.slice(1), on('s8')], info8).get('s8')).toBe(streamColorNames[0]);
    // With nothing waiting it is freed, and takes a color when it comes back.
    const without = assignColors(freed, items.slice(1, 6), info8);
    expect(without.has('s7')).toBe(false);
    expect(assignColors(without, items.slice(1), info8).get('s7')).toBe(streamColorNames[0]);
  });

  it('serves several at once by the longest wait, an unknown day last, then by slug', () => {
    const items = [waitingItem('A1', { stream: 's1', since: null }), on('s4', '2026-12-05'), on('s2', '2026-12-05'), on('s3', '2026-12-09'), waitingItem('A2', { stream: 's3', since: '2026-12-01' })];
    expect([...assignColors(NO_COLORS, items, info8).keys()]).toEqual(['s3', 's2', 's4', 's1']);
  });

  it('keeps the same map while nothing changes, and counts each item in its own stream', () => {
    const items = [waitingItem('P', { stream: 's1', action: 'wait' }), waitingItem('C', { stream: 's2', parent: 'P' })];
    const first = assignColors(NO_COLORS, items, info8);
    expect(colorsOf(first)).toEqual({ s2: 'blue' });
    expect(assignColors(first, items, info8)).toBe(first);
    expect(assignColors(first, [], { ...info8, state: 'unreadable' })).toBe(first);
  });

  it('leaves a stream whose page cannot be read with what it has', () => {
    const first = assignColors(NO_COLORS, [on('s1')], info8);
    const broken = infoOf([{ ...eight[0], unreadable: true }]);
    expect(assignColors(first, [], broken)).toBe(first);
  });

  it('is stored per org, and drops what is not usable', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveColors(storage, 'o1', new Map([['flour', 'pink'], ['shop', null]]));
    expect(colorsOf(loadColors(storage, 'o1'))).toEqual({ flour: 'pink', shop: null });
    expect(colorsOf(loadColors(storage, 'o2'))).toEqual({});
    store.set('coa.streamColors.o2', JSON.stringify({ a: 'blue', b: 'blue', c: 'teal', 'Not A Slug': 'lime', d: 3, e: 'plum' }));
    expect(colorsOf(loadColors(storage, 'o2'))).toEqual({ a: 'blue', e: 'plum' });
    for (const bad of ['{', 'null', '[1]', '"blue"']) {
      store.set('coa.streamColors.o2', bad);
      expect(colorsOf(loadColors(storage, 'o2'))).toEqual({});
    }
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(colorsOf(loadColors(broken, 'o1'))).toEqual({});
    expect(() => saveColors(broken, 'o1', NO_COLORS)).not.toThrow();
  });
});

describe('the colors of streams visible elsewhere', () => {
  const waitingOn = (...slugs: string[]) => slugs.map((slug, i) => on(slug, `2026-12-0${i + 1}`));
  const assign = (prev: StreamColors, slugs: string[], others: string[] = []) => assignColors(prev, waitingOn(...slugs), info8, others);
  const [c1, c2, c3, c4, c5, c6] = streamColorNames;
  const six = ['s1', 's2', 's3', 's4', 's5', 's6'];

  it('come after the waiting ones, in their order', () => {
    expect(colorsOf(assign(NO_COLORS, ['s1', 's2'], ['s4', 's3', 's1']))).toEqual({ s1: c1, s2: c2, s4: c3, s3: c4 });
  });

  it('keep the color they have, also the one they had while they waited', () => {
    const first = assign(NO_COLORS, ['s1', 's2']);
    const after = assign(first, ['s1'], ['s3', 's2']);
    expect(colorsOf(after)).toEqual({ s1: c1, s2: c2, s3: c3 });
    expect(assign(after, ['s1'], ['s2', 's3'])).toBe(after);
  });

  it('are left out without a free color, and take one later', () => {
    const full = assign(NO_COLORS, six, ['s7', 's8']);
    expect([...full.keys()]).toEqual(six);
    expect(colorsOf(assign(full, six.slice(1), ['s7', 's8']))).toEqual({ s2: c2, s3: c3, s4: c4, s5: c5, s6: c6, s7: c1 });
  });

  it('give the color of the last one to a stream that starts to wait', () => {
    const others = ['s3', 's4', 's5', 's6', 's7'];
    const first = assign(NO_COLORS, ['s1', 's2'], others);
    expect(first.has('s7')).toBe(false);
    const after = assign(first, ['s1', 's2', 's8'], others);
    expect(colorsOf(after)).toEqual({ s1: c1, s2: c2, s3: c3, s4: c4, s5: c5, s8: c6 });
    expect(assign(after, ['s1', 's2', 's8'], others)).toBe(after);
    // The next one takes from the last that still has a color.
    expect(colorsOf(assign(after, ['s1', 's2', 's8', 's7'], others))).toEqual({ s1: c1, s2: c2, s3: c3, s4: c4, s7: c5, s8: c6 });
  });

  it('never give a neutral stream that already waits a color', () => {
    const seven = [...six, 's7'];
    const full = assign(NO_COLORS, seven);
    expect(full.get('s7')).toBeNull();
    const freed = assign(full, seven.slice(1), ['s8']);
    expect(freed.get('s7')).toBeNull();
    expect(freed.get('s8')).toBe(c1);
    expect(assign(freed, seven.slice(1), ['s8'])).toBe(freed);
    // Once it waits no more it is one of the others: nothing stored without a color, one taken when free.
    expect(assign(full, six, ['s7']).has('s7')).toBe(false);
    expect(assign(full, seven.slice(1, 6), ['s7']).get('s7')).toBe(c1);
  });

  it('lose the color when no longer visible, and keep it when they start to wait', () => {
    const first = assign(NO_COLORS, ['s1'], ['s2', 's3']);
    expect(colorsOf(assign(first, ['s1'], ['s3']))).toEqual({ s1: c1, s3: c3 });
    expect(assign(first, ['s1', 's3'], ['s2', 's3'])).toBe(first);
  });

  it('count as waiting for the first time when they had none: a free color, or one of the others', () => {
    const others = ['s1', 's2', 's3', 's4', 's5', 's6', 's7'];
    const full = assign(NO_COLORS, [], others);
    expect(full.has('s7')).toBe(false);
    expect(colorsOf(assign(full, ['s7'], others))).toEqual({ s1: c1, s2: c2, s3: c3, s4: c4, s5: c5, s7: c6 });
    expect(assign(assign(NO_COLORS, [], ['s1']), ['s7'], ['s1', 's7']).get('s7')).toBe(c2);
    // With nobody left to take from, neutral.
    expect(assign(assign(NO_COLORS, six), [...six, 's7'], ['s7']).get('s7')).toBeNull();
  });

  it('hold through a random run of readings', () => {
    let seed = 20261230;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const ten = manyStreams(10);
    const info = infoOf(ten);
    const slugs = ten.map((s) => s.slug);
    let prev = NO_COLORS;
    let waitedBefore = new Set<string>();
    for (let step = 0; step < 2000; step++) {
      // Mostly a small change from the reading before, sometimes a whole new one.
      const share = random();
      const waits = new Set(slugs.filter((slug) => (random() < 0.8 ? waitedBefore.has(slug) : random() < share)));
      const others = slugs.filter(() => random() < 0.4).sort(() => random() - 0.5);
      const items = [...waits].map((slug) => on(slug));
      const next = assignColors(prev, items, info, others);
      const used = [...next.values()].filter((c) => c !== null);
      expect(new Set(used).size).toBe(used.length);
      expect(used.length).toBeLessThanOrEqual(6);
      for (const slug of waits) {
        expect(next.has(slug)).toBe(true);
        if (waitedBefore.has(slug)) expect(next.get(slug)).toBe(prev.get(slug));
        else if (prev.get(slug)) expect(next.get(slug)).toBe(prev.get(slug));
      }
      for (const [slug, color] of next) if (!waits.has(slug)) expect(others.includes(slug) && color !== null).toBe(true);
      expect(assignColors(next, items, info, others)).toBe(next);
      prev = next;
      waitedBefore = waits;
    }
  });
});

describe('the filter', () => {
  it('counts each item in its own stream, and the chips add up to the header', () => {
    const items = [...ITEMS, waitingItem('W', { action: 'wait' }), waitingItem('W1', { parent: 'W', stream: 'flour' })];
    const v = view([...items, UNREAD], [], [problem('t1')]);
    expect(v.streams.map((s) => [s.id, s.label, s.count])).toEqual([['shop', 'Second shop', 3], ['flour', 'Flour contract', 2]]);
    expect(v.none).toBe(3);
    expect(v.streams.reduce((n, s) => n + s.count, v.none!)).toBe(countOnYou([...items, UNREAD], [problem('t1')]));
  });

  it('orders by count, then longest wait, then name, whatever is on', () => {
    const items = [on('s1', '2026-12-09'), on('s2', '2026-12-02'), on('s3', '2026-12-09')];
    const order = (selected: string[]) => view(items, selected, [], info8).streams.map((s) => s.id);
    expect(order([])).toEqual(['s2', 's1', 's3']);
    expect(order(['s3'])).toEqual(['s2', 's1', 's3']);
  });

  it('shows no chip without a waiting stream, and "No stream" for unread lines alone', () => {
    expect(view([waitingItem('B1'), UNREAD]).streams).toEqual([]);
    expect(view([waitingItem('B1'), UNREAD]).none).toBeNull();
    expect(view([on('shop'), UNREAD]).none).toBe(0);
    expect(view([on('shop')]).none).toBeNull();
  });

  it('shows a group whole when it or a child matches, with several chips on', () => {
    const v = view(ITEMS, ['flour', NO_STREAM]);
    // B2 is shop, its child B5 has no stream: the whole group is shown.
    expect([...shownCodes(ITEMS, v)!].sort()).toEqual(['B1', 'B2', 'B3', 'B4', 'B5']);
    expect([v.hidden, v.hiddenUrgent, v.showsOther]).toEqual([1, 1, true]);
    const flour = view([...ITEMS, UNREAD], ['flour'], [problem('t1')]);
    expect([flour.hidden, flour.hiddenUrgent, flour.showsOther, flour.hidesUnread]).toEqual([6, 1, false, true]);
    expect(shownCodes(ITEMS, view(ITEMS))).toBeNull();
  });

  it('says when only lines it could not read are hidden', () => {
    const v = view([on('shop'), UNREAD], ['shop']);
    expect([v.hidden, v.hidesUnread]).toEqual([0, true]);
  });

  it('drops an emptied stream from the selection, but not one that is closing or not read', () => {
    const selected = ['flour', 'shop'];
    const without = ITEMS.filter((i) => i.code !== 'B3');
    expect(pruneSelection(selected, without, [], INFO)).toEqual(['shop']);
    expect(pruneSelection(selected, ITEMS, [], INFO)).toBe(selected);
    expect(pruneSelection(selected, [], [], { ...INFO, state: 'unreadable' })).toBe(selected);
    expect(pruneSelection([NO_STREAM], [on('shop')], [], INFO)).toEqual([]);
    expect(view(ITEMS, ['flour'], [], INFO, new Set(['flour'])).selected).toEqual([]);
  });
});

let host: HTMLDivElement;
let root: Root;
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  Object.assign(window, { coa: { openExternal: vi.fn() } });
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

const viewOf = (waiting: WaitingEntry[], extra: Partial<OrgView> = {}): OrgView => ({
  org: { id: 'o1', path: '/o1', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null },
  departments: [], waiting, frameworkVersion: null, codePrefix: '', scheduledProblems: [], ...extra,
});

const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));

describe('the colors in the app', () => {
  let got: StreamColors;
  function Probe({ orgId, orgView, info }: { orgId: string; orgView?: OrgView; info: StreamsInfo | null }) {
    got = useStreamColors(orgId, orgView, info);
    return null;
  }
  const show = (orgId: string, orgView: OrgView | undefined, info: StreamsInfo | null) => act(() => root.render(<StrictMode><Probe orgId={orgId} orgView={orgView} info={info} /></StrictMode>));

  it('frees nothing while the list or the streams are not read, and is the same after a restart, per org', () => {
    show('o1', viewOf([on('flour', '2026-12-02'), on('shop', '2026-12-01')]), INFO);
    const first = { shop: 'blue', flour: 'pink' };
    expect(colorsOf(got)).toEqual(first);
    for (const [orgView, info] of [[undefined, INFO], [viewOf([]), null], [viewOf([]), { ...INFO, state: 'unreadable' }], [viewOf([], { orgUnreadable: true }), INFO], [viewOf([], { waitingUnreadable: true }), INFO]] as const) {
      show('o1', orgView, info);
      expect(colorsOf(got)).toEqual(first);
    }
    show('o2', viewOf([on('flour')]), INFO);
    expect(colorsOf(got)).toEqual({ flour: 'blue' });
    act(() => root.unmount());
    root = createRoot(host);
    // After a restart the longer wait is no longer what decides.
    show('o1', viewOf([on('flour', '2026-11-01'), on('shop', '2026-12-01')]), INFO);
    expect(colorsOf(got)).toEqual(first);
    show('o1', viewOf([on('flour')]), INFO);
    expect(JSON.parse(store.get('coa.streamColors.o1')!)).toEqual({ flour: 'pink' });
    expect(JSON.parse(store.get('coa.streamColors.o2')!)).toEqual({ flour: 'blue' });
  });
});

const noop = () => undefined;
const onOpen = vi.fn();
const onOpenItem = vi.fn();

interface PanelProps { waiting?: WaitingEntry[]; info?: StreamsInfo | null; closing?: Set<string>; problems?: ScheduledProblem[] }
function Panel({ waiting = ITEMS, info = INFO, closing = new Set<string>(), problems }: PanelProps) {
  const orgView = viewOf(waiting, { scheduledProblems: problems ?? [] });
  const colors = useStreamColors('o1', orgView, info);
  const [selected, select] = useStreamSelection('o1', orgView, info);
  return (
    <SidePanel
      orgId="o1" cosName="Ada" waiting={waiting} scheduledProblems={problems} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} onAnswer={noop} onChat={noop} onOpenChart={noop} held={heldOf('o1', [])} revealWaiting={0}
      onOpenItem={onOpenItem} onOpenFocus={noop} streamColors={colors} selectedStreams={selected} onSelectStreams={select}
      streams={{ orgId: 'o1', cosName: 'Ada', info, openSlug: null, closing, onOpen, onRefresh: async () => undefined }}
    />
  );
}
const panel = (props: PanelProps = {}) => {
  onOpen.mockClear();
  onOpenItem.mockClear();
  act(() => root.render(<StrictMode><Panel {...props} /></StrictMode>));
};
const section = () => document.querySelector<HTMLElement>('.ds-waiting-list')!;
const chips = () => [...section().querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Filter by stream"] button')];
const chip = (name: string) => chips().find((b) => b.textContent!.startsWith(name))!;
const pressed = () => chips().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
const hiddenLine = () => section().querySelector('.ds-filter-status [role="status"]');
const titles = () => [...section().querySelectorAll('.ds-waiting-card__title')].map((x) => x.textContent!.trim()).filter((x) => x.startsWith('Item'));
const cardOf = (title: string) => [...section().querySelectorAll<HTMLElement>('.ds-waiting-card')].find((c) => c.querySelector('.ds-waiting-card__title')?.textContent === title)!;
const labelIn = (root_: ParentNode, name: string) => root_.querySelector<HTMLButtonElement>(`button[aria-label="Open stream: ${name}"]`);
const ownLabel = (title: string) => [...cardOf(title).querySelectorAll('.ds-chip--action')].find((b) => b.closest('.ds-waiting-card') === cardOf(title)) ?? null;
const badge = () => section().querySelector('.ds-section-head__badge')!.textContent;

describe('the panel', () => {
  it('labels a card with its stream in its color, and the label opens the stream and not the item', () => {
    panel();
    const label = ownLabel('Item B6') as HTMLButtonElement;
    expect(label.textContent).toBe(streamName(OPEN[1]));
    expect(label.classList.contains('ds-chip--stream-pink')).toBe(true);
    expect(label.tabIndex).toBe(0);
    expect(chip('Second shop').classList.contains('ds-chip--stream-pink')).toBe(true);
    expect(chip('Second shop').querySelector('.ds-stream-chip__name')!.textContent).toBe(label.textContent);
    click(label);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('shop');
    expect(onOpenItem).not.toHaveBeenCalled();
    // A child shows its own stream or none.
    expect(ownLabel('Item B5')).toBeNull();
    expect(ownLabel('Item B1')).toBeNull();
    click(labelIn(cardOf('Item B4'), 'Second shop')!);
    expect(onOpen).toHaveBeenLastCalledWith('shop');
    expect(onOpenItem).not.toHaveBeenCalled();
  });

  it('gives the list a key that follows the applied selection', () => {
    panel();
    expect(filterKeys.at(-1)).toBe('');
    click(chip('Second shop'));
    expect(filterKeys.at(-1)).toBe('shop');
    click(chip('Flour contract'));
    expect(filterKeys.at(-1)!.split(' ').sort()).toEqual(['flour', 'shop']);
    click(chip('Second shop'));
    click(chip('Flour contract'));
    expect(filterKeys.at(-1)).toBe('');
  });

  it('filters by the chips that are on, says what is hidden, and keeps the header count', () => {
    panel();
    expect(chips().map((b) => b.textContent)).toEqual(['All', 'Second shop 3', 'Flour contract 1', 'No stream 2']);
    expect(hiddenLine()!.textContent).toBe('');
    const status = hiddenLine();
    click(chip('Flour'));
    expect(titles()).toEqual(['Item B3']);
    expect(hiddenLine()).toBe(status);
    expect(status!.textContent).toBe('5 hidden, 1 urgent.');
    expect(badge()).toBe('6');
    click(chip('No stream'));
    expect(titles()).toEqual(['Item B1', 'Item B2', 'Item B4', 'Item B5', 'Item B3']);
    expect(status!.textContent).toBe('1 hidden, 1 urgent.');
    expect(chips().map((b) => b.textContent!.replace(/^\W+/, ''))).toEqual(['All', 'Second shop 3', 'Flour contract 1', 'No stream 2']);
  });

  it('"Show all" clears the filter and leaves the focus on "All"', () => {
    panel();
    click(chip('Flour'));
    const all = [...section().querySelectorAll('button')].find((b) => b.textContent === 'Show all')!;
    click(all);
    expect(pressed()).toEqual(['All']);
    expect(document.activeElement).toBe(chip('All'));
    expect(titles()).toHaveLength(6);
  });

  it('keeps unread lines and problem cards with "No stream"', () => {
    const waiting = [...ITEMS, UNREAD];
    panel({ waiting, problems: [problem('t1')] });
    expect(badge()).toBe('7');
    click(chip('Flour'));
    expect(section().querySelector('[data-unparsed]')).toBeNull();
    expect(section().querySelectorAll('.ds-waiting-card')).toHaveLength(1);
    expect(hiddenLine()!.textContent).toBe('6 hidden, 1 urgent.');
    click(chip('No stream'));
    expect(section().querySelector('[data-unparsed]')).not.toBeNull();
    expect(badge()).toBe('7');
  });

  it('says it in its own words when only unread lines are hidden', () => {
    panel({ waiting: [on('shop'), UNREAD] });
    click(chip('Second shop'));
    expect(hiddenLine()!.textContent).toBe('Lines the app could not read are hidden.');
  });

  it('turns the filter off for good when the stream that is on empties', () => {
    panel();
    click(chip('Flour'));
    const without = ITEMS.filter((i) => i.code !== 'B3');
    panel({ waiting: without });
    expect(pressed()).toEqual(['All']);
    expect(hiddenLine()!.textContent).toBe('');
    panel();
    expect(pressed()).toEqual(['All']);
  });

  it('keeps the card of an answered item while it leaves, and never brings a hidden one into view', () => {
    panel();
    click(chip('Second shop'));
    act(() => void pendingStore.start('o1', 'B6', 'done', undefined, noop));
    panel({ waiting: ITEMS.filter((i) => i.code !== 'B6') });
    expect(titles()).toContain('Item B6');
    expect(titles()).not.toContain('Item B3');
    panel({ waiting: ITEMS.filter((i) => i.code !== 'B6' && i.code !== 'B1') });
    expect(titles()).not.toContain('Item B1');
  });

  it.each([
    ['not read yet', null],
    ['hidden', { ...INFO, state: 'hidden' as const }],
    ['unreadable', { ...INFO, state: 'unreadable' as const }],
    ['with none open', infoOf([])],
  ])('streams %s: no chip and no label', (_what, info) => {
    panel({ info });
    expect(chips()).toEqual([]);
    expect(section().querySelector('.ds-chip--action')).toBeNull();
    expect(titles()).toHaveLength(6);
  });

  it('a stream that is closing has no chip and no label, and its filter comes back with an Undo', () => {
    panel();
    click(chip('Flour'));
    panel({ closing: new Set(['flour']) });
    expect(chip('Flour')).toBeUndefined();
    expect(labelIn(section(), 'Flour contract')).toBeNull();
    expect(titles()).toHaveLength(6);
    panel();
    expect(pressed().join()).toContain('Flour');
  });
});

describe('the focus view', () => {
  const onOpenStream = vi.fn();
  // The view remembers where it stood, per org: each test has its own.
  let org = 0;
  beforeEach(() => void org++);
  const focus = (props: Partial<Parameters<typeof WaitingFocus>[0]> = {}) =>
    act(() => root.render(<WaitingFocus open orgId={`o-focus-${org}`} items={ITEMS} onClose={noop} onReply={noop} streamOf={(i) => streamOfItem(i, INFO)} streamColors={new Map([['shop', 'lime']])} onOpenStream={onOpenStream} {...props} />));
  const slide = () => document.querySelector<HTMLElement>('[aria-roledescription="slide"]:not([inert])')!;
  const at = () => slide().getAttribute('aria-label');
  const shown = new Set(['B3']);

  it('labels the slide, and the label says which item it was on', () => {
    focus();
    expect(at()).toBe('1 of 6: Item B6');
    const label = labelIn(slide(), 'Second shop')!;
    expect(label.classList.contains('ds-chip--stream-lime')).toBe(true);
    click(label);
    expect(onOpenStream).toHaveBeenCalledExactlyOnceWith('shop', 'B6');
  });

  it('goes through the shown items only', () => {
    focus({ shown });
    expect(at()).toBe('1 of 1: Item B3');
  });

  it('an opening on a hidden item goes through the whole list until the view is opened again', () => {
    focus({ shown, startAt: { code: 'B1', nonce: 1 } });
    expect(at()).toBe('2 of 6: Item B1');
    focus({ shown: new Set(['B3', 'B1']), startAt: { code: 'B1', nonce: 1 } });
    expect(at()).toBe('2 of 6: Item B1');
    focus({ shown, open: false, startAt: null });
    focus({ shown, startAt: null });
    expect(at()).toBe('1 of 1: Item B3');
    focus({ shown, startAt: { code: 'B3', nonce: 2 } });
    expect(at()).toBe('1 of 1: Item B3');
  });

  it('uses the whole list when nothing shown is left in the deck', () => {
    focus({ shown: new Set(['gone']) });
    expect(at()).toBe('1 of 6: Item B6');
  });

  it('returns to the item of an Undo under a filter', () => {
    focus({ shown: new Set(['B3', 'B6']) });
    expect(at()).toBe('1 of 2: Item B6');
    click([...document.querySelectorAll('.ds-focus-view button')].find((b) => b.textContent === 'Done')!);
    click([...document.querySelectorAll('.ds-focus-view button')].find((b) => b.textContent === 'Undo')!);
    expect(at()).toBe('1 of 2: Item B6');
  });
});
