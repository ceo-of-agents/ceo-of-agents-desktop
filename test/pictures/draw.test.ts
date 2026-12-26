import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPictureDrawer, drawSizes, type DrawInput, type DrawWindow } from '../../src/main/pictures/draw';

const input: DrawInput = { type: 'image/png', bytes: Buffer.from('x'), width: 100, height: 50, scalable: false };
const url = (s: string) => `data:image/png;base64,${Buffer.from(s).toString('base64')}`;
const answer = { tile: url('tile'), full: null, sample: Buffer.alloc(64 * 32 * 4).toString('base64') };

class Fake implements DrawWindow {
  destroyed = false;
  gone: () => void = () => undefined;
  constructor(public answer: () => Promise<unknown>) {}
  run() {
    return this.answer();
  }
  onGone(listener: () => void) {
    this.gone = listener;
  }
  destroy() {
    this.destroyed = true;
  }
}

let windows: Fake[];
let next: Array<() => Promise<unknown>>;
const open = async () => {
  const w = new Fake(next.shift() ?? (async () => answer));
  windows.push(w);
  return w;
};
const never = () => new Promise<never>(() => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  windows = [];
  next = [];
});
afterEach(() => vi.useRealTimers());

describe('drawSizes', () => {
  it('fits the tile, never enlarging a bitmap, and draws an SVG large', () => {
    expect(drawSizes({ width: 32, height: 32, scalable: false })).toEqual({ tile: { width: 32, height: 32 }, full: null, sample: { width: 64, height: 64 } });
    expect(drawSizes({ width: 4000, height: 1000, scalable: false }).tile).toEqual({ width: 1520, height: 380 });
    expect(drawSizes({ width: 32, height: 32, scalable: true })).toMatchObject({ tile: { width: 760, height: 760 }, full: { width: 2898, height: 2898 } });
    expect(drawSizes({ width: 200, height: 100, scalable: true }).full).toEqual({ width: 4096, height: 2048 });
    expect(drawSizes({ width: 300, height: 200, scalable: false, animated: true }).full).toEqual({ width: 300, height: 200 });
    expect(drawSizes({ width: 1e9, height: 1, scalable: true }).tile).toEqual({ width: 1520, height: 1 });
  });
});

describe('the picture drawer', () => {
  it('opens one window on demand, keeps it, and ends it after 30 s without work', async () => {
    const drawer = createPictureDrawer(open);
    expect(windows).toHaveLength(0);
    const first = await drawer.draw(input);
    expect(first).toMatchObject({ tile: Buffer.from('tile'), full: null, sample: { width: 64, height: 32 } });
    await drawer.draw(input);
    expect(windows).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(windows[0].destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(windows[0].destroyed).toBe(true);
    await drawer.draw(input);
    expect(windows).toHaveLength(2);
  });

  it('draws one at a time', async () => {
    let finish: (v: unknown) => void = () => undefined;
    next.push(() => new Promise((r) => (finish = r)));
    const drawer = createPictureDrawer(open);
    const done: number[] = [];
    const a = drawer.draw(input).then(() => done.push(1));
    const run = vi.fn(async () => answer);
    await vi.advanceTimersByTimeAsync(0);
    windows[0].answer = run;
    const b = drawer.draw(input).then(() => done.push(2));
    await vi.advanceTimersByTimeAsync(10);
    expect(run).not.toHaveBeenCalled();
    finish(answer);
    await Promise.all([a, b]);
    expect(done).toEqual([1, 2]);
  });

  it('gives up after 2 s, ends the window and takes a new one', async () => {
    next.push(never);
    const drawer = createPictureDrawer(open);
    const stuck = drawer.draw(input);
    const fine = drawer.draw(input);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await stuck).toBe('unreadable');
    expect(windows[0].destroyed).toBe(true);
    expect(await fine).toMatchObject({ tile: Buffer.from('tile') });
    expect(windows).toHaveLength(2);
  });

  it('takes a dead process, a failed script, a bad answer or a window that cannot open as unreadable, without throwing', async () => {
    next.push(never, () => Promise.reject(new Error('decode')), async () => ({ ...answer, tile: 'data:,' }), async () => ({ ...answer, sample: 'AAAA' }));
    const drawer = createPictureDrawer(open);
    const dead = drawer.draw(input);
    await vi.advanceTimersByTimeAsync(0);
    windows[0].gone();
    expect(await dead).toBe('unreadable');
    expect(windows[0].destroyed).toBe(true);
    expect(await drawer.draw(input)).toBe('unreadable');
    expect(await drawer.draw(input)).toBe('unreadable');
    windows[2].answer = next.shift() as () => Promise<unknown>;
    expect(await drawer.draw(input)).toBe('unreadable');
    const broken = createPictureDrawer(() => Promise.reject(new Error('no window')));
    expect(await broken.draw(input)).toBe('unreadable');
  });

  it('ends a window that opens too late, and stops for good when disposed', async () => {
    let late: (w: DrawWindow) => void = () => undefined;
    const slow = createPictureDrawer(() => new Promise((r) => (late = r)));
    const drawing = slow.draw(input);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await drawing).toBe('unreadable');
    const window = new Fake(never);
    late(window);
    await vi.advanceTimersByTimeAsync(0);
    expect(window.destroyed).toBe(true);

    next.push(never);
    const drawer = createPictureDrawer(open);
    const running = drawer.draw(input);
    await vi.advanceTimersByTimeAsync(0);
    drawer.dispose();
    expect(await running).toBe('unreadable');
    expect(windows[0].destroyed).toBe(true);
    expect(await drawer.draw(input)).toBe('unreadable');
    expect(windows).toHaveLength(1);
  });
});

describe('a thumbnail box', () => {
  it('covers the box without enlarging a bitmap, bounds a very wide one and draws nothing else', () => {
    const box = { width: 112, height: 112 };
    expect(drawSizes({ width: 400, height: 300, scalable: false, box })).toMatchObject({ tile: { width: 149, height: 112 }, full: null });
    expect(drawSizes({ width: 40, height: 30, scalable: false, box }).tile).toEqual({ width: 40, height: 30 });
    expect(drawSizes({ width: 4000, height: 100, scalable: false, box }).tile.width).toBe(448);
    expect(drawSizes({ width: 40, height: 40, scalable: true, box }).tile).toEqual(box);
  });
});
