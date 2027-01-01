import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUNDLED_PYTHON_ENV,
  bundledPython3State,
  bundledPythonProblem,
  bundledPythonReady,
  findBundledPython,
  findOwnPython3,
  hasOwnPython,
  initBundledPython,
  needsIoEncoding,
  parsePythonVersion,
  pathWithPython,
  planPython,
  python3State,
  recheckBundledPython,
  shippedFailure,
  type PythonChecks,
} from '../../src/main/system/bundled-python';
import { childEnv, type Runner, type RunResult } from '../../src/main/system/exec';
import { checkPrereqs } from '../../src/main/system/prereqs';

const DIR = 'C:\\App\\resources\\python';
const P3 = `${DIR}\\as-python3`;
const P = `${DIR}\\as-python`;
const bundled = { dir: DIR, python3Dir: P3, pythonDir: P };
const STORE = 'C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps';
const OWN = 'C:\\Python312';
const SHIMS = 'C:\\Users\\x\\.pyenv\\shims';
const SYS = 'C:\\Windows\\System32';
const HOME = 'C:\\Users\\x';

const result = (code: number | null, stdout = '', error: string | null = null, stderr = ''): RunResult => ({ code, stdout, stderr, error });
const stub = vi.fn<Runner>(async () => result(9009));
const real = vi.fn<Runner>(async () => result(0, 'ok\r\n'));
const folders = (map: Record<string, string[]>) => async (dir: string) => map[dir] ?? [];
const input = (pathValue: string, map: Record<string, string[]>, runner: Runner, env?: NodeJS.ProcessEnv) => ({
  pathValue,
  home: HOME,
  bundled,
  runner,
  list: folders(map),
  ...(env ? { env } : {}),
});
const own = (pathValue: string, map: Record<string, string[]>, runner: Runner) => hasOwnPython(input(pathValue, map, runner));
const own3 = (pathValue: string, map: Record<string, string[]>, runner: Runner) => findOwnPython3(input(pathValue, map, runner));
const says = (version: string) => vi.fn<Runner>(async () => result(0, `${version}\r\n`));

const checks = (over: Partial<PythonChecks> = {}): PythonChecks => ({ ownPython3: null, ownPython: false, python3Failure: null, pythonFailure: null, ...over });
const kept = (major = 3, minor = 12) => ({ version: [major, minor] as [number, number], behindStub: false });

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  initBundledPython({ env: {}, resourcesPath: '', packaged: false }, real, 'win32'); // back to no bundle
});

describe('findBundledPython', () => {
  it('names the packaged folder or the override, on Windows only, whether or not the files are there', () => {
    const i = { env: {}, resourcesPath: 'C:\\App\\resources', packaged: true };
    expect(findBundledPython(i, 'win32')).toEqual(bundled);
    expect(findBundledPython({ ...i, packaged: false }, 'win32')).toBeNull();
    expect(findBundledPython({ ...i, packaged: false, env: { [BUNDLED_PYTHON_ENV]: 'D:\\py' } }, 'win32')?.python3Dir).toBe('D:\\py\\as-python3');
    expect(findBundledPython(i, 'darwin')).toBeNull();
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
    expect(stub).toHaveBeenCalledExactlyOnceWith(`${STORE}\\python.exe`, ['-c', "print('ok')"], { cwd: HOME, timeoutMs: 5000 });
  });
  it('counts a real Store Python, and lets the first folder with a python decide', async () => {
    expect(await own(`${STORE}\\`, { [`${STORE}\\`]: ['python.exe'] }, real)).toBe(true);
    const map = { [STORE]: ['python.exe'], [OWN]: ['python.exe'] };
    expect(await own(`${STORE};${OWN}`, map, stub)).toBe(false);
    expect(stub).toHaveBeenCalledTimes(1);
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
    const map = { [`${P.toUpperCase()}\\`]: ['python.exe'], [DIR]: ['python.exe'] };
    expect(await own(`${P.toUpperCase()}\\;${DIR}`, map, real)).toBe(false);
  });
});

describe('parsePythonVersion', () => {
  it('reads the probe and `-V`, and nothing else', () => {
    expect(parsePythonVersion('3.12\r\n')).toEqual([3, 12]);
    expect(parsePythonVersion('Python 3.9.13\r\n')).toEqual([3, 9]);
    expect(parsePythonVersion('Python 3.15.0rc1')).toEqual([3, 15]);
    expect(parsePythonVersion('Python was not found; run without arguments to install')).toBeNull();
    expect(parsePythonVersion('INFO: Could not find files for the given pattern(s).')).toBeNull();
    expect(parsePythonVersion('')).toBeNull();
  });
});

describe('findOwnPython3', () => {
  it('runs python3.exe by its full path, in WindowsApps or not', async () => {
    for (const dir of [OWN, STORE]) {
      const runner = says('3.12');
      expect(await own3(`${SYS};"${dir}"`, { [dir]: ['Python3.exe'] }, runner)).toEqual(kept());
      expect(runner).toHaveBeenCalledExactlyOnceWith(`${dir}\\python3.exe`, ['-c', "import sys;print('%d.%d'%sys.version_info[:2])"], { cwd: HOME, timeoutMs: 10_000 });
    }
  });
  it('runs a shim pair from its folder with constant arguments', async () => {
    for (const script of ['python3.bat', 'python3.cmd']) {
      const runner = says('Python 3.11.4');
      expect(await findOwnPython3(input(SHIMS, { [SHIMS]: ['python3', script] }, runner, { SystemRoot: 'D:\\Win' }))).toEqual(kept(3, 11));
      expect(runner).toHaveBeenCalledExactlyOnceWith('D:\\Win\\System32\\cmd.exe', ['/d', '/c', `.\\${script}`, '-V'], { cwd: SHIMS, timeoutMs: 10_000, env: { SystemRoot: 'D:\\Win' } });
    }
  });
  it('does not count a lone .bat or a lone extensionless file', async () => {
    expect(await own3(`${SHIMS};${OWN}`, { [SHIMS]: ['python3.bat'], [OWN]: ['python3'] }, real)).toBeNull();
    expect(real).not.toHaveBeenCalled();
  });
  it('stops at the first one: older than 3.9 or failing outside WindowsApps is no own python3', async () => {
    const map = { [OWN]: ['python3.exe'], [SHIMS]: ['python3.exe'] };
    for (const runner of [says('3.8'), says('2.7'), stub, vi.fn<Runner>(async () => Promise.reject(new Error('UNKNOWN'))), vi.fn<Runner>(async () => result(null, '3.12', 'timeout'))]) {
      runner.mockClear();
      expect(await own3(`${OWN};${SHIMS}`, map, runner)).toBeNull();
      expect(runner).toHaveBeenCalledTimes(1);
    }
    expect(await own3(OWN, map, says('3.9'))).toEqual(kept(3, 9));
  });
  it('goes on past the Store shortcut, and says that it is in the way', async () => {
    const runner = vi.fn<Runner>(async (cmd) => (cmd.startsWith(STORE) ? result(9009) : result(0, '3.12')));
    expect(await own3(`${STORE};${OWN}`, { [STORE]: ['python3.exe'], [OWN]: ['python3.exe'] }, runner)).toEqual({ version: [3, 12], behindStub: true });
  });
  it('never counts the shipped folders', async () => {
    expect(await own3(`${P3};${DIR}`, { [P3]: ['python3.exe'], [DIR]: ['python3.exe'] }, says('3.12'))).toBeNull();
  });
});

describe('shippedFailure', () => {
  const exe = `${P3}\\python3.exe`;
  const run = (runner: Runner) => shippedFailure(exe, input('', {}, runner));
  it('asks for json and hashlib, once, with 30 s', async () => {
    expect(await run(real)).toBeNull();
    expect(real).toHaveBeenCalledExactlyOnceWith(exe, ['-c', "import json,hashlib;print('ok')"], { cwd: HOME, timeoutMs: 30_000 });
  });
  it('gives the raw reason, with no second try for a failure', async () => {
    for (const [answer, reason] of [
      [result(null, '', 'spawn ENOENT'), 'spawn ENOENT'],
      [result(1, '', null, 'ImportError: x'), 'ImportError: x'],
      [result(3), 'exit 3'],
    ] as const) {
      const runner = vi.fn<Runner>(async () => answer);
      expect(await run(runner)).toBe(`${exe}: ${reason}`);
      expect(runner).toHaveBeenCalledTimes(1);
    }
    expect(await run(async () => Promise.reject(new Error('UNKNOWN')))).toBe(`${exe}: UNKNOWN`);
  });
  it('tries once more after a timeout only', async () => {
    const slow = vi.fn<Runner>().mockResolvedValueOnce(result(null, '', 'timeout')).mockResolvedValue(result(0, 'ok'));
    expect(await run(slow)).toBeNull();
    const dead = vi.fn<Runner>(async () => result(null, '', 'timeout'));
    expect(await run(dead)).toBe(`${exe}: no answer after 30 s`);
    expect(dead).toHaveBeenCalledTimes(2);
    // The app's runner names a timeout by its message, so the time taken tells too.
    vi.useFakeTimers();
    const killed = vi.fn<Runner>(async () => {
      vi.advanceTimersByTime(30_000);
      return result(null, '', 'Command failed');
    });
    expect(await run(killed)).toBe(`${exe}: no answer after 30 s`);
    expect(killed).toHaveBeenCalledTimes(2);
  });
});

describe('the plan', () => {
  it('shipped first until the checks end', () => {
    expect(planPython(null)).toEqual({ python3: 'first', python: 'first' });
  });
  it('decides each name on its own', () => {
    expect(planPython(checks())).toEqual({ python3: 'first', python: 'first' });
    expect(planPython(checks({ ownPython: true }))).toEqual({ python3: 'first', python: 'last' });
    expect(planPython(checks({ ownPython3: kept() }))).toEqual({ python3: 'last', python: 'first' });
    expect(planPython(checks({ ownPython3: { version: [3, 12], behindStub: true } })).python3).toBe('first');
  });
  it('leaves a broken shipped folder out, own Python or not', () => {
    expect(planPython(checks({ python3Failure: 'x', pythonFailure: 'x' }))).toEqual({ python3: 'out', python: 'out' });
    expect(planPython(checks({ python3Failure: 'x', ownPython3: kept() }))).toEqual({ python3: 'out', python: 'first' });
  });
  it('says which python3 the scripts get', () => {
    expect(python3State(checks())).toBe('shipped');
    expect(python3State(checks({ ownPython3: kept() }))).toBe('own');
    expect(python3State(checks({ ownPython3: kept(), python3Failure: 'x' }))).toBe('own');
    expect(python3State(checks({ python3Failure: 'x' }))).toBe('none');
    expect(python3State(checks({ python3Failure: 'x', ownPython3: { version: [3, 12], behindStub: true } }))).toBe('none');
    expect(python3State(checks({ pythonFailure: 'x' }))).toBe('shipped');
  });
  it('sets the pipe encoding only for an own python3 older than 3.15 and a person who chose nothing', () => {
    expect(needsIoEncoding(checks({ ownPython3: kept(3, 14) }), {})).toBe(true);
    expect(needsIoEncoding(checks({ ownPython3: kept(3, 15) }), {})).toBe(false);
    expect(needsIoEncoding(checks({ ownPython3: { version: [3, 12], behindStub: true } }), {})).toBe(false);
    expect(needsIoEncoding(checks(), {})).toBe(false);
    expect(needsIoEncoding(null, {})).toBe(false);
    for (const key of ['PYTHONIOENCODING', 'PythonIoEncoding', 'PYTHONUTF8', 'pythonutf8']) {
      expect(needsIoEncoding(checks({ ownPython3: kept() }), { [key]: '' })).toBe(false);
    }
  });
});

describe('pathWithPython', () => {
  const first = { python3: 'first', python: 'first' } as const;
  it('places each shipped folder where the plan says', () => {
    const base = `${OWN};${SYS}`;
    expect(pathWithPython(base, bundled, first, 'win32')).toBe(`${P3};${P};${base}`);
    expect(pathWithPython(base, bundled, { python3: 'first', python: 'last' }, 'win32')).toBe(`${P3};${base};${P}`);
    expect(pathWithPython(base, bundled, { python3: 'last', python: 'first' }, 'win32')).toBe(`${P};${base};${P3}`);
    expect(pathWithPython(base, bundled, { python3: 'last', python: 'last' }, 'win32')).toBe(`${base};${P3};${P}`);
    expect(pathWithPython(base, bundled, { python3: 'out', python: 'first' }, 'win32')).toBe(`${P};${base}`);
    expect(pathWithPython(base, bundled, { python3: 'out', python: 'out' }, 'win32')).toBe(base);
  });
  it('never puts the runtime folder on PATH, nor a folder twice', () => {
    const once = pathWithPython(SYS, bundled, first, 'win32');
    expect(once.split(';')).not.toContain(DIR);
    expect(pathWithPython(`${DIR};${once};${P.toUpperCase()}\\`, bundled, first, 'win32')).toBe(once);
  });
  it('is unchanged outside Windows and without a bundle', () => {
    expect(pathWithPython('/usr/bin:/bin', bundled, first, 'darwin')).toBe('/usr/bin:/bin');
    expect(pathWithPython(`${SYS};;`, null, first, 'win32')).toBe(`${SYS};;`);
  });
});

describe('childEnv with a bundled Python', () => {
  /** A computer whose own python and python3 are `version`; the shipped one is broken when `broken`. */
  const machine = (version: string, broken = () => false) =>
    vi.fn<Runner>(async (cmd) => {
      if (cmd.startsWith(DIR)) return broken() ? result(null, '', 'spawn ENOENT') : result(0, 'ok');
      return result(0, version);
    });
  const OWN_BOTH = { [OWN]: ['python.exe', 'python3.exe'] };
  const init = (env: NodeJS.ProcessEnv, runner: Runner, map: Record<string, string[]>) =>
    initBundledPython({ env: { [BUNDLED_PYTHON_ENV]: DIR, ...env }, resourcesPath: '', packaged: false }, runner, 'win32', folders(map));
  const child = (base: NodeJS.ProcessEnv, platform: NodeJS.Platform = 'win32') => childEnv({}, base, () => null, platform);
  const parts = (base: NodeJS.ProcessEnv) => {
    const e = child(base);
    expect(Object.keys(e).filter((k) => k.toLowerCase() === 'path')).toHaveLength(1);
    return (e.Path ?? '').split(';');
  };

  it('puts the shipped ones first until the checks end, then after the person own', async () => {
    init({ Path: OWN }, machine('3.12'), OWN_BOTH);
    expect(parts({ Path: OWN }).slice(0, 3)).toEqual([P3, P, OWN]);
    expect(bundledPython3State()).toBeNull();
    await bundledPythonReady();
    const after = parts({ Path: OWN });
    expect(after[0]).toBe(OWN);
    expect(after.slice(-2)).toEqual([P3, P]);
    expect(bundledPython3State()).toBe('own');
    expect(child({ Path: OWN }).PYTHONIOENCODING).toBe('utf-8');
    expect(child({ Path: OWN, PythonUtf8: '0' }).PYTHONIOENCODING).toBeUndefined();
  });
  it('sets no encoding for the shipped one or a new own one', async () => {
    for (const [version, map] of [['3.15', OWN_BOTH], ['3.12', {}]] as const) {
      init({ Path: OWN }, machine(version), map);
      await bundledPythonReady();
      expect(child({ Path: OWN }).PYTHONIOENCODING).toBeUndefined();
    }
  });
  it('leaves a broken shipped copy off PATH and says why only with no own python3; a recheck clears it', async () => {
    let broken = true;
    init({ Path: SYS }, machine('', () => broken), {});
    await bundledPythonReady();
    expect(parts({ Path: SYS }).filter((p) => p === P3 || p === P)).toEqual([]);
    expect(bundledPython3State()).toBe('none');
    expect(bundledPythonProblem()).toBe(`${P3}\\python3.exe: spawn ENOENT`);
    broken = false;
    const again = recheckBundledPython();
    expect(bundledPython3State()).toBe('none'); // the last answer stands until the new one
    await again;
    expect(bundledPythonProblem()).toBeNull();
    expect(parts({ Path: SYS }).slice(0, 2)).toEqual([P3, P]);

    init({ Path: OWN }, machine('3.10', () => true), OWN_BOTH);
    await bundledPythonReady();
    expect(bundledPython3State()).toBe('own');
    expect(bundledPythonProblem()).toBeNull();
  });
  it('reaches the requirements only when no python3 works, and a forced check over a problem runs the probes again, without waiting', async () => {
    let broken = true;
    const runner = machine('', () => broken);
    const prereqs = (forcePlugin: boolean) => checkPrereqs({ hqPath: null, claudePath: null, forcePlugin, runner: async () => result(1) });
    init({ Path: SYS }, runner, {});
    await bundledPythonReady();
    expect((await prereqs(false)).python).toEqual({ detail: `${P3}\\python3.exe: spawn ENOENT` });
    broken = false;
    runner.mockClear();
    expect((await prereqs(false)).python).toBeDefined();
    expect(runner).not.toHaveBeenCalled();
    expect((await prereqs(true)).python).toBeDefined(); // the answer of now
    await bundledPythonReady();
    expect(runner).toHaveBeenCalledTimes(2);
    expect(await prereqs(false)).not.toHaveProperty('python');
  });
  it('leaves other systems and a run without a bundle alone', async () => {
    init({}, real, {});
    expect(child({ PATH: '/a' }, 'darwin').PATH).not.toContain(DIR);
    initBundledPython({ env: {}, resourcesPath: '', packaged: false }, real, 'win32');
    await recheckBundledPython();
    const without = parts({ Path: SYS });
    expect(without[0]).toBe(SYS);
    expect(without.filter((p) => p.startsWith(DIR))).toEqual([]);
    expect(bundledPython3State()).toBeNull();
  });
});
