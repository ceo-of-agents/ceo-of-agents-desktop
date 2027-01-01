// macOS: an unaccepted Xcode licence does not block the app, which then uses the Git of the Command Line Tools.
import { afterEach, describe, expect, it } from 'vitest';
import { childEnv, setDeveloperDir, usualBinDirs } from '../../src/main/system/exec';
import { checkGit } from '../../src/main/system/prereqs';
import { shellFor } from '../../src/main/system/user-command';
import { fakeRunner } from './fix-fakes';
import { fail, ok } from './helpers';

const CLT = '/Library/Developer/CommandLineTools';
const LICENCE = 'You have not agreed to the Xcode license agreements. Please run sudo xcodebuild -license.';
const env = (): NodeJS.ProcessEnv => childEnv({}, { PATH: '/usr/bin' }, () => null, 'darwin');

/** Git works only with the Command Line Tools' folder, unless `plain`. */
const computer = (o: { plain?: boolean; tools?: boolean } = {}) =>
  fakeRunner((cmd, _args, e) => {
    if (cmd === 'xcode-select') return ok('/Applications/Xcode.app/Contents/Developer');
    if (e?.DEVELOPER_DIR === CLT) return o.tools === false ? fail(LICENCE, 69) : ok('git version 2.39.5');
    return o.plain ? ok('git version 2.40.0') : fail(LICENCE, 69);
  });

afterEach(() => setDeveloperDir(null));

describe('DEVELOPER_DIR', () => {
  it('is set for every later process when only the Command Line Tools work, and cleared when the plain check works again', async () => {
    const blocked = computer();
    expect(await checkGit(blocked.runner, 'darwin', {}, () => true)).toEqual({ found: true, version: '2.39.5', devToolsMissing: false });
    expect(env().DEVELOPER_DIR).toBe(CLT);
    // The first attempt runs without the app's own override.
    await checkGit(blocked.runner, 'darwin', {}, () => true);
    const gits = blocked.calls.filter((c) => c.cmd === 'git');
    expect(gits.map((c) => c.env?.DEVELOPER_DIR)).toEqual([undefined, CLT, undefined, CLT]);
    await checkGit(computer({ plain: true }).runner, 'darwin', {}, () => true);
    expect(env().DEVELOPER_DIR).toBeUndefined();
  });

  it('is tried too when xcode-select finds no developer folder', async () => {
    const { runner } = fakeRunner((cmd, _a, e) => (cmd === 'xcode-select' ? fail('no path', 2) : e?.DEVELOPER_DIR === CLT ? ok('git version 2.39.5') : fail('x')));
    expect((await checkGit(runner, 'darwin', {}, () => true)).found).toBe(true);
  });

  it('is not set without the Command Line Tools, or when they do not work either', async () => {
    const none = computer();
    expect(await checkGit(none.runner, 'darwin', {}, () => false)).toMatchObject({ found: false, cause: 'license' });
    expect(none.calls.filter((c) => c.cmd === 'git')).toHaveLength(1);
    expect(await checkGit(computer({ tools: false }).runner, 'darwin', {}, () => true)).toMatchObject({ found: false, cause: 'license' });
    expect(env().DEVELOPER_DIR).toBeUndefined();
  });

  it('never overrides the one the person set', async () => {
    const c = computer();
    expect((await checkGit(c.runner, 'darwin', { DEVELOPER_DIR: '/mine' }, () => true)).found).toBe(false);
    expect(c.calls.filter((x) => x.cmd === 'git')).toHaveLength(1);
    setDeveloperDir(CLT);
    expect(childEnv({}, { PATH: '', DEVELOPER_DIR: '/mine' }, () => null, 'darwin').DEVELOPER_DIR).toBe('/mine');
    expect(childEnv({}, { Path: '' }, () => null, 'win32').DEVELOPER_DIR).toBeUndefined();
  });
});

describe('Git installed for one Windows user', () => {
  const vars = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
  const folder = 'C:\\Users\\u\\AppData\\Local\\Programs\\Git';

  it('is on the PATH, found by the check and used for commands', async () => {
    expect(usualBinDirs('C:\\Users\\u', 'win32', vars)).toContain(`${folder}\\cmd`);
    const { runner } = fakeRunner((cmd) => (cmd === `${folder}\\cmd\\git.exe` ? ok('git version 2.56.1') : fail('no')));
    expect((await checkGit(runner, 'win32', vars)).found).toBe(true);
    expect(shellFor('ls', { platform: 'win32', env: vars, isFile: (p) => p === `${folder}\\bin\\bash.exe` })).toEqual({ file: `${folder}\\bin\\bash.exe`, args: ['-c', 'ls'] });
  });
});
