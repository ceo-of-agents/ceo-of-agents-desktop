// What main takes from the window for "Run now": `onlyCheck` is `true` or absent.
import { describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../../src/main/ipc';

describe('runScheduledTask', () => {
  const runScheduledTask = vi.fn(async () => ({ ok: true }));
  registerIpc({ win: () => null, orgs: { runScheduledTask } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
  const press = (input: object) => handlers.get('runScheduledTask')!({}, 'ACME', input);

  it('passes on `true` or nothing', async () => {
    await press({ id: 'a' });
    await press({ id: 'a', onlyCheck: true });
    expect(runScheduledTask.mock.calls).toStrictEqual([['ACME', { id: 'a' }], ['ACME', { id: 'a', onlyCheck: true }]]);
  });

  it('starts nothing for any other value', async () => {
    runScheduledTask.mockClear();
    for (const onlyCheck of [false, 'true', 1, null, {}]) expect(await press({ id: 'a', onlyCheck })).toMatchObject({ ok: false });
    expect(runScheduledTask).not.toHaveBeenCalled();
  });
});
