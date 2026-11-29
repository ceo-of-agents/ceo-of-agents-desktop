import { describe, expect, it } from 'vitest';
import { locateClaude, locateClaudeDetailed } from '../../src/main/system/locate';
import { fail, mockRunner, ok } from './helpers';

describe('locateClaude', () => {
  it('dev override wins', async () => {
    expect(await locateClaude({ devBin: '/dev/claude', isExecutable: () => false })).toBe('/dev/claude');
  });
  it('first usual dir', async () => {
    const r = await locateClaude({ devBin: null, platform: 'darwin', dirs: ['/a', '/b'], isExecutable: (p) => p === '/b/claude' || p === '/a/claude' });
    expect(r).toBe('/a/claude');
  });
  it('falls back to login shell', async () => {
    const { runner, calls } = mockRunner(() => ok('/opt/x/claude\n'));
    const r = await locateClaude({ devBin: null, platform: 'darwin', dirs: ['/a'], isExecutable: (p) => p === '/opt/x/claude', runner });
    expect(r).toBe('/opt/x/claude');
    expect(calls[0]).toMatchObject({ cmd: '/bin/zsh', args: ['-lc', 'command -v claude'] });
  });
  it('null when nowhere', async () => {
    const { runner } = mockRunner(() => fail('', 1));
    expect(await locateClaude({ devBin: null, platform: 'darwin', dirs: ['/a'], isExecutable: () => false, runner })).toBeNull();
  });

  describe('on Windows', () => {
    const dirs = ['C:\\u\\.local\\bin', 'C:\\u\\npm'];
    const win = { devBin: null, platform: 'win32' as const, dirs };
    it('finds claude.exe in a usual dir', async () => {
      const r = await locateClaude({ ...win, isExecutable: (p) => p === 'C:\\u\\.local\\bin\\claude.exe' });
      expect(r).toBe('C:\\u\\.local\\bin\\claude.exe');
    });
    it('falls back to where.exe: the first absolute .exe, CRLF lines', async () => {
      const { runner, calls } = mockRunner(() => ok('C:\\x\\claude\r\nC:\\x\\claude.cmd\r\nC:\\y\\claude.exe\r\n'));
      const r = await locateClaude({ ...win, isExecutable: (p) => p === 'C:\\y\\claude.exe', runner });
      expect(r).toBe('C:\\y\\claude.exe');
      expect(calls[0]).toMatchObject({ cmd: 'where.exe', args: ['claude'] });
    });
    it('a .cmd shim alone is not found, but is reported', async () => {
      const { runner } = mockRunner(() => ok('C:\\u\\npm\\claude\r\nC:\\u\\npm\\claude.cmd\r\n'));
      expect(await locateClaudeDetailed({ ...win, isExecutable: () => false, runner })).toEqual({ path: null, shimOnly: true });
      expect(await locateClaude({ ...win, isExecutable: (p) => p.endsWith('claude.cmd'), runner: mockRunner(() => fail('', 1)).runner })).toBeNull();
      expect(await locateClaudeDetailed({ ...win, isExecutable: (p) => p.endsWith('claude.cmd'), runner: mockRunner(() => fail('', 1)).runner })).toEqual({ path: null, shimOnly: true });
    });
    it('nothing at all', async () => {
      const { runner } = mockRunner(() => fail('', 1));
      expect(await locateClaudeDetailed({ ...win, isExecutable: () => false, runner })).toEqual({ path: null, shimOnly: false });
    });
  });
});
