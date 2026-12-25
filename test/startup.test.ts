// The first window is shown also when the page or the orgs fail to load.
import { describe, expect, it, vi } from 'vitest';
import { armShowFallback, hasFocus, SHOW_FALLBACK_MS, settleStartup, showIfHidden, type ShowableWindow } from '../src/main/startup';

const fakeWindow = (visible = false, destroyed = false): ShowableWindow & { shown: number } => {
  const w = { shown: 0, visible, isDestroyed: () => destroyed, isVisible: () => w.visible, show: () => { w.shown += 1; w.visible = true; } };
  return w;
};

describe('showIfHidden', () => {
  it('shows a hidden window once, never a visible, destroyed or missing one', () => {
    const hidden = fakeWindow();
    showIfHidden(hidden);
    showIfHidden(hidden);
    expect(hidden.shown).toBe(1);
    const visible = fakeWindow(true);
    showIfHidden(visible);
    expect(visible.shown).toBe(0);
    const gone = fakeWindow(false, true);
    showIfHidden(gone);
    expect(gone.shown).toBe(0);
    expect(() => showIfHidden(null)).not.toThrow();
  });
});

describe('armShowFallback', () => {
  it('shows the window when its first frame never came, and can be stopped', () => {
    vi.useFakeTimers();
    const late = fakeWindow();
    armShowFallback(late);
    vi.advanceTimersByTime(SHOW_FALLBACK_MS - 1);
    expect(late.shown).toBe(0);
    vi.advanceTimersByTime(1);
    expect(late.shown).toBe(1);
    const stopped = fakeWindow();
    armShowFallback(stopped)();
    vi.advanceTimersByTime(SHOW_FALLBACK_MS * 2);
    expect(stopped.shown).toBe(0);
    vi.useRealTimers();
  });
});

describe('settleStartup', () => {
  it('resolves with nothing shown or reported when both succeed', async () => {
    const win = fakeWindow();
    const report = vi.fn();
    await expect(settleStartup(win, Promise.resolve(), Promise.resolve(), report)).resolves.toBeUndefined();
    expect(win.shown).toBe(0);
    expect(report).not.toHaveBeenCalled();
  });
  it('when the page fails to load: shows the window, reports, and throws the failure', async () => {
    const win = fakeWindow();
    const report = vi.fn();
    await expect(settleStartup(win, Promise.resolve(), Promise.reject(new Error('ERR_FILE_NOT_FOUND')), report)).rejects.toThrow('ERR_FILE_NOT_FOUND');
    expect(win.shown).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'ERR_FILE_NOT_FOUND' }));
  });
  it('when the orgs fail to load: waits for the page too, shows the window, reports', async () => {
    const win = fakeWindow();
    const report = vi.fn();
    let finish!: () => void;
    const page = new Promise<void>((r) => (finish = r));
    const p = settleStartup(win, Promise.reject(new Error('orgs')), page, report);
    p.catch(() => undefined);
    await Promise.resolve();
    expect(report).not.toHaveBeenCalled();
    finish();
    await expect(p).rejects.toThrow('orgs');
    expect(win.shown).toBe(1);
  });
  it('still throws the failure when reporting itself fails', async () => {
    await expect(settleStartup(fakeWindow(), Promise.reject(new Error('boom')), Promise.resolve(), () => { throw new Error('dialog'); })).rejects.toThrow('boom');
  });
});

describe('hasFocus', () => {
  it('never asks a destroyed window, which would throw', () => {
    const isFocused = () => { throw new Error('Object has been destroyed'); };
    expect(hasFocus({ isDestroyed: () => true, isFocused })).toBe(false);
    expect(hasFocus(null)).toBe(false);
    expect(hasFocus({ isDestroyed: () => false, isFocused: () => true })).toBe(true);
  });
});
