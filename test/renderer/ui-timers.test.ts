import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTooltipController } from '../../src/renderer/ui/timers';
import { trapIndex } from '../../src/renderer/ui/hooks';
import { nextTabId } from '../../src/renderer/logic';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createTooltipController', () => {
  it('shows after the hover delay, not before', () => {
    const seen: boolean[] = [];
    const c = createTooltipController(400, (v) => seen.push(v));
    c.hover();
    vi.advanceTimersByTime(399);
    expect(c.isVisible()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(c.isVisible()).toBe(true);
    expect(seen).toEqual([true]);
  });
  it('leaving before the delay never shows it', () => {
    const c = createTooltipController(400, () => undefined);
    c.hover();
    vi.advanceTimersByTime(200);
    c.hide();
    vi.advanceTimersByTime(1000);
    expect(c.isVisible()).toBe(false);
  });
  it('keyboard focus shows it at once and cancels a pending hover', () => {
    const seen: boolean[] = [];
    const c = createTooltipController(400, (v) => seen.push(v));
    c.hover();
    c.focus();
    expect(c.isVisible()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([true]);
    c.hide();
    expect(seen).toEqual([true, false]);
  });
});

describe('trapIndex', () => {
  it('wraps at both ends and enters from outside', () => {
    expect(trapIndex(3, 2, false)).toBe(0);
    expect(trapIndex(3, 0, true)).toBe(2);
    expect(trapIndex(3, -1, false)).toBe(0);
    expect(trapIndex(3, -1, true)).toBe(2);
    expect(trapIndex(0, -1, false)).toBe(-1);
  });
});

describe('nextTabId', () => {
  const ids = ['cos', 'tab:a', 'tab:b'];
  it('moves with the arrows and wraps', () => {
    expect(nextTabId(ids, 'cos', 'ArrowRight')).toBe('tab:a');
    expect(nextTabId(ids, 'tab:b', 'ArrowRight')).toBe('cos');
    expect(nextTabId(ids, 'cos', 'ArrowLeft')).toBe('tab:b');
    expect(nextTabId(ids, 'tab:a', 'Home')).toBe('cos');
    expect(nextTabId(ids, 'tab:a', 'End')).toBe('tab:b');
  });
  it('ignores other keys and unknown tabs', () => {
    expect(nextTabId(ids, 'cos', 'a')).toBeNull();
    expect(nextTabId(ids, 'nope', 'ArrowRight')).toBeNull();
  });
});
