// Handlers wait for the orgs to be loaded, so the window can load before that.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc, START_FAILED } from '../src/main/ipc';

beforeEach(() => handlers.clear());

describe('registerIpc ready', () => {
  it('holds a request until the orgs are ready', async () => {
    let release!: () => void;
    const ready = new Promise<void>((r) => (release = r));
    const summaries = vi.fn(() => []);
    registerIpc({ ready, win: () => null, orgs: { summaries, defaultOrgId: () => null } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
    const p = handlers.get('listOrgs')!({}) as Promise<unknown>;
    await Promise.resolve();
    expect(summaries).not.toHaveBeenCalled();
    release();
    await expect(p).resolves.toEqual({ orgs: [], activeOrgId: null });
  });

  it('answers every request with one plain error when the orgs failed to load (nothing waits for ever, nothing reads half-loaded orgs)', async () => {
    const summaries = vi.fn(() => []);
    const ready = Promise.reject(new Error('/private/path: EACCES'));
    ready.catch(() => undefined);
    registerIpc({ ready, win: () => null, orgs: { summaries, defaultOrgId: () => null } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
    await expect(handlers.get('listOrgs')!({}) as Promise<unknown>).rejects.toThrow(START_FAILED);
    expect(summaries).not.toHaveBeenCalled();
  });

  it('takes the request for the orgs as the sign that the interface listens', async () => {
    const interfaceReady = vi.fn();
    registerIpc({ interfaceReady, win: () => null, orgs: { summaries: () => [], defaultOrgId: () => null } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
    expect(interfaceReady).not.toHaveBeenCalled();
    await handlers.get('listOrgs')!({});
    expect(interfaceReady).toHaveBeenCalledTimes(1);
  });

  it('a handler that fails once the orgs are ready keeps its own error', async () => {
    registerIpc({ ready: Promise.resolve(), win: () => null, orgs: { summaries: () => { throw new Error('own'); }, defaultOrgId: () => null } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
    await expect(handlers.get('listOrgs')!({}) as Promise<unknown>).rejects.toThrow('own');
  });
});
