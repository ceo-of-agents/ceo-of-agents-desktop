import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEV } from '../../src/main/config';
import type { AppEvent, PluginActionState, PluginStatus, PrereqStatus } from '../../src/shared/types';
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
afterEach(() => {
  DEV.pluginDir = null;
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('bundled plugin status and folder', () => {
  it('a missing install becomes the bundled copy, and only then is its folder passed to sessions', async () => {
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
    expect(mocks.installPlugin).toHaveBeenCalledWith('claude', hqDir);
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
