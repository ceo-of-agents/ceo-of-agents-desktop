import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUNDLED_PYTHON_ENV,
  bundledPythonReady,
  findBundledPython,
  hasOwnPython,
  initBundledPython,
  pathWithPython,
} from '../../src/main/system/bundled-python';
import { childEnv, type Runner, type RunResult } from '../../src/main/system/exec';

const DIR = 'C:\\App\\resources\\python';
const ALIAS = `${DIR}\\as-python`;
const bundled = { dir: DIR, aliasDir: ALIAS };
const STORE = 'C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps';
const OWN = 'C:\\Python312';
const SYS = 'C:\\Windows\\System32';

const result = (code: number, stdout = '', error: string | null = null): RunResult => ({ code, stdout, stderr: '', error });
const stub = vi.fn<Runner>(async () => result(9009));
const real = vi.fn<Runner>(async () => result(0, 'ok\r\n'));
const folders = (map: Record<string, string[]>) => async (dir: string) => map[dir] ?? [];
const own = (pathValue: string, map: Record<string, string[]>, runner: Runner) =>
  hasOwnPython({ pathValue, home: 'C:\\Users\\x', bundled, runner, list: folders(map) });

afterEach(() => {
  vi.clearAllMocks();
  initBundledPython({ env: {}, resourcesPath: '', packaged: false }, real, 'win32'); // back to no bundle
});

describe('findBundledPython', () => {
  it('finds the packaged folder or the override, on Windows only, and only complete', () => {
    const i = { env: {}, resourcesPath: 'C:\\App\\resources', packaged: true };
    expect(findBundledPython(i, 'win32', () => true)).toEqual(bundled);
    expect(findBundledPython({ ...i, packaged: false }, 'win32', () => true)).toBeNull();
    expect(findBundledPython({ ...i, packaged: false, env: { [BUNDLED_PYTHON_ENV]: 'D:\\py' } }, 'win32', () => true)?.dir).toBe('D:\\py');
    expect(findBundledPython(i, 'darwin', () => true)).toBeNull();
    expect(findBundledPython(i, 'win32', (f) => !f.includes('as-python'))).toBeNull();
  });
});

describe('hasOwnPython', () => {
  it('is false with no python on PATH, and py does not count', async () => {
    expect(await own(`${SYS};;relative`, { [SYS]: ['cmd.exe', 'py.exe', 'python3.exe'], relative: ['python.exe'] }, real)).toBe(false);
    expect(real).not.toHaveBeenCalled();
  });
  it('takes a python.exe, .bat or .cmd outside WindowsApps without running it', async () => {
    for (const name of ['Python.exe', 'python.bat', 'PYTHON.CMD']) expect(await own(`${SYS};"${OWN}"`, { [OWN]: [name] }, stub)).toBe(true);
    expect(stub).not.toHaveBeenCalled();
  });
  it('runs the file in WindowsApps once: the Store shortcut does not count', async () => {
    expect(await own(STORE, { [STORE]: ['python.exe'] }, stub)).toBe(false);
    expect(stub).toHaveBeenCalledExactlyOnceWith(`${STORE}\\python.exe`, ['-c', "print('ok')"], { cwd: 'C:\\Users\\x', timeoutMs: 5000 });
  });
  it('counts a real Store Python, and goes on past the shortcut', async () => {
    expect(await own(`${STORE}\\`, { [`${STORE}\\`]: ['python.exe'] }, real)).toBe(true);
    const map = { [STORE]: ['python.exe'], [OWN]: ['python.exe'] };
    expect(await own(`${STORE};${OWN}`, map, stub)).toBe(true);
    stub.mockClear();
    expect(await own(`${OWN};${STORE}`, map, stub)).toBe(true);
    expect(stub).not.toHaveBeenCalled();
  });
  it('treats a run that throws, fails or times out as no Python', async () => {
    const map = { [STORE]: ['python.exe'] };
    expect(await own(STORE, map, async () => Promise.reject(new Error('EINVAL')))).toBe(false);
    expect(await own(STORE, map, async () => result(0, 'ok', 'timeout'))).toBe(false);
  });
  it('never counts the shipped folders as the person own', async () => {
    expect(await own(`${ALIAS.toUpperCase()}\\;${DIR}`, { [`${ALIAS.toUpperCase()}\\`]: ['python.exe'], [DIR]: ['python.exe'] }, real)).toBe(false);
  });
});

describe('pathWithPython', () => {
  it('without an own python: both shipped folders first', () => {
    expect(pathWithPython(`${SYS};${STORE}`, bundled, false, 'win32')).toBe(`${DIR};${ALIAS};${SYS};${STORE}`);
  });
  it('with an own python: python3 first, python last', () => {
    expect(pathWithPython(`${OWN};${SYS}`, bundled, true, 'win32')).toBe(`${DIR};${OWN};${SYS};${ALIAS}`);
  });
  it('never adds a folder twice', () => {
    const once = pathWithPython(SYS, bundled, false, 'win32');
    expect(pathWithPython(`${once};${ALIAS.toUpperCase()}\\`, bundled, true, 'win32')).toBe(`${DIR};${SYS};${ALIAS}`);
  });
  it('is unchanged outside Windows and without a bundle', () => {
    expect(pathWithPython('/usr/bin:/bin', bundled, false, 'darwin')).toBe('/usr/bin:/bin');
    expect(pathWithPython(`${SYS};;`, null, false, 'win32')).toBe(`${SYS};;`);
  });
});

describe('childEnv with a bundled Python', () => {
  const init = (env: NodeJS.ProcessEnv, runner: Runner, map: Record<string, string[]>) =>
    initBundledPython({ env: { [BUNDLED_PYTHON_ENV]: DIR, ...env }, resourcesPath: '', packaged: false }, runner, 'win32', () => true, folders(map));
  const parts = (base: NodeJS.ProcessEnv, platform: NodeJS.Platform = 'win32') => {
    const e = childEnv({}, base, () => null, platform);
    expect(Object.keys(e).filter((k) => k.toLowerCase() === 'path')).toHaveLength(1);
    return (e.Path ?? e.PATH ?? '').split(platform === 'win32' ? ';' : ':');
  };

  it('puts the shipped one first until the search ends, then python last for a person who has one', async () => {
    init({ Path: OWN }, real, { [OWN]: ['python.exe'] });
    expect(parts({ Path: OWN }).slice(0, 3)).toEqual([DIR, ALIAS, OWN]);
    await bundledPythonReady();
    const after = parts({ Path: OWN });
    expect(after.slice(0, 2)).toEqual([DIR, OWN]);
    expect(after.at(-1)).toBe(ALIAS);
  });
  it('leaves other systems and a run without a bundle alone', () => {
    init({}, real, {});
    expect(parts({ PATH: '/a' }, 'darwin')).not.toContain(DIR);
    initBundledPython({ env: {}, resourcesPath: '', packaged: false }, real, 'win32');
    const without = parts({ Path: SYS });
    expect(without[0]).toBe(SYS);
    expect(without.filter((p) => p === DIR || p === ALIAS)).toEqual([]);
  });
});
