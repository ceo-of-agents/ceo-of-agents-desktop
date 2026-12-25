import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEV } from '../../src/main/config';
import type { AppEvent, PluginActionState, PluginStatus, PrereqStatus } from '../../src/shared/types';
import { pluginErrorVars } from '../../src/shared/button-labels';
import { t } from '../../src/shared/strings';
import { waitFor } from './helpers';

const mocks = vi.hoisted(() => ({ checkPrereqs: vi.fn(), installPlugin: vi.fn() }));
vi.mock('../../src/main/system/prereqs', () => ({ checkPrereqs: mocks.checkPrereqs }));
vi.mock('../../src/main/system/plugin', async (orig) => ({ ...(await orig<typeof import('../../src/main/system/plugin')>()), installPlugin: mocks.installPlugin, fetchLatestRelease: vi.fn() }));

import { OrgManager } from '../../src/main/org/org-manager';

const BUNDLED = { dir: '/app/Resources/plugin/ceo-of-agents', version: '0.28.0' };

/** What `pluginStatus` returns before the bundled copy is considered (source null, as when nothing is installed). */
const raw = (over: Partial<PluginStatus> = {}): PluginStatus => ({
  state: 'missing', installed: null, latest: '0.28.0', updateAvailable: false, hqFrameworkVersion: '0.27.0', orgUpdateAvailable: false, belowMinimum: false, minimum: '0.13.0', latestCheckFailed: false, dev: false,
  source: null, bundledVersion: '0.28.0', updateTarget: '0.28.0', ...over,
});
const installed = (): PluginStatus => raw({ state: 'ok', installed: '0.28.0', source: 'installed' });
const prereq = (p: PluginStatus | null, signedIn = true): PrereqStatus => ({ claude: { found: true, path: 'claude', version: '2.1.330', supported: true, range: '>=2' }, signedIn, git: { found: true }, plugin: p }) as unknown as PrereqStatus;

let root: string;
let hqDir: string;
let events: AppEvent[];
let restarts: number;
let manager: OrgManager;
let orgId: string;
let next: PluginStatus | null;
let signedIn: boolean;
let hasBundled: boolean;

const actions = (): PluginActionState[] => events.filter((e): e is Extract<AppEvent, { type: 'plugin-action' }> => e.type === 'plugin-action').map((e) => e.state);
const lastStatus = () => (manager as unknown as { rt: Map<string, { plugin: PluginStatus | null }> }).rt.get(orgId)?.plugin ?? null;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-bundled-mgr-')));
  hqDir = path.join(root, 'hq');
  fs.mkdirSync(hqDir);
  events = [];
  restarts = 0;
  signedIn = true;
  hasBundled = true;
  next = raw();
  mocks.checkPrereqs.mockReset().mockImplementation(async () => prereq(next ? { ...next } : null, signedIn));
  mocks.installPlugin.mockReset().mockResolvedValue({ ok: true, error: null });
  manager = new OrgManager({ dataDir: path.join(root, 'data'), settings: {} as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: (e) => events.push(e), bundled: () => (hasBundled ? BUNDLED : null) });
  orgId = manager.registry.add(hqDir).id;
  const fakeSession = { restartSessions: async () => { restarts++; }, emitThreadStates: () => undefined };
  (manager as unknown as { runtime(id: string): { session: unknown } }).runtime(orgId).session = fakeSession;
  await manager.refreshPrereqs(null); // finds claude, no org
  events = [];
});
afterEach(async () => {
  DEV.pluginDir = null;
  vi.restoreAllMocks();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('bundled plugin status and folder', () => {
  it('a missing install becomes the bundled copy, and only then is its folder passed to sessions', async () => {
    mocks.installPlugin.mockResolvedValue({ ok: false, error: 'offline' }); // the bundled copy stays in use
    expect(manager.pluginDirFor(orgId)).toBeNull(); // status never read: none
    const p = (await manager.refreshPrereqs(orgId)).plugin;
    expect(p).toMatchObject({ state: 'ok', source: 'bundled', installed: '0.28.0', updateAvailable: false });
    expect(manager.pluginDirFor(orgId)).toBe(BUNDLED.dir);
  });
  it('an installed copy (any scope) is used as it is: no bundled folder', async () => {
    next = installed();
    expect((await manager.refreshPrereqs(orgId)).plugin?.source).toBe('installed');
    expect(manager.pluginDirFor(orgId)).toBeNull();
  });
  it('an unknown status never loads the bundled copy (it could be a second copy), and starts no install', async () => {
    next = raw({ state: 'unknown' });
    expect((await manager.refreshPrereqs(orgId)).plugin).toMatchObject({ state: 'unknown', source: null });
    expect(manager.pluginDirFor(orgId)).toBeNull();
    await tick();
    expect(mocks.installPlugin).not.toHaveBeenCalled();
  });
  it('without a bundled copy in the build nothing changes', async () => {
    hasBundled = false;
    next = raw({ bundledVersion: null });
    expect((await manager.refreshPrereqs(orgId)).plugin).toMatchObject({ state: 'missing', source: null });
    expect(manager.pluginDirFor(orgId)).toBeNull();
    await tick();
    expect(mocks.installPlugin).not.toHaveBeenCalled();
  });
  it('the development folder wins: its status, its folder, no install', async () => {
    DEV.pluginDir = path.join(root, 'dev-plugin');
    expect((await manager.refreshPrereqs(orgId)).plugin).toMatchObject({ state: 'ok', source: 'dev', dev: true });
    expect(manager.pluginDirFor(orgId)).toBe(DEV.pluginDir);
    await tick();
    expect(mocks.installPlugin).not.toHaveBeenCalled();
  });
  it('a process start waits until the status of the org is known', async () => {
    mocks.installPlugin.mockResolvedValue({ ok: false, error: 'offline' }); // the bundled copy stays in use
    const ready = (manager as unknown as { pluginReady(id: string): Promise<void> }).pluginReady(orgId);
    await ready;
    expect(lastStatus()?.source).toBe('bundled');
    expect(manager.pluginDirFor(orgId)).toBe(BUNDLED.dir);
    mocks.checkPrereqs.mockClear();
    await (manager as unknown as { pluginReady(id: string): Promise<void> }).pluginReady(orgId); // known: no new read
    expect(mocks.checkPrereqs).not.toHaveBeenCalled();
  });
  it('with an unusable CLI the start does not wait (it fails on its own)', async () => {
    signedIn = false;
    await manager.refreshPrereqs(null);
    mocks.checkPrereqs.mockClear();
    await (manager as unknown as { pluginReady(id: string): Promise<void> }).pluginReady(orgId);
    expect(mocks.checkPrereqs).not.toHaveBeenCalled();
  });
});

describe('background install of the bundled plugin', () => {
  it('runs once per org: quiet while it runs, then the status becomes installed; no restart', async () => {
    mocks.installPlugin.mockImplementation(async () => {
      next = installed(); // the install lands: the next status read sees it
      return { ok: true, error: null };
    });
    await manager.refreshPrereqs(orgId);
    await waitFor(() => mocks.installPlugin.mock.calls.length === 1);
    expect(mocks.installPlugin).toHaveBeenCalledWith('claude', hqDir, undefined, undefined, 'topBar');
    await waitFor(() => lastStatus()?.source === 'installed');
    expect(actions()[0]).toEqual({ running: true, action: 'install', error: null, background: true });
    expect(actions().at(-1)).toEqual({ running: false, action: 'install', error: null, background: true });
    expect(restarts).toBe(0);
    expect(manager.pluginDirFor(orgId)).toBeNull(); // the next process drops --plugin-dir
  });
  it('a refresh while the copy is still bundled starts no second install', async () => {
    mocks.installPlugin.mockResolvedValue({ ok: false, error: 'offline' });
    await manager.refreshPrereqs(orgId);
    await waitFor(() => mocks.installPlugin.mock.calls.length === 1 && !actions().at(-1)?.running);
    await manager.refreshPrereqs(orgId, true);
    await manager.refreshPrereqs(orgId, true);
    await tick();
    expect(mocks.installPlugin).toHaveBeenCalledTimes(1);
  });
  it('a failure is not blocking: an error with the background flag, the bundled copy keeps running, no restart', async () => {
    mocks.installPlugin.mockResolvedValue({ ok: false, error: 'Could not install the ceo-of-agents plugin.\nnetwork down' });
    await manager.refreshPrereqs(orgId);
    await waitFor(() => actions().some((a) => !a.running));
    expect(actions().at(-1)).toEqual({ running: false, action: 'install', error: 'Could not install the ceo-of-agents plugin.\nnetwork down', background: true });
    expect(lastStatus()).toMatchObject({ state: 'ok', source: 'bundled' });
    expect(manager.pluginDirFor(orgId)).toBe(BUNDLED.dir);
    expect(restarts).toBe(0);
  });
  it('a throwing install ends as a failure too', async () => {
    mocks.installPlugin.mockRejectedValue(new Error('spawn failed'));
    await manager.refreshPrereqs(orgId);
    await waitFor(() => actions().some((a) => !a.running));
    expect(actions().at(-1)).toMatchObject({ running: false, error: 'spawn failed', background: true });
  });
  it('is not started when Claude Code is not signed in', async () => {
    signedIn = false;
    await manager.refreshPrereqs(null);
    await manager.refreshPrereqs(orgId);
    await tick();
    expect(mocks.installPlugin).not.toHaveBeenCalled();
  });
  it('is not started when a copy is installed', async () => {
    next = installed();
    await manager.refreshPrereqs(orgId);
    await tick();
    expect(mocks.installPlugin).not.toHaveBeenCalled();
  });
  it('a failed background install and a failed retry both give the top bar text', async () => {
    const real = await vi.importActual<typeof import('../../src/main/system/plugin')>('../../src/main/system/plugin');
    const offline = async () => ({ code: 1, stdout: '', stderr: 'boom', error: null });
    mocks.installPlugin.mockImplementation((claude: string, hq: string, _runner: unknown, scope?: 'project' | 'user', shownIn?: 'setup' | 'topBar') => real.installPlugin(claude, hq, offline, scope, shownIn));
    const text = `${t('plugin.err.addSource.topBar', pluginErrorVars('topBar'))}\nboom`;
    await manager.refreshPrereqs(orgId);
    await waitFor(() => actions().some((a) => !a.running));
    expect(actions().at(-1)?.error).toBe(text);
    events = [];
    await manager.installPlugin(orgId);
    expect(actions().at(-1)?.error).toBe(text);
  });
  it('a failed background install without a reason falls back to the top bar text', async () => {
    mocks.installPlugin.mockResolvedValue({ ok: false, error: null });
    await manager.refreshPrereqs(orgId);
    await waitFor(() => actions().some((a) => !a.running));
    expect(actions().at(-1)?.error).toBe(t('plugin.err.install.topBar', pluginErrorVars('topBar')));
  });
  it('the manual retry runs through installPlugin without restarting sessions while the bundled copy is in use', async () => {
    mocks.installPlugin.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await manager.refreshPrereqs(orgId);
    await waitFor(() => actions().some((a) => !a.running));
    events = [];
    next = installed();
    await manager.installPlugin(orgId);
    expect(mocks.installPlugin).toHaveBeenCalledTimes(2);
    expect(actions()[0]).toEqual({ running: true, action: 'install', error: null });
    expect(actions().at(-1)).toEqual({ running: false, action: 'install', error: null });
    expect(restarts).toBe(0);
    expect(lastStatus()?.source).toBe('installed');
  });
  it('a manual install with no bundled copy still restarts the sessions (as before)', async () => {
    hasBundled = false;
    next = raw({ bundledVersion: null });
    await manager.refreshPrereqs(orgId);
    await manager.installPlugin(orgId);
    expect(restarts).toBe(1);
  });
});

describe('no second plugin copy once the app installed the plugin', () => {
  it('window: the install succeeded, the re-read is not done yet and the status still says bundled: no bundled folder', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    mocks.installPlugin.mockImplementation(async () => {
      // the install lands, but the forced re-read of the list is slow
      mocks.checkPrereqs.mockReset().mockImplementation(async () => {
        await gate;
        return prereq({ ...next! }, signedIn);
      });
      return { ok: true, error: null };
    });
    await manager.refreshPrereqs(orgId); // starts the background install
    await waitFor(() => mocks.checkPrereqs.mock.calls.length === 1); // install done, forced re-read waiting
    expect(lastStatus()?.source).toBe('bundled');
    expect(manager.pluginDirFor(orgId)).toBeNull();
    release();
  });
  it('mismatch: the re-read list still says bundled after a successful install: no bundled folder, ever', async () => {
    mocks.installPlugin.mockResolvedValue({ ok: true, error: null }); // `next` stays 'missing' (bundled)
    await manager.refreshPrereqs(orgId);
    await waitFor(() => mocks.installPlugin.mock.calls.length === 1 && actions().some((a) => !a.running));
    await tick();
    expect(lastStatus()?.source).toBe('bundled');
    expect(manager.pluginDirFor(orgId)).toBeNull();
    await manager.refreshPrereqs(orgId, true);
    expect(manager.pluginDirFor(orgId)).toBeNull();
  });
  it('the manual install drops the bundled folder at once, also when the status stays bundled', async () => {
    mocks.installPlugin.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await manager.refreshPrereqs(orgId);
    await waitFor(() => actions().some((a) => !a.running));
    expect(manager.pluginDirFor(orgId)).toBe(BUNDLED.dir); // a failed install changes nothing
    await manager.installPlugin(orgId);
    expect(lastStatus()?.source).toBe('bundled');
    expect(manager.pluginDirFor(orgId)).toBeNull();
  });
  it('the development folder still wins', async () => {
    DEV.pluginDir = path.join(root, 'dev-plugin');
    (manager as unknown as { installedByApp: Set<string> }).installedByApp.add(orgId);
    expect(manager.pluginDirFor(orgId)).toBe(DEV.pluginDir);
  });
});

describe('first start with a failed plugin check', () => {
  const ready = () => (manager as unknown as { pluginReady(id: string): Promise<void> }).pluginReady(orgId);
  const notices = () => actions().filter((a) => a.recheck);

  it('a failed read shows a notice, loads no plugin, and a Retry that works clears it', async () => {
    mocks.checkPrereqs.mockReset().mockRejectedValue(new Error('list failed'));
    await ready();
    expect(notices().at(-1)).toEqual({ running: false, action: null, error: 'The add-on check failed, so this chat started without the add-on.', recheck: true });
    expect(manager.pluginDirFor(orgId)).toBeNull();
    mocks.installPlugin.mockResolvedValue({ ok: false, error: 'offline' }); // keeps the bundled copy in use
    mocks.checkPrereqs.mockReset().mockImplementation(async () => prereq({ ...next! }, signedIn));
    await manager.refreshPrereqs(orgId, true);
    expect(notices().at(-1)).toEqual({ running: false, action: null, error: null, recheck: true });
    expect(manager.pluginDirFor(orgId)).toBe(BUNDLED.dir); // the next message starts with the right copy
  });
  it('an unknown state shows the notice too, and stays visible while the re-check is unknown', async () => {
    next = raw({ state: 'unknown' });
    await ready();
    expect(notices().at(-1)?.error).toBeTruthy();
    expect(manager.pluginDirFor(orgId)).toBeNull();
    await manager.refreshPrereqs(orgId, true);
    expect(notices().at(-1)?.error).toBeTruthy();
    next = installed();
    await manager.refreshPrereqs(orgId, true);
    expect(notices().at(-1)?.error).toBeNull();
    expect(manager.pluginDirFor(orgId)).toBeNull();
  });
  it('a known status shows no notice', async () => {
    await ready();
    expect(notices()).toEqual([]);
  });
});
