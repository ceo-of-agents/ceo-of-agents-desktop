// The window only asks: nothing it sends reaches the sign-in, which runs the Claude Code of the last check.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const calls = vi.hoisted(() => [] as unknown[][]);
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));
vi.mock('../src/main/system/signin', () => ({
  SignInFlow: class {
    on() {}
    start = (...a: unknown[]) => calls.push(['start', ...a]);
    retry = (...a: unknown[]) => calls.push(['retry', ...a]);
    startInTerminal = async (...a: unknown[]) => void calls.push(['window', ...a]);
    cancel = (...a: unknown[]) => calls.push(['cancel', ...a]);
  },
}));

import { registerIpc } from '../src/main/ipc';

let claudePath: string | null;

beforeEach(() => {
  handlers.clear();
  calls.length = 0;
  claudePath = '/found/claude';
  const orgs = { lastPrereq: () => ({ claude: { path: claudePath } }) };
  registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
});

describe('sign-in over IPC', () => {
  it('passes on only the Claude Code the app found', async () => {
    for (const name of ['signIn', 'retrySignIn', 'startSignInInTerminal', 'cancelSignIn']) await handlers.get(name)!({}, '/tmp/other', 'rm -rf /');
    expect(calls).toEqual([['start', '/found/claude'], ['retry', '/found/claude'], ['window', '/found/claude'], ['cancel']]);
  });
  it('does nothing without Claude Code', async () => {
    claudePath = null;
    for (const name of ['signIn', 'retrySignIn', 'startSignInInTerminal']) await handlers.get(name)!({});
    expect(calls).toEqual([]);
  });
});
