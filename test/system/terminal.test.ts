import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { openTerminal } from '../../src/main/system/terminal';
import { mockRunner, ok } from './helpers';

describe('openTerminal', () => {
  it('macOS: open -a Terminal', async () => {
    const { runner, calls } = mockRunner(() => ok());
    await openTerminal(runner, { platform: 'darwin' });
    expect(calls[0]).toMatchObject({ cmd: 'open', args: ['-a', 'Terminal'] });
  });
  it('Windows: a new console through cmd.exe start, not waited for', async () => {
    const unref = vi.fn();
    const spawn = vi.fn(() => Object.assign(new EventEmitter(), { unref }) as never);
    const { runner, calls } = mockRunner(() => ok());
    await openTerminal(runner, { platform: 'win32', spawn });
    expect(calls).toHaveLength(0);
    expect(spawn).toHaveBeenCalledWith('cmd.exe', ['/d', '/c', 'start', '""', 'cmd.exe'], expect.objectContaining({ detached: true, stdio: 'ignore', windowsHide: false }));
    expect(unref).toHaveBeenCalled();
  });
});
