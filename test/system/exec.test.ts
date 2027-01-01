import { describe, expect, it } from 'vitest';
import { childEnv, usualBinDirs } from '../../src/main/system/exec';

const winEnv = { USERPROFILE: 'C:\\Users\\x', APPDATA: 'C:\\Users\\x\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local', ProgramFiles: 'C:\\Program Files' };

describe('usualBinDirs', () => {
  it('macOS dirs are unchanged', () => {
    expect(usualBinDirs('/h', 'darwin')).toEqual(['/h/.local/bin', '/h/.claude/local', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']);
  });
  it('Windows: claude dirs, Git and GitHub CLI, no POSIX dirs', () => {
    expect(usualBinDirs('C:\\Users\\x', 'win32', winEnv)).toEqual([
      'C:\\Users\\x\\.local\\bin',
      'C:\\Users\\x\\.claude\\local',
      'C:\\Users\\x\\AppData\\Roaming\\npm',
      'C:\\Users\\x\\AppData\\Local\\Programs\\claude',
      'C:\\Program Files\\Git\\cmd',
      'C:\\Program Files\\GitHub CLI',
      'C:\\Users\\x\\AppData\\Local\\Programs\\Git\\cmd',
    ]);
  });
});

describe('childEnv', () => {
  it('macOS: colon-separated PATH, existing entries kept first', () => {
    const e = childEnv({}, { PATH: '/a:/usr/bin' }, () => null, 'darwin');
    expect(e.PATH?.startsWith('/a:/usr/bin:')).toBe(true);
    expect(e.PATH).toContain('/opt/homebrew/bin');
    expect(e.GIT_TERMINAL_PROMPT).toBe('0');
  });
  it('Windows: semicolon-separated, written back to the existing key, never two variants', () => {
    const e = childEnv({}, { ...winEnv, Path: 'C:\\Windows\\System32;C:\\Users\\x\\.local\\bin' }, () => null, 'win32');
    expect(Object.keys(e).filter((k) => k.toLowerCase() === 'path')).toEqual(['Path']);
    const parts = (e.Path ?? '').split(';');
    expect(parts[0]).toBe('C:\\Windows\\System32');
    expect(parts.filter((p) => p === 'C:\\Users\\x\\.local\\bin')).toHaveLength(1);
    expect(parts).toContain('C:\\Program Files\\Git\\cmd');
    expect(parts.some((p) => p.startsWith('/'))).toBe(false);
  });
  it('Windows: creates PATH when there is none', () => {
    const e = childEnv({}, winEnv, () => null, 'win32');
    expect(e.PATH).toContain('C:\\Users\\x\\.local\\bin');
  });
});
