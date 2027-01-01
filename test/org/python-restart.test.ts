// When the Python checks change their answer, a chat moves to the new PATH at its next message: nothing running is cut.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrgSession } from '../../src/main/org/org-session';
import { BUNDLED_PYTHON_ENV, bundledPythonReady, initBundledPython, recheckBundledPython, withBundledPython } from '../../src/main/system/bundled-python';
import type { Runner, Spawner } from '../../src/main/system/exec';
import type { Settings } from '../../src/shared/types';
import { FAKE_ORG, waitFor } from './helpers';

const DIR = 'C:\\App\\resources\\python';
const P3 = `${DIR}\\as-python3`;

let root: string;
let gate: string;
let broken: boolean;
let org: OrgSession;
let spawns: Array<{ args: string[]; path: string }>;

const runner: Runner = async (cmd) => (cmd.startsWith(DIR) && broken ? { code: null, stdout: '', stderr: '', error: 'spawn ENOENT' } : { code: 0, stdout: 'ok', stderr: '', error: null });
const pending = (): boolean => (org as any).runPending('cos', null); // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-python-'));
  const hq = path.join(root, 'hq');
  fs.mkdirSync(hq);
  fs.writeFileSync(path.join(hq, 'org.yaml'), 'org:\n  id: T\n  name: Test Org\n');
  fs.writeFileSync(path.join(hq, 'CLAUDE.md'), '# Test\n');
  gate = path.join(root, 'gate');
  broken = false;
  spawns = [];
  initBundledPython({ env: { [BUNDLED_PYTHON_ENV]: DIR, Path: 'C:\\Windows' }, resourcesPath: '', packaged: false }, runner, 'win32', async () => []);
  await bundledPythonReady();
  const spawner: Spawner = (_c, args, opts) => {
    // The test runs on any system: the PATH a Windows child would get from the same state.
    spawns.push({ args, path: withBundledPython('C:\\Windows', 'win32') });
    return spawn(process.execPath, [FAKE_ORG, ...args], { ...opts, env: { ...process.env, FAKE_GATE: gate } });
  };
  org = new OrgSession('o1', hq, path.join(root, 'data'), {
    claudePath: () => 'claude',
    spawner,
    settings: () => ({ permissionMode: 'default', effort: 'medium', cosModel: null, modelTiers: [] }) as unknown as Settings,
    broker: { register: () => '{}', unregister: () => undefined, denyPending: () => 0 } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart: () => null,
    emit: () => undefined,
  });
});
afterEach(async () => {
  fs.writeFileSync(gate, '');
  await org.stopAll();
  initBundledPython({ env: {}, resourcesPath: '', packaged: false }, runner, 'win32');
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const replies = () => org.cos.info().entries.filter((e) => e.kind === 'assistant').length;
const answered = (n: number) => waitFor(() => replies() >= n && !org.cos.busy);
const damage = async () => {
  broken = true;
  // A forced check only runs again over a problem; here the recheck is asked for directly.
  await recheckBundledPython();
};

describe('another answer of the Python checks', () => {
  it('a running turn is not cut; the idle chat restarts with --resume and the new PATH at its next message', async () => {
    org.send('cos', 'one');
    await waitFor(() => spawns.length === 1);
    expect(pending()).toBe(false);
    await damage();
    expect(pending()).toBe(true);
    org.send('cos', 'two'); // while the turn runs: goes to the same process
    expect(spawns).toHaveLength(1);
    fs.writeFileSync(gate, '');
    await answered(2);
    expect(spawns).toHaveLength(1);
    org.send('cos', 'three');
    await answered(3);
    expect(spawns).toHaveLength(2);
    expect(spawns[1].args[spawns[1].args.indexOf('--resume') + 1]).toBe('sid-1');
    expect(spawns[0].path).toContain(P3);
    expect(spawns[1].path).not.toContain(P3);
    expect(pending()).toBe(false);
  }, 60_000);

  it('background work holds the restart, as for any other change', async () => {
    fs.writeFileSync(gate, '');
    org.send('cos', 'one');
    await answered(1);
    const tracker = (org as any).tracker; // eslint-disable-line @typescript-eslint/no-explicit-any
    const real = tracker.hasRunningBackground.bind(tracker);
    tracker.hasRunningBackground = () => true;
    await damage();
    org.send('cos', 'two');
    await answered(2);
    expect(spawns).toHaveLength(1);
    expect(pending()).toBe(true);
    tracker.hasRunningBackground = real;
    org.send('cos', 'three');
    await answered(3);
    expect(spawns).toHaveLength(2);
  }, 60_000);
});
