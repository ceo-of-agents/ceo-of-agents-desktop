import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUNDLED_PYTHON_ENV,
  CHECK_CAP_MS,
  bundledPython3State,
  bundledPythonProblem,
  bundledPythonReady,
  initBundledPython,
  onBundledPythonChange,
} from '../../src/main/system/bundled-python';
import type { Runner, RunResult } from '../../src/main/system/exec';
import { checkPrereqs } from '../../src/main/system/prereqs';

const DIR = 'C:\\App\\resources\\python';
const P3 = `${DIR}\\as-python3`;
const OWN = 'C:\\Python312';
const silent = `${P3}\\python3.exe: no answer after 20 s`;
const result = (code: number | null, stdout = '', error: string | null = null): RunResult => ({ code, stdout, stderr: '', error });
const never = <T>() => new Promise<T>(() => undefined);

/** A runner whose runs end only when the test says so. */
function held() {
  const runs: Array<{ cmd: string; end(r: RunResult): void }> = [];
  const runner: Runner = (cmd) => new Promise((end) => runs.push({ cmd, end }));
  return { runs, runner };
}

const init = (runner: Runner, list: (dir: string) => Promise<string[]> = async () => [], pathValue = OWN) =>
  initBundledPython({ env: { [BUNDLED_PYTHON_ENV]: DIR, Path: pathValue }, resourcesPath: '', packaged: false }, runner, 'win32', list);
const settled = (p: Promise<unknown>) => {
  const state = { done: false };
  void p.then(() => (state.done = true));
  return state;
};
const prereqs = (forcePlugin = false) => checkPrereqs({ hqPath: null, claudePath: null, forcePlugin, runner: async () => result(1) });

let changes: ReturnType<typeof vi.fn<() => void>>;
let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  changes = vi.fn<() => void>();
  stop = onBundledPythonChange(changes);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  initBundledPython({ env: {}, resourcesPath: '', packaged: false }, async () => result(0, 'ok'), 'win32'); // back to no bundle
});

describe('the Python checks and time', () => {
  it('a runner that never answers: the prerequisite check does not wait, the checks decide at the cap and not before', async () => {
    init(() => never());
    for (const force of [false, true]) expect(await prereqs(force)).not.toHaveProperty('python');
    const ready = settled(bundledPythonReady());
    await vi.advanceTimersByTimeAsync(CHECK_CAP_MS - 1);
    expect(ready.done).toBe(false);
    expect(bundledPython3State()).toBeNull();
    expect(changes).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready.done).toBe(true);
    expect(bundledPythonProblem()).toBe(silent);
    expect(changes).toHaveBeenCalledTimes(1);
    expect((await prereqs()).python).toEqual({ detail: silent });
  });

  it('a late answer replaces the verdict of the cap and tells the app once', async () => {
    const { runs, runner } = held();
    init(runner);
    await vi.advanceTimersByTimeAsync(CHECK_CAP_MS);
    expect(changes).toHaveBeenCalledTimes(1);
    for (const r of runs) r.end(result(0, 'ok'));
    await vi.advanceTimersByTimeAsync(0);
    expect(bundledPythonProblem()).toBeNull();
    expect(bundledPython3State()).toBe('shipped');
    // Both shipped interpreters answered: python3 changes the verdict, python its place on PATH.
    expect(changes).toHaveBeenCalledTimes(3);
  });

  it('a late answer that changes nothing tells nobody', async () => {
    const { runs, runner } = held();
    init(runner, async (dir) => (dir === OWN ? ['python.exe'] : []));
    for (const r of runs) r.end(result(0, 'ok'));
    await vi.advanceTimersByTimeAsync(0);
    await bundledPythonReady();
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('the answer of an outdated check is ignored', async () => {
    const { runs, runner } = held();
    init(runner);
    await vi.advanceTimersByTimeAsync(CHECK_CAP_MS);
    const old = [...runs];
    expect((await prereqs(true)).python).toEqual({ detail: silent }); // forced over a problem: runs again, without waiting
    await vi.advanceTimersByTimeAsync(0);
    expect(runs.length).toBe(old.length * 2);
    changes.mockClear();
    for (const r of old) r.end(result(0, 'ok'));
    await vi.advanceTimersByTimeAsync(0);
    expect(bundledPythonProblem()).toBe(silent);
    expect(changes).not.toHaveBeenCalled();
    for (const r of runs.slice(old.length)) r.end(result(0, 'ok'));
    await bundledPythonReady();
    expect(bundledPythonProblem()).toBeNull();
    const count = runs.length;
    await prereqs(true); // no problem: nothing runs again
    await vi.advanceTimersByTimeAsync(0);
    expect(runs.length).toBe(count);
  });

  it('lists each folder once; one that does not answer is skipped, after two the search stops, and ours stays first', async () => {
    const asked: string[] = [];
    const dead = ['\\\\gone\\a', '\\\\gone\\b'];
    const list = (dir: string) => {
      asked.push(dir);
      return dead.includes(dir) ? never<string[]>() : Promise.resolve(['python.exe', 'python3.exe']);
    };
    const runner = vi.fn<Runner>(async (cmd) => result(0, cmd.startsWith(DIR) ? 'ok' : '3.12'));
    init(runner, list, [dead[0], dead[1], OWN].join(';'));
    await vi.advanceTimersByTimeAsync(6000);
    await bundledPythonReady();
    expect(asked).toEqual(dead);
    expect(bundledPython3State()).toBe('shipped');

    // One dead folder before the own one: the later one is found but not kept, and its file is not run.
    asked.length = 0;
    runner.mockClear();
    init(runner, list, [dead[0], OWN].join(';'));
    await vi.advanceTimersByTimeAsync(3000);
    await bundledPythonReady();
    expect(asked).toEqual([dead[0], OWN]);
    expect(bundledPython3State()).toBe('shipped');
    expect(runner.mock.calls.every(([cmd]) => cmd.startsWith(DIR))).toBe(true);
  });

  it('a list that never answers: nothing waits for it', async () => {
    init(async () => result(0, 'ok'), () => never(), OWN);
    expect(await prereqs()).not.toHaveProperty('python');
    await vi.advanceTimersByTimeAsync(3000);
    await bundledPythonReady();
    expect(bundledPython3State()).toBe('shipped');
  });

  it('a chat start waits until the decision, and OrgManager init does not', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-python-mgr-')));
    const { OrgManager } = await import('../../src/main/org/org-manager');
    const mocks = await import('../../src/main/hq/discover');
    const scan = vi.spyOn(mocks, 'scanUsualPlaces').mockReturnValue([]);
    const events: Array<{ type: string; orgId?: string | null; status?: { python?: unknown } }> = [];
    const manager = new OrgManager({
      dataDir: root,
      settings: { migrateLegacy: () => undefined } as never,
      broker: {} as never,
      serverScript: 's',
      nodePath: 'node',
      emit: (e) => events.push(e as never),
      bundled: () => null,
    });
    try {
      init(() => never());
      await manager.init(); // resolves with the checks still running
      expect(bundledPython3State()).toBeNull();
      const chat = settled((manager as unknown as { pluginReady(id: string): Promise<void> }).pluginReady('o1'));
      await vi.advanceTimersByTimeAsync(CHECK_CAP_MS - 1);
      expect(chat.done).toBe(false);
      events.length = 0;
      await vi.advanceTimersByTimeAsync(1);
      expect(chat.done).toBe(true);
      await vi.waitFor(() => expect(events.filter((e) => e.type === 'prereq')).toHaveLength(1));
      expect(events.find((e) => e.type === 'prereq')).toMatchObject({ orgId: null, status: { python: { detail: silent } } });
    } finally {
      await manager.shutdown();
      scan.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
