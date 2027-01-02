import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, type Runner, type RunResult } from '../../src/main/system/exec';
import { checkClaude } from '../../src/main/system/prereqs';
import type { LatestQuery, LatestResult } from '../../src/main/system/claude-latest';
import type { ClaudeUpdatePolicy } from '../../src/main/system/claude-update-policy';
import { ClaudeUpdater, decideClaudeUpdate } from '../../src/main/system/claude-updater';
import { t } from '../../src/shared/strings';
import type { ClaudeStatus, ClaudeUpdateStatus } from '../../src/shared/types';

const range = { min: '2.1.300', maxExclusive: '2.2.0' };
const free = { disabled: false, minimumVersion: null, maximumVersion: null };

describe('decideClaudeUpdate', () => {
  it.each([
    ['unknown', null, free, '2.1.356'],
    ['disabled', '2.1.340', { ...free, disabled: true }, '2.1.356'],
    ['checkFailed', '2.1.340', free, null],
    ['upToDate', '2.1.356', free, '2.1.356'],
    ['upToDate', '2.1.356', free, '2.1.352'], // an older stable: never a downgrade
    ['upToDate', '2.2.4', free, '2.1.352'],
    ['unsupported', '2.1.340', free, '2.2.0'],
    ['limited', '2.1.340', { ...free, maximumVersion: '2.1.350' }, '2.1.356'],
    ['available', '2.1.340', { ...free, maximumVersion: '2.1.356' }, '2.1.356'],
    ['limited', '2.1.340', { ...free, minimumVersion: '2.1.360' }, '2.1.356'],
    ['available', '2.1.99', free, '2.1.356'],
  ] as const)('%s for %s', (state, current, policy, latest) => {
    expect(decideClaudeUpdate({ current, policy, latest, range })).toBe(state);
  });
});

const NATIVE = '/home/me/.local/bin/claude';
const status = (version: string | null, p = NATIVE): ClaudeStatus => ({ found: true, path: p, version, supported: true, range: '>=2.1.326 <2.2.0' });
const done: RunResult = { code: 0, stdout: 'ok', stderr: '', error: null };

function setup(o: { version?: string | null; path?: string; latest?: string | null; updateTo?: string | null; result?: RunResult; installing?: () => boolean } = {}) {
  const world = {
    claude: status(o.version === undefined ? '2.1.340' : o.version, o.path),
    onDisk: o.version === undefined ? '2.1.340' : o.version,
    latest: o.latest === undefined ? '2.1.356' : o.latest,
    policy: { ...free, channel: 'latest' } as ClaudeUpdatePolicy,
    now: 1_000_000,
  };
  const emitted: ClaudeUpdateStatus[] = [];
  const notices: string[] = [];
  const queries: LatestQuery[] = [];
  const latest = vi.fn(async (q: LatestQuery): Promise<LatestResult> => {
    queries.push(q);
    return world.latest ? { ok: true, version: world.latest } : { ok: false };
  });
  const runner = vi.fn<Runner>(async () => {
    world.onDisk = o.updateTo === undefined ? world.latest : o.updateTo;
    return o.result ?? done;
  });
  const refresh = vi.fn(async () => {
    world.claude = { ...world.claude, version: world.onDisk };
    updater.prereqChanged();
  });
  const updater: ClaudeUpdater = new ClaudeUpdater({
    claude: () => world.claude,
    refresh,
    policy: async () => world.policy,
    latest,
    runner,
    installing: o.installing,
    emit: (s) => emitted.push(s),
    notice: (text) => notices.push(text),
    now: () => world.now,
  });
  return { updater, world, emitted, notices, queries, latest, runner, refresh };
}

const MIN = 60_000;

describe('ClaudeUpdater.check', () => {
  it('says available and caches for 6 h', async () => {
    const { updater, world, latest } = setup();
    expect(await updater.check()).toMatchObject({ state: 'available', current: '2.1.340', latest: '2.1.356', native: true, command: 'claude update', checking: false });
    world.now += 5 * 60 * MIN;
    await updater.check();
    expect(latest).toHaveBeenCalledTimes(1);
    world.now += 61 * MIN;
    await updater.check();
    expect(latest).toHaveBeenCalledTimes(2);
  });

  it('a failed check is retried after 10 min at the earliest', async () => {
    const { updater, world, latest } = setup({ latest: null });
    expect((await updater.check()).state).toBe('checkFailed');
    world.now += 9 * MIN;
    await updater.check();
    expect(latest).toHaveBeenCalledTimes(1);
    world.now += 2 * MIN;
    await updater.check();
    expect(latest).toHaveBeenCalledTimes(2);
  });

  it('concurrent calls share one reading; a forced one reads the installed version again first', async () => {
    const { updater, world, latest, refresh } = setup();
    await Promise.all([updater.check(), updater.check()]);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    world.onDisk = '2.1.356';
    expect(await updater.check(true)).toMatchObject({ state: 'upToDate', current: '2.1.356' });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a forced call during an automatic check runs its own afterwards', async () => {
    const { updater, latest, refresh } = setup();
    await Promise.all([updater.check(), updater.check(true)]);
    expect(latest).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not ask the network with updates disabled or no readable Claude Code', async () => {
    const a = setup();
    a.world.policy = { ...a.world.policy, disabled: true };
    expect((await a.updater.check()).state).toBe('disabled');
    const b = setup({ version: null });
    expect((await b.updater.check()).state).toBe('unknown');
    expect(a.latest).not.toHaveBeenCalled();
    expect(b.latest).not.toHaveBeenCalled();
  });

  it('asks for the source of the install and channel', async () => {
    const { updater, world, queries } = setup({ path: '/opt/homebrew/Caskroom/claude-code@latest/2.1.340/claude' });
    world.policy = { ...world.policy, channel: 'stable' };
    expect(await updater.check()).toMatchObject({ native: false, command: 'brew upgrade claude-code@latest' });
    expect(queries[0]).toEqual({ method: 'brew', channel: 'stable', cask: 'claude-code@latest' });
  });

  it('prereqChanged recomputes without the network, and forgets the version of another kind of install', async () => {
    const { updater, world, latest } = setup();
    await updater.check();
    world.claude = status('2.1.356');
    updater.prereqChanged();
    expect(updater.status()).toMatchObject({ state: 'upToDate', current: '2.1.356' });
    world.claude = status('2.1.340', '/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js');
    updater.prereqChanged();
    expect(updater.status()).toMatchObject({ state: 'unknown', latest: null, native: false });
    expect(latest).toHaveBeenCalledTimes(1);
  });
});

describe('ClaudeUpdater.update', () => {
  it('runs once for two calls, judges by the version read back and tells once', async () => {
    const { updater, runner, notices, emitted } = setup();
    const a = updater.update();
    const b = updater.update();
    expect(a).toBe(b);
    expect(await a).toEqual({ ok: true });
    expect(runner).toHaveBeenCalledTimes(1);
    expect(runner.mock.calls[0][1]).toEqual(['update']);
    expect(runner.mock.calls[0][2]?.cwd).toBe(os.tmpdir());
    expect(notices).toEqual(['Claude Code is now 2.1.356. Chats use it from their next message.']);
    expect(emitted.map((s) => s.state)).toContain('updating');
    expect(updater.status()).toMatchObject({ state: 'upToDate', current: '2.1.356', error: null });
  });

  it('refuses another kind of install and runs nothing', async () => {
    const { updater, runner } = setup({ path: '/opt/homebrew/bin/claude' });
    expect(await updater.update()).toMatchObject({ ok: false, error: expect.stringContaining(t('req.claude.installLatest')) });
    expect(runner).not.toHaveBeenCalled();
  });

  it.each([
    ['upToDate', (w: ReturnType<typeof setup>['world']) => (w.latest = '2.1.340'), 'Claude Code is now 2.1.340. Chats use it from their next message.'],
    ['disabled', (w: ReturnType<typeof setup>['world']) => (w.policy = { ...w.policy, disabled: true }), 'Updates are turned off in the Claude Code settings'],
    ['limited', (w: ReturnType<typeof setup>['world']) => (w.policy = { ...w.policy, maximumVersion: '2.1.341' }), 'Claude Code 2.1.356 is out, but the settings on this computer do not allow it'],
    ['unsupported', (w: ReturnType<typeof setup>['world']) => (w.latest = '2.2.0'), 'Claude Code 2.2.0 is out, but this app does not support it yet'],
    // updated in a terminal meanwhile
    ['upToDate', (w: ReturnType<typeof setup>['world']) => (w.onDisk = '2.1.360'), 'Claude Code is now 2.1.360. Chats use it from their next message.'],
  ])('reads everything afresh, refuses when it is %s and says why once', async (state, change, said) => {
    const { updater, world, runner, notices } = setup();
    expect((await updater.check()).state).toBe('available');
    change(world);
    const a = updater.update();
    expect(updater.update()).toBe(a);
    expect((await a).ok).toBe(false);
    expect(updater.status().state).toBe(state);
    expect(notices).toEqual([said]);
    expect(runner).not.toHaveBeenCalled();
  });

  it('a newest version that cannot be read ends in failed, and a retry can succeed', async () => {
    const { updater, world, runner, notices } = setup();
    await updater.check();
    world.latest = null;
    expect(await updater.update()).toEqual({ ok: false, error: 'Could not check for updates' });
    expect(updater.status()).toMatchObject({
      state: 'failed',
      current: '2.1.340',
      latest: '2.1.356',
      error: 'the newest version could not be read. Check your connection and try again.',
    });
    expect(runner).not.toHaveBeenCalled();
    expect(notices).toEqual([]);
    world.latest = '2.1.356';
    expect(await updater.update()).toEqual({ ok: true });
    expect(runner).toHaveBeenCalledTimes(1);
    expect(updater.status()).toMatchObject({ state: 'upToDate', current: '2.1.356', error: null });
  });

  it.each([
    ['the version did not change (still 2.1.340)', '2.1.340'],
    ['the new version could not be read', null],
    ['the installed version went back to 2.1.330', '2.1.330'],
    ['the installed version is now 2.2.1, which this app does not support', '2.2.1'],
  ])('fails when %s', async (reason, updateTo) => {
    const { updater, notices } = setup({ updateTo });
    expect(await updater.update()).toEqual({ ok: false, error: `Claude Code could not be updated: ${reason}` });
    expect(updater.status()).toMatchObject({ state: 'failed', error: reason });
    expect(notices).toEqual([]);
  });

  it('a failed command gives its reason and output, and the state stays until the next check', async () => {
    const { updater, world } = setup({ updateTo: '2.1.340', result: { code: 1, stdout: '', stderr: 'Permission denied\nmore', error: null } });
    expect(await updater.update()).toMatchObject({ ok: false, detail: 'Permission denied\nmore' });
    updater.prereqChanged();
    await updater.check();
    expect(updater.status()).toMatchObject({ state: 'failed', error: 'Permission denied', detail: 'Permission denied\nmore' });
    world.now += 7 * 60 * MIN;
    expect(await updater.check()).toMatchObject({ state: 'available', error: null });
    expect(updater.status().detail).toBeUndefined();
  });

  it('a check that began before an update writes nothing', async () => {
    const { updater, latest } = setup();
    let release!: (r: LatestResult) => void;
    latest.mockImplementationOnce(() => new Promise<LatestResult>((r) => (release = r)));
    const checking = updater.check();
    await vi.waitFor(() => expect(latest).toHaveBeenCalled());
    await updater.update();
    release({ ok: false });
    await checking;
    expect(updater.status().state).toBe('upToDate');
  });
});

describe.skipIf(process.platform === 'win32')('ClaudeUpdater with a fake binary', () => {
  let dir = '';
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('updates it and reads the new version back', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-fake-claude-'));
    const bin = path.join(dir, 'claude');
    const state = path.join(dir, 'version');
    fs.writeFileSync(state, '2.1.340\n');
    fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "update" ]; then echo 2.1.356 > "${state}"; echo updated; else echo "$(cat "${state}") (Claude Code)"; fi\n`, { mode: 0o755 });
    let claude = await checkClaude(bin, run);
    const notices: string[] = [];
    const updater = new ClaudeUpdater({
      claude: () => claude,
      refresh: async () => {
        claude = await checkClaude(bin, run);
      },
      policy: async () => ({ ...free, channel: 'latest' }),
      latest: async () => ({ ok: true, version: '2.1.356' }),
      emit: () => undefined,
      notice: (text) => notices.push(text),
    });
    expect(await updater.check()).toMatchObject({ state: 'available', current: '2.1.340' });
    expect(await updater.update()).toEqual({ ok: true });
    expect(updater.status()).toMatchObject({ state: 'upToDate', current: '2.1.356' });
    expect(notices).toHaveLength(1);
  }, 60_000);
});

describe('ClaudeUpdater and an install', () => {
  it('refuses while Claude Code is being installed, and runs afterwards', async () => {
    let installing = true;
    const { updater, runner, notices } = setup({ installing: () => installing });
    expect(await updater.update()).toEqual({ ok: false, error: t('claudeUpdate.installing') });
    expect(runner).not.toHaveBeenCalled();
    expect(notices).toEqual([t('claudeUpdate.installing')]);
    installing = false;
    expect(await updater.update()).toEqual({ ok: true });
    expect(runner).toHaveBeenCalledTimes(1);
  });
});
