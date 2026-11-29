import { describe, expect, it, vi } from 'vitest';
import { killTree } from '../../src/main/system/kill-tree';

describe('killTree', () => {
  it('macOS: signals the process group', () => {
    const kill = vi.fn();
    expect(killTree(123, 'SIGTERM', { platform: 'darwin', kill })).toBe(true);
    expect(kill).toHaveBeenCalledWith(-123, 'SIGTERM');
  });
  it('macOS: false when the group is gone, so the caller falls back', () => {
    expect(killTree(123, 'SIGTERM', { platform: 'darwin', kill: () => { throw new Error('ESRCH'); } })).toBe(false);
  });
  it('Windows: taskkill, never a group signal', () => {
    const kill = vi.fn();
    const taskkill = vi.fn();
    expect(killTree(123, 'SIGKILL', { platform: 'win32', kill, taskkill })).toBe(true);
    expect(taskkill).toHaveBeenCalledWith(123);
    expect(kill).not.toHaveBeenCalled();
  });
  it('refuses pids that could hit everyone', () => {
    const taskkill = vi.fn();
    for (const pid of [0, 1, -5, 1.5, NaN]) expect(killTree(pid, 'SIGTERM', { platform: 'win32', taskkill })).toBe(false);
    expect(taskkill).not.toHaveBeenCalled();
  });
});
