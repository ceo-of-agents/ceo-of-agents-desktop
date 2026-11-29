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
    it('scans an absolute PATH entry for claude.exe, quotes and case-insensitive key', async () => {
      const { runner, calls } = mockRunner(() => ok(''));
      const env = { Path: '"C:\\x";C:\\y\\;;C:\\y' };
      const r = await locateClaude({ ...win, env, isExecutable: (p) => p === 'C:\\y\\claude.exe', runner });
      expect(r).toBe('C:\\y\\claude.exe');
      expect(calls).toHaveLength(0);
    });
    it('ignores relative PATH entries (the current directory is never searched)', async () => {
      const { runner, calls } = mockRunner(() => ok(''));
      const env = { Path: '.;bin;..\\x;C:\\z' };
      const seen: string[] = [];
      const r = await locateClaudeDetailed({ ...win, env, isExecutable: (p) => (seen.push(p), false), runner });
      expect(r).toEqual({ path: null, shimOnly: false });
      expect(seen.filter((p) => !p.startsWith('C:\\u\\'))).toEqual(['C:\\z\\claude.exe', 'C:\\z\\claude.cmd', 'C:\\z\\claude.bat']);
      expect(calls).toHaveLength(0);
    });
    it('a .cmd or .bat shim alone is not found, but is reported', async () => {
      const { runner, calls } = mockRunner(() => ok(''));
      const env = { Path: 'C:\\p' };
      expect(await locateClaudeDetailed({ ...win, env, isExecutable: (p) => p === 'C:\\p\\claude.cmd', runner })).toEqual({ path: null, shimOnly: true });
      expect(await locateClaudeDetailed({ ...win, env, isExecutable: (p) => p === 'C:\\p\\claude.bat', runner })).toEqual({ path: null, shimOnly: true });
      expect(await locateClaude({ ...win, env, isExecutable: (p) => p.endsWith('claude.cmd'), runner })).toBeNull();
      expect(calls).toHaveLength(0);
    });
    it('nothing at all', async () => {
      const { runner, calls } = mockRunner(() => fail('', 1));
      expect(await locateClaudeDetailed({ ...win, env: {}, isExecutable: () => false, runner })).toEqual({ path: null, shimOnly: false });
      expect(calls).toHaveLength(0);
    });
  });
});
