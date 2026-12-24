// Links the window asks main to open: only https reaches the system browser, the page of the scheduled tasks included.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const openExternal = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: { openExternal },
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../src/main/ipc';
import { CLAUDE_AI_SCHEDULED_URL } from '../src/renderer/ScheduledView';

beforeEach(() => {
  handlers.clear();
  openExternal.mockClear();
  registerIpc({ win: () => null, orgs: {} as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
});

describe('openExternal', () => {
  it('opens the page of the scheduled tasks', async () => {
    await handlers.get('openExternal')!({}, CLAUDE_AI_SCHEDULED_URL);
    expect(openExternal.mock.calls).toEqual([[CLAUDE_AI_SCHEDULED_URL]]);
  });

  it('opens nothing that is not https', async () => {
    for (const url of ['http://claude.ai/code/routines', 'file:///tmp/x', 7]) await handlers.get('openExternal')!({}, url);
    expect(openExternal).not.toHaveBeenCalled();
  });
});
