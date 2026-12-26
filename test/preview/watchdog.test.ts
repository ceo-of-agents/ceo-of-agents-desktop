import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startWatchdog, WATCHDOG_DEFAULTS, type WatchdogPage } from '../../src/main/preview/watchdog';

const page = (over: Partial<WatchdogPage> = {}) => {
  const end = vi.fn();
  return { end, ping: () => Promise.resolve(), memoryBytes: () => 1, loaded: () => true, ...over };
};
const hang = () => new Promise<never>(() => undefined);
const limits = { ...WATCHDOG_DEFAULTS, memoryCapBytes: 100 };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('startWatchdog', () => {
  it('leaves a page that answers and stays small', async () => {
    const p = page();
    const stop = startWatchdog(p, limits);
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    expect(p.end).not.toHaveBeenCalled();
  });

  it('ends a page that stops answering, once', async () => {
    const p = page({ ping: hang });
    startWatchdog(p, limits);
    await vi.advanceTimersByTimeAsync(limits.freezeMs - 500);
    expect(p.end).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.end).toHaveBeenCalledExactlyOnceWith('frozen');
  });

  it('gives a loading page longer, and starts again when the load ends', async () => {
    let loaded = false;
    const p = page({ ping: hang, loaded: () => loaded });
    startWatchdog(p, limits);
    await vi.advanceTimersByTimeAsync(limits.loadFreezeMs - 500);
    expect(p.end).not.toHaveBeenCalled();
    loaded = true;
    await vi.advanceTimersByTimeAsync(limits.freezeMs - 500);
    expect(p.end).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(p.end).toHaveBeenCalledExactlyOnceWith('frozen');
  });

  it('does not count the time this process was held', async () => {
    const p = page({ ping: hang });
    startWatchdog(p, limits);
    await vi.advanceTimersByTimeAsync(250);
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(250);
    expect(p.end).not.toHaveBeenCalled();
  });

  it('ends a page over the memory cap', async () => {
    const p = page({ memoryBytes: () => 101 });
    startWatchdog(p, limits);
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.end).toHaveBeenCalledExactlyOnceWith('memory');
  });

  it('has a cap of 1.2 GB', () => {
    expect(WATCHDOG_DEFAULTS.memoryCapBytes).toBe(1.2 * 1024 ** 3);
    expect(WATCHDOG_DEFAULTS.pingMs).toBe(1000);
  });
});
