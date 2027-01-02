// "Restart the app" goes through the usual quit: relaunch only at the real exit, never after a cancelled one.
import { describe, expect, it, vi } from 'vitest';
import { AppRestart, QuitCoordinator } from '../src/main/quit';

function setup(answer: boolean) {
  const relaunch = vi.fn();
  const quit = new QuitCoordinator({
    handoverCheck: async () => answer,
    guard: { run: async (_s, _l, action) => (await action(), 'done' as const), dropAll: () => undefined, changed: () => undefined, requeue: () => undefined },
    label: 'Quit',
    pendingText: '',
    forceStopAll: async () => undefined,
    shutdown: async () => undefined,
    exit: () => void (restart.due && relaunch()),
  });
  const restart: AppRestart = new AppRestart(() => quit.request());
  return { restart, quit, relaunch };
}

describe('AppRestart', () => {
  it('relaunches at the exit of a quit that went through', async () => {
    const x = setup(true);
    await x.restart.request();
    expect(x.relaunch).toHaveBeenCalledTimes(1);
  });
  it('a cancelled quit relaunches nothing, and neither does the plain quit after it', async () => {
    let ok = false;
    const relaunch = vi.fn();
    const restart: AppRestart = new AppRestart(async () => {
      if (ok && restart.due) relaunch();
      return ok;
    });
    await restart.request();
    expect(restart.due).toBe(false);
    ok = true;
    expect(relaunch).not.toHaveBeenCalled();
    const x = setup(false);
    await x.restart.request();
    expect(x.restart.due).toBe(false);
    expect(x.relaunch).not.toHaveBeenCalled();
  });
});
