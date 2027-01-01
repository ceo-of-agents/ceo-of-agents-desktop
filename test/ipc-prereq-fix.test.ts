// The window can only name one of the fixed fixes and help targets.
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

const fixer = { start: vi.fn(), cancel: vi.fn(), states: vi.fn(() => 'states') };

beforeEach(() => {
  handlers.clear();
  vi.clearAllMocks();
  registerIpc({ win: () => null, orgs: {} as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never, prereqFix: fixer as never });
});

describe('prerequisite fixes over IPC', () => {
  it('passes the known ids on', async () => {
    for (const id of ['claude', 'git']) {
      await handlers.get('startPrereqFix')!({}, id);
      await handlers.get('cancelPrereqFix')!({}, id);
    }
    expect(fixer.start.mock.calls).toEqual([['claude'], ['git']]);
    expect(fixer.cancel.mock.calls).toEqual([['claude'], ['git']]);
    expect(await handlers.get('getPrereqFixes')!({})).toBe('states');
  });

  it('refuses everything else', async () => {
    for (const id of ['node', '__proto__', '', 7, undefined, ['git'], { id: 'git' }]) {
      await handlers.get('startPrereqFix')!({}, id);
      await handlers.get('cancelPrereqFix')!({}, id);
    }
    expect(fixer.start).not.toHaveBeenCalled();
    expect(fixer.cancel).not.toHaveBeenCalled();
    for (const target of ['https://example.com', 'toString', 7]) await handlers.get('openPrereqHelp')!({}, target);
    expect(openExternal).not.toHaveBeenCalled();
    await handlers.get('openPrereqHelp')!({}, 'gitDownloadPage');
    expect(openExternal.mock.calls).toEqual([['https://git-scm.com/download/win']]);
  });
});
