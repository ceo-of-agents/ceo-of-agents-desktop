// Handlers wait for the orgs to be loaded, so the window can load before that.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../src/main/ipc';

beforeEach(() => handlers.clear());

describe('registerIpc ready', () => {
  it('holds a request until the orgs are ready', async () => {
    let release!: () => void;
    const ready = new Promise<void>((r) => (release = r));
    const summaries = vi.fn(() => []);
    registerIpc({ ready, win: () => null, orgs: { summaries, defaultOrgId: () => null } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never });
    const p = handlers.get('listOrgs')!({}) as Promise<unknown>;
    await Promise.resolve();
    expect(summaries).not.toHaveBeenCalled();
    release();
    await expect(p).resolves.toEqual({ orgs: [], activeOrgId: null });
  });
});
