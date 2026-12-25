// What main takes from the window for "Run now" (`onlyCheck` is `true` or absent) and for the delete of a task of no org,
// which no chat can ask for.
import { describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../../src/main/ipc';
import { handleMessage } from '../../src/mcp/permission-server';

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

describe('deleteOtherScheduledTask', () => {
  const deleteOtherScheduledTask = vi.fn(async () => ({ ok: true }));
  it('takes the org and the id from the window, nothing else', async () => {
    // Registered here: it takes the handlers of the registration above.
    registerIpc({ win: () => null, orgs: { deleteOtherScheduledTask } as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
    await handlers.get('deleteOtherScheduledTask')!({}, 'ACME', { id: 'trig_a', enabled: true, name: 'x' });
    expect(deleteOtherScheduledTask.mock.calls).toStrictEqual([['ACME', { id: 'trig_a' }]]);
  });

  it('has no tool for a chat beside it', async () => {
    const list = (await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, async () => ({}), async () => ({}))) as { result: { tools: Array<{ name: string }> } };
    expect(list.result.tools.map((t) => t.name)).toEqual(['permission_prompt', 'propose_scheduled_task']);
  });
});
