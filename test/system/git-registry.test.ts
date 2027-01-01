// Windows: Git for Windows installed in a folder of the person's choice, found through the registry.
import { afterEach, describe, expect, it } from 'vitest';
import { childEnv, gitForWindowsDir, setGitForWindowsDir } from '../../src/main/system/exec';
import { checkGit } from '../../src/main/system/prereqs';
import { shellFor } from '../../src/main/system/user-command';
import { fakeRunner } from './fix-fakes';
import { fail, ok } from './helpers';

const REG = 'C:\\Windows\\System32\\reg.exe';
const CUSTOM = 'D:\\Tools\\My Git';
const system = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' };
const query = (hive: string): string[] => ['query', `${hive}\\Software\\GitForWindows`, '/v', 'InstallPath', '/reg:64'];
const answer = (value: string, type = 'REG_SZ') => ok(`\r\nHKEY_LOCAL_MACHINE\\Software\\GitForWindows\r\n    InstallPath    ${type}    ${value}\r\n\r\n`);

/** Git works only at `works`; the registry holds `hklm` and `hkcu`. */
const computer = (o: { hklm?: ReturnType<typeof ok>; hkcu?: ReturnType<typeof ok>; works?: string }) =>
  fakeRunner((cmd, args) => {
    if (cmd === REG) return (args[1].startsWith('HKLM') ? o.hklm : o.hkcu) ?? fail('not found');
    return cmd === o.works ? ok('git version 2.50.0') : fail('not found');
  });
const check = (c: ReturnType<typeof computer>) => checkGit(c.runner, 'win32', system);
const path = (): string => childEnv({}, { Path: 'C:\\Windows' }, () => null, 'win32').Path!;

afterEach(() => setGitForWindowsDir(null));

describe('Git for Windows in a custom folder', () => {
  it.each(['hklm', 'hkcu'] as const)('is found through %s, then on PATH and in the "!" shell', async (hive) => {
    const c = computer({ [hive]: answer(CUSTOM), works: `${CUSTOM}\\cmd\\git.exe` });
    expect(await check(c)).toEqual({ found: true, version: '2.50.0', devToolsMissing: false });
    expect(c.calls.filter((x) => x.cmd === REG).map((x) => x.args)).toEqual([query('HKLM'), query('HKCU')]);
    expect(path().split(';')).toContain(`${CUSTOM}\\cmd`);
    const bash = `${CUSTOM}\\bin\\bash.exe`;
    expect(shellFor('ls', { platform: 'win32', env: system, isFile: (p) => p === bash })).toEqual({ file: bash, args: ['-c', 'ls'] });
    // The usual places are asked without that folder on PATH; once they work it is forgotten.
    const usual = computer({ works: 'git' });
    await check(usual);
    expect(usual.calls[0].env!.PATH ?? usual.calls[0].env!.Path).not.toContain('My Git');
    expect(gitForWindowsDir()).toBeNull();
    expect(path()).not.toContain('My Git');
  });

  it.each([
    ['a UNC path', answer('\\\\server\\share\\Git')],
    ['a relative path', answer('Git')],
    ['a quote', answer('C:\\Git" & calc & "')],
    ['a second PATH entry', answer('C:\\Git;C:\\evil')],
    ['a control character', answer('C:\\Git\u0007')],
    ['another value type', answer(CUSTOM, 'REG_EXPAND_SZ')],
    ['an empty value', answer('')],
  ])('refuses %s', async (_name, hostile) => {
    const c = computer({ hklm: hostile, hkcu: hostile });
    expect(await check(c)).toMatchObject({ found: false, gitForWindowsMissing: true });
    expect(c.calls.filter((x) => x.cmd !== REG && x.cmd !== 'git' && !x.cmd.startsWith('C:\\Program Files'))).toEqual([]);
    expect(gitForWindowsDir()).toBeNull();
  });
});
