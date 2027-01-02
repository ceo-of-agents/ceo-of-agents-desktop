// "Restart the app" goes through the usual quit: relaunch only at the real exit, never after a cancelled or a plain one.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../src/main/ipc';
import { RunGuard, type GuardChoice, type RunningItem } from '../src/main/org/run-guard';
import { leaveApp, QuitCoordinator } from '../src/main/quit';
import { waitFor } from './org/helpers';

const item: RunningItem = { orgId: 'a', orgName: 'A', who: 'Max', what: 'a task', startedAt: new Date(0).toISOString(), kind: 'dispatch' };
const settle = () => new Promise((r) => setTimeout(r, 30));

/** The real coordinator and run guard; `choices` answers the running-work dialog, in order. */
function setup(o: { busy?: boolean; handover?: boolean[]; choices?: GuardChoice[]; staged?: boolean; systemShutdown?: boolean } = {}) {
  let items = o.busy ? [item] : [];
  const handover = [...(o.handover ?? [])];
  const choices = [...(o.choices ?? [])];
  const relaunch = vi.fn();
  const exit = vi.fn();
  const installAtExit = vi.fn((_shutdown: boolean, _restart: boolean) => !!o.staged);
  const guard: RunGuard = new RunGuard({
    items: () => items,
    ask: async () => choices.shift() ?? 'cancel',
    forceStop: async () => void (items = []),
    notePending: () => undefined,
    settleMs: 0,
  });
  const quit: QuitCoordinator = new QuitCoordinator({
    handoverCheck: async () => handover.shift() ?? true,
    guard,
    label: 'Quit',
    pendingText: '',
    forceStopAll: async () => undefined,
    shutdown: async () => undefined,
    exit: () => leaveApp({ restart: quit.restartDue, systemShutdown: !!o.systemShutdown, installAtExit, relaunch, quit: exit }),
  });
  /** The work ends: a queued quit runs. */
  const finishWork = async () => {
    items = [];
    guard.changed();
    await settle();
  };
  return { quit, relaunch, exit, installAtExit, finishWork };
}

describe('Restart the app', () => {
  it('relaunches at the exit of a quit that went through, a plain quit does not', async () => {
    const x = setup();
    await x.quit.request(true);
    expect(x.relaunch).toHaveBeenCalledTimes(1);
    const y = setup();
    await y.quit.request();
    expect(y.exit).toHaveBeenCalledTimes(1);
    expect(y.relaunch).not.toHaveBeenCalled();
  });

  it('left to wait for running work: the queued quit relaunches', async () => {
    const x = setup({ busy: true, choices: ['wait'] });
    await x.quit.request(true);
    expect(x.exit).not.toHaveBeenCalled();
    await x.finishWork();
    await waitFor(() => x.exit.mock.calls.length === 1);
    expect(x.relaunch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the handover check', { handover: [false, true] }],
    ['the running-work dialog', { busy: true, choices: ['cancel', 'stop'] as GuardChoice[] }],
  ])('cancelled at %s: nothing reopens, and the plain quit after it stays a quit', async (_name, o) => {
    const x = setup(o);
    await x.quit.request(true);
    expect(x.exit).not.toHaveBeenCalled();
    await x.quit.request();
    expect(x.exit).toHaveBeenCalledTimes(1);
    expect(x.relaunch).not.toHaveBeenCalled();
  });

  it('a plain quit made while the restart waits stays a quit', async () => {
    const now = setup({ busy: true, choices: ['wait', 'stop'] });
    await now.quit.request(true);
    await now.quit.request();
    expect(now.exit).toHaveBeenCalledTimes(1);
    expect(now.relaunch).not.toHaveBeenCalled();
    const later = setup({ busy: true, choices: ['wait', 'wait'] });
    await later.quit.request(true);
    await later.quit.request();
    await later.finishWork();
    await waitFor(() => later.exit.mock.calls.length === 1);
    expect(later.relaunch).not.toHaveBeenCalled();
  });

  it('a second restart after a cancelled one works', async () => {
    const x = setup({ handover: [false, true] });
    await x.quit.request(true);
    await x.quit.request(true);
    expect(x.relaunch).toHaveBeenCalledTimes(1);
  });

  it('a staged update opens the new version itself; a system shutdown opens nothing', async () => {
    const staged = setup({ staged: true });
    await staged.quit.request(true);
    expect(staged.installAtExit).toHaveBeenCalledWith(false, true);
    expect(staged.relaunch).not.toHaveBeenCalled();
    const down = setup({ systemShutdown: true });
    await down.quit.request(true);
    expect(down.installAtExit).toHaveBeenCalledWith(true, false);
    expect(down.relaunch).not.toHaveBeenCalled();
    expect(down.exit).toHaveBeenCalledTimes(1);
  });
});

describe('the restartApp handler', () => {
  beforeEach(() => handlers.clear());

  it('asks for the restart', async () => {
    const restart = vi.fn();
    registerIpc({ win: () => null, orgs: {} as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never, restart });
    await handlers.get('restartApp')!({});
    expect(restart).toHaveBeenCalledTimes(1);
  });
});
