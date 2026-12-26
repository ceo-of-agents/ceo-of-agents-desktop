// The host of the side area's isolated page, with a fake view and window: where it goes, when it is hidden, what a page can make the
// window hear, and that no view is left behind.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asksNetwork } from '../../src/main/preview/asks-network';
import { createPageHost, pageBounds, type PageFileAnswer, type PageHost } from '../../src/main/preview/page-host';
import type { PageView, PageViewOptions } from '../../src/main/preview/view';
import type { AppEvent } from '../../src/shared/types';
import type { ResultAddress } from '../../src/main/answer-results/answer-results';

const at: ResultAddress = { orgId: 'o1', threadId: 'cos', entryId: 'e', n: 1 };
const other: ResultAddress = { ...at, n: 2 };
const PLACE = { x: 700, y: 120, width: 500, height: 600 };

interface Fake {
  options: PageViewOptions;
  visible: boolean;
  bounds: unknown;
  closed: boolean;
  focused: boolean;
  focusCalls: number;
  view: PageView;
}

let made: Fake[];
let children: unknown[];
let events: AppEvent[];
let file: PageFileAnswer;
let zoom: number;
let load: () => Promise<void>;
let focusApp: ReturnType<typeof vi.fn<() => void>>;
let host: PageHost;
const last = () => made[made.length - 1];

const create = (options: PageViewOptions): PageView => {
  const fake = { options, visible: true, bounds: null, closed: false, focused: false, focusCalls: 0 } as unknown as Fake;
  fake.view = {
    view: fake as never,
    url: 'x',
    load: () => load(),
    setBounds: (b) => void (fake.bounds = b),
    setVisible: (v) => void (fake.visible = v),
    focus: () => void fake.focusCalls++,
    hasFocus: () => fake.focused,
    close: () => void (fake.closed = true),
  };
  made.push(fake);
  return fake.view;
};

beforeEach(() => {
  made = [];
  children = [];
  events = [];
  zoom = 1;
  file = { state: 'ok', file: '/hq/page.html', version: 'v1', blocked: false };
  load = () => Promise.resolve();
  focusApp = vi.fn<() => void>();
  host = createPageHost({
    enabled: true,
    file: () => file,
    create,
    window: () => ({
      add: (v) => void children.push(v),
      remove: (v) => void children.splice(children.indexOf(v), 1),
      contentSize: () => ({ width: 1280, height: 800 }),
      zoomFactor: () => zoom,
      focusApp,
    }),
    emit: (e) => events.push(e),
  });
});

describe('where the page goes', () => {
  it('multiplies by the zoom, rounds inwards and stays inside the window', () => {
    const size = { width: 1280, height: 800 };
    expect(pageBounds({ x: 10.2, y: 20.5, width: 100, height: 50 }, 1, size)).toEqual({ x: 11, y: 21, width: 99, height: 49 });
    expect(pageBounds({ x: 100, y: 100, width: 100, height: 100 }, 1.1, size)).toEqual({ x: 110, y: 110, width: 110, height: 110 });
    expect(pageBounds({ x: -50, y: -1, width: 5000, height: 5000 }, 2, size)).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  });

  it('refuses what is not a finite rectangle inside the window', () => {
    const size = { width: 1280, height: 800 };
    for (const bad of [null, 'x', {}, { x: NaN, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: Infinity, height: 1 }, { x: '1', y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: -1, height: 1 }, { x: 2000, y: 0, width: 10, height: 10 }]) {
      expect(pageBounds(bad, 1, size)).toBeNull();
    }
    expect(pageBounds(PLACE, NaN, size)).toBeNull();
    expect(pageBounds(PLACE, 0, size)).toBeNull();
  });

  it('opens hidden and shows only after a valid placement', async () => {
    expect(await host.open(at)).toMatchObject({ state: 'ok', version: 'v1' });
    expect(last().visible).toBe(false);
    for (const [place, visible] of [[PLACE, false], [PLACE, 'yes'], [{ ...PLACE, width: NaN }, true], [null, true]]) {
      host.place(at, place, visible);
      expect(last().visible).toBe(false);
    }
    host.place(other, PLACE, true);
    expect(last().visible).toBe(false);
    zoom = 1.5;
    host.place(at, PLACE, true);
    expect(last().visible).toBe(true);
    expect(last().bounds).toEqual({ x: 1050, y: 180, width: 230, height: 620 });
  });

  it('stays hidden while it loads', async () => {
    let done = () => undefined as void;
    load = () => new Promise<void>((r) => (done = r));
    const opened = host.open(at);
    host.place(at, PLACE, true);
    expect(last().visible).toBe(false);
    done();
    await opened;
    expect(last().visible).toBe(true);
  });

  it('gives the keyboard back to the app when it hides a page that had it, and takes it only when shown', async () => {
    await host.open(at);
    host.focus(at);
    expect(last().focusCalls).toBe(0);
    host.place(at, PLACE, true);
    expect(focusApp).not.toHaveBeenCalled();
    host.focus(at);
    expect(last().focusCalls).toBe(1);
    last().focused = true;
    host.hide();
    expect(last().visible).toBe(false);
    expect(focusApp).toHaveBeenCalled();
    host.askPlace();
    expect(events).toEqual([{ type: 'page-place-again', ...at }]);
  });
});

describe('what a page can make the window hear', () => {
  it('says once that something was refused, however often, and again only after an update', async () => {
    await host.open(at);
    for (let i = 0; i < 10_000; i++) last().options.onBlocked!();
    expect(events).toEqual([{ type: 'page-blocked', ...at }]);
    host.place(at, PLACE, true);
    await host.update(at);
    expect(made[0].closed).toBe(true);
    expect(last().visible).toBe(true);
    for (let i = 0; i < 10_000; i++) last().options.onBlocked!();
    made[0].options.onBlocked!();
    expect(events).toHaveLength(2);
  });

  it('says once that the page stopped, and leaves nothing behind', async () => {
    await host.open(at);
    last().focused = true;
    for (let i = 0; i < 10_000; i++) last().options.onGone!(i % 2 ? 'closed' : 'crashed');
    expect(events).toEqual([{ type: 'page-stopped', ...at, reason: 'crashed', hadFocus: true }]);
    expect(last().closed).toBe(true);
    expect(children).toEqual([]);
    expect(focusApp).toHaveBeenCalled();
    last().options.onBlocked!();
    last().options.onKeyOut!('F6');
    expect(events).toHaveLength(1);
  });

  it('passes Escape and F6 on, with the keyboard back in the app', async () => {
    await host.open(at);
    last().options.onKeyOut!('Escape');
    expect(focusApp).toHaveBeenCalled();
    expect(events).toEqual([{ type: 'page-key', ...at, key: 'Escape' }]);
  });
});

describe('one page, and no orphans', () => {
  it('closes the one before, and on every way out', async () => {
    await host.open(at);
    await host.open(other);
    expect(made[0].closed).toBe(true);
    expect(children).toEqual([made[1]]);
    host.close(at);
    expect(made[1].closed).toBe(false);
    host.close(other);
    expect(made[1].closed).toBe(true);
    await host.open(at);
    host.closeAll();
    expect(last().closed).toBe(true);
    await host.open(at);
    host.dispose();
    expect(last().closed).toBe(true);
    expect(await host.open(at)).toEqual({ state: 'unreadable' });
    expect(children).toEqual([]);
  });

  it('closes a page closed while it loaded', async () => {
    let done = () => undefined as void;
    load = () => new Promise<void>((r) => (done = r));
    const opened = host.open(at);
    host.close(at);
    done();
    expect(await opened).toEqual({ state: 'stopped' });
    expect(last().closed).toBe(true);
    expect(children).toEqual([]);
  });

  it('says stopped, not unreadable, when the page stops while it loads', async () => {
    load = () => {
      last().options.onGone!('frozen');
      return Promise.reject(new Error('gone'));
    };
    expect(await host.open(at)).toEqual({ state: 'stopped' });
    expect(events).toMatchObject([{ type: 'page-stopped', reason: 'frozen' }]);
  });

  it('says why a file is not shown, and closes a load that failed', async () => {
    file = { state: 'tooLarge' };
    expect(await host.open(at)).toEqual({ state: 'tooLarge' });
    expect(made).toEqual([]);
    file = { state: 'ok', file: '/hq/page.html', version: 'v1', blocked: true };
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    load = () => Promise.reject(new Error('no'));
    expect(await host.open(at)).toEqual({ state: 'unreadable' });
    expect(last().closed).toBe(true);
    expect(children).toEqual([]);
    // A navigation of the page's own, refused, cuts the load but not the page.
    load = () => Promise.reject(Object.assign(new Error('aborted'), { errno: -3 }));
    expect(await host.open(at)).toMatchObject({ state: 'ok', blocked: true });
    log.mockRestore();
  });
});

describe('the static sign that a page wants the internet', () => {
  const says = (html: string) => asksNetwork(Buffer.from(html));

  it('sees what the page would load', () => {
    for (const html of [
      '<img src="https://example.com/a.png">',
      "<SCRIPT SRC=//cdn.example.com/x.js></SCRIPT>",
      '<link rel="stylesheet" href="https://fonts.example.com/css">',
      '<link href="//example.com/f.woff2" rel=preload as=font>',
      '<style>@import "https://example.com/a.css";</style>',
      '<style>body { background: url( \'//example.com/b.png\' ) }</style>',
      '<video><source srcset="  http://example.com/v.mp4"></video>',
    ]) {
      expect(says(html), html).toBe(true);
    }
  });

  it('leaves links, local files, comments and text alone', () => {
    for (const html of [
      '<a href="https://example.com">read</a>',
      '<link rel="canonical" href="https://example.com/">',
      '<img src="a.png" alt="https://example.com"><img src="data:image/png;base64,AA==">',
      '<!-- <img src="https://example.com/a.png"> -->',
      '<script>const x = \'<img src="https://example.com/a.png">\';</script>',
      '<style>.a::after { content: "//" }</style><p>url(https://example.com)</p>',
    ]) {
      expect(says(html), html).toBe(false);
    }
  });

  it('stays fast on hostile text of the largest size', () => {
    const size = 5 * 1024 * 1024;
    const fill = (piece: string, head = '', tail = '') => head + piece.repeat(Math.floor((size - head.length - tail.length) / piece.length)) + tail;
    for (const html of [fill('<'), fill('<a '), fill(' ', '<img src="'), fill(' ', '<style>url(', '</style>'), fill('url( ', '<style>'), fill('<!--'), fill('<style></', ''), fill('a=', '<p ')]) {
      const start = performance.now();
      expect(says(html)).toBe(false);
      expect(performance.now() - start, html.slice(0, 20)).toBeLessThan(200);
    }
  });
});
