// The connector IPC handlers: input is validated in main, the CLI runs with an argv array in the org folder, and the org's
// chats restart through the run guard (the user is asked first when work is running). Electron and the process runner are stubs.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const runMock = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));
vi.mock('../src/main/system/exec', () => ({ run: runMock }));
vi.mock('../src/main/hq/local-connectors', () => ({ readLocalConnectors: () => [{ name: 'have', transport: 'stdio', target: 'node' }] }));

import { registerIpc } from '../src/main/ipc';
import { RunGuard, type GuardChoice, type RunningItem } from '../src/main/org/run-guard';

const call = (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args) as Promise<{ ok: boolean; restart?: string; error?: string }>;
let items: RunningItem[];
let choice: GuardChoice;
let applySettings: ReturnType<typeof vi.fn>;
let events: unknown[];

beforeEach(() => {
  handlers.clear();
  runMock.mockReset();
  runMock.mockResolvedValue({ code: 0, stdout: '', stderr: '', error: null });
  items = [];
  choice = 'wait';
  events = [];
  applySettings = vi.fn();
  const orgs = {
    lastPrereq: () => ({ claude: { path: '/bin/claude' } }),
    hqPathFor: (id: string) => (id === 'o1' ? '/org' : null),
    getConnectors: () => ({ session: { loaded: [] } }),
    applySettings,
  };
  const guard = new RunGuard({
    items: (scope) => items.filter((i) => scope === 'all' || i.orgId === scope),
    ask: async () => choice,
    forceStop: async () => undefined,
    notePending: () => undefined,
    settleMs: 0,
  });
  registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: (e) => events.push(e), guard, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
});

describe('connector handlers', () => {
  it('connectCatalog, refreshConnectors, addConnectorToClaudeAi and setClaudeAiConnectorOff are wired and validated in main', async () => {
    expect(await call('connectCatalog', 'o1', 'nope')).toMatchObject({ ok: false });
    expect(runMock).not.toHaveBeenCalled();
    expect(await call('connectCatalog', 'o1', 'linear')).toEqual({ ok: true, restart: 'done' });
    expect(runMock).toHaveBeenNthCalledWith(1, '/bin/claude', ['mcp', 'add', '--scope', 'local', '--transport', 'http', 'linear', 'https://mcp.linear.app/mcp'], expect.anything());
    // On macOS the command is run through expect, which gets it as arguments.
    expect(runMock).toHaveBeenNthCalledWith(2, expect.any(String), expect.arrayContaining(['mcp', 'login', 'linear']), expect.anything());
    expect(await call('refreshConnectors', 'o1')).toEqual({ ok: true, restart: 'done' });
    expect(await call('addConnectorToClaudeAi', 'o1', { name: 'x', url: 'http://example.com' })).toMatchObject({ ok: false });
    expect(await call('setClaudeAiConnectorOff', 'o1', 'files', true)).toMatchObject({ ok: false });
  });
  it('addConnectorToClaudeAi needs a known Claude Code version', async () => {
    expect(await call('addConnectorToClaudeAi', 'o1', { name: 'x', url: 'https://example.com' })).toMatchObject({ ok: false, error: expect.stringContaining('2.1.330') });
  });
  it('add: runs the CLI at local scope, restarts the chats, tells the window', async () => {
    const r = await call('addConnector', 'o1', { name: 'new', transport: 'http', url: 'https://example.com/m' });
    expect(r).toEqual({ ok: true, restart: 'done' });
    expect(runMock).toHaveBeenCalledWith('/bin/claude', ['mcp', 'add', '--scope', 'local', '--transport', 'http', 'new', 'https://example.com/m'], expect.objectContaining({ cwd: '/org' }));
    expect(applySettings).toHaveBeenCalledWith('o1');
    expect(events).toContainEqual({ type: 'connectors', orgId: 'o1' });
  });
  it('add: bad input from the renderer never reaches the CLI', async () => {
    expect((await call('addConnector', 'o1', { name: 'x', transport: 'http', url: 'file:///etc/passwd' })).ok).toBe(false);
    expect((await call('addConnector', 'o1', 'nonsense')).ok).toBe(false);
    expect((await call('addConnector', 'zzz', { name: 'x', transport: 'stdio', command: 'a' })).ok).toBe(false);
    expect(runMock).not.toHaveBeenCalled();
  });
  it('remove: only a local server of the folder', async () => {
    expect((await call('removeConnector', 'o1', 'have')).ok).toBe(true);
    expect(runMock).toHaveBeenCalledWith('/bin/claude', ['mcp', 'remove', '--scope', 'local', 'have'], expect.anything());
    runMock.mockClear();
    expect((await call('removeConnector', 'o1', 'other')).ok).toBe(false);
    expect(runMock).not.toHaveBeenCalled();
  });
  it('work running and the user cancels: the change is kept, the restart is skipped', async () => {
    items = [{ orgId: 'o1', orgName: 'First', who: 'A', what: 'Work', startedAt: new Date().toISOString(), kind: 'dispatch' }];
    choice = 'cancel';
    const r = await call('addConnector', 'o1', { name: 'new', transport: 'stdio', command: 'node' });
    expect(r).toEqual({ ok: true, restart: 'skipped' });
    expect(applySettings).not.toHaveBeenCalled();
  });
  it('work running and the user waits: the restart is queued', async () => {
    items = [{ orgId: 'o1', orgName: 'First', who: 'A', what: 'Work', startedAt: new Date().toISOString(), kind: 'dispatch' }];
    const r = await call('removeConnector', 'o1', 'have');
    expect(r).toEqual({ ok: true, restart: 'queued' });
  });
});
