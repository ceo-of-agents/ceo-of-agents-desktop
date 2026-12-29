// The renderer is not trusted: what it sends about streams is checked in main before anything is read or written.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../../src/main/ipc';

const orgs = { getStream: vi.fn(), closeStream: vi.fn(), startStreamFind: vi.fn(), createStreams: vi.fn() };

beforeEach(() => {
  handlers.clear();
  vi.clearAllMocks();
  registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
});

const call = (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args);

describe('stream calls', () => {
  it('refuses a slug that is not one, ids that are not strings and a loose retry', async () => {
    for (const slug of ['../x', 'none', 7]) {
      expect(await call('getStream', 'o', slug)).toEqual({ ok: false, reason: 'gone' });
      expect(await call('closeStream', 'o', slug)).toEqual({ ok: false, reason: 'gone' });
    }
    for (const ids of ['s1', [1], Array(501).fill('s1')]) expect(await call('createStreams', 'o', ids)).toEqual({ created: [], failed: [], existing: [] });
    expect(orgs.getStream).not.toHaveBeenCalled();
    expect(orgs.closeStream).not.toHaveBeenCalled();
    expect(orgs.createStreams).not.toHaveBeenCalled();
    await call('startStreamFind', 'o', { retry: 'yes' });
    expect(orgs.startStreamFind).toHaveBeenCalledWith('o', { retry: false });
  });
});
