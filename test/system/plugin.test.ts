import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { githubHttpsEnv } from '../../src/main/system/plugin-scopes';
import { run } from '../../src/main/system/exec';
import { bundledPluginStatus, PLUGIN_LIST_FAIL_TTL_MS, PLUGIN_LIST_TTL_MS, PluginListCache, clearLatestCache, devPluginStatus, fetchLatestRelease, installPlugin, isOfflineFailure, pluginStatus, updatePlugin } from '../../src/main/system/plugin';
import { pluginErrorVars } from '../../src/shared/button-labels';
import { t } from '../../src/shared/strings';
import type { Runner } from '../../src/main/system/exec';
import { fail, fixture, mockRunner, ok } from './helpers';

let dir: string;
beforeEach(() => {
  clearLatestCache();
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-hq-')));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const listRunner = (out: string) => mockRunner((l) => (l.includes('plugin list') ? ok(out) : undefined)).runner;
const writeOrg = (v: string) => fs.writeFileSync(path.join(dir, 'org.yaml'), `framework_version: ${v}\n`);

describe('pluginStatus', () => {
  it('ok with user scope, flags computed', async () => {
    writeOrg('0.12.0');
    const s = await pluginStatus('/c', dir, { runner: listRunner(fixture('plugin-list-user.json')), fetchLatest: async () => '0.15.0' });
    expect(s).toMatchObject({ state: 'ok', installed: '0.14.0', latest: '0.15.0', updateAvailable: true, hqFrameworkVersion: '0.12.0', orgUpdateAvailable: true, belowMinimum: false, minimum: '0.13.0' });
  });
  it('flags a failed latest check (fetch throws or returns null), not a missing fetcher', async () => {
    const runner = listRunner(fixture('plugin-list-user.json'));
    const nul = await pluginStatus('/c', dir, { runner, fetchLatest: async () => null });
    expect(nul).toMatchObject({ latest: null, updateAvailable: false, latestCheckFailed: true, dev: false });
    const thrown = await pluginStatus('/c', dir, {
      runner,
      fetchLatest: async () => {
        throw new Error('offline');
      },
    });
    expect(thrown.latestCheckFailed).toBe(true);
    expect((await pluginStatus('/c', dir, { runner })).latestCheckFailed).toBe(false);
    expect((await pluginStatus('/c', dir, { runner, fetchLatest: async () => '0.14.0' })).latestCheckFailed).toBe(false);
  });
  it('installed behind latest and hq behind installed', async () => {
    writeOrg('0.13.0');
    const s = await pluginStatus('/c', dir, { runner: listRunner(fixture('plugin-list-user.json')), fetchLatest: async () => '0.15.0' });
    expect(s).toMatchObject({ installed: '0.14.0', updateAvailable: true, orgUpdateAvailable: true, latestCheckFailed: false });
  });
  it('managed install behind latest: no Update offered, flagged managed', async () => {
    writeOrg('0.14.0');
    const out = JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: '0.14.0', scope: 'managed', enabled: true }]);
    const s = await pluginStatus('/c', dir, { runner: listRunner(out), fetchLatest: async () => '0.15.0' });
    expect(s).toMatchObject({ state: 'ok', installed: '0.14.0', managed: true, updateAvailable: false });
  });
  it('all equal', async () => {
    writeOrg('0.14.0');
    const s = await pluginStatus('/c', dir, { runner: listRunner(fixture('plugin-list-user.json')), fetchLatest: async () => '0.14.0' });
    expect(s).toMatchObject({ updateAvailable: false, orgUpdateAvailable: false, latestCheckFailed: false, dev: false });
  });
  it('ok with project scope via realpath (symlink)', async () => {
    const link = path.join(os.tmpdir(), `coa-link-${process.pid}-${Date.now()}`);
    fs.symlinkSync(dir, link);
    try {
      writeOrg('0.13.2');
      const out = fixture('plugin-list-project.json').replace("__PROJECT__", JSON.stringify(dir).slice(1, -1));
      const s = await pluginStatus('/c', link, { runner: listRunner(out) });
      expect(s).toMatchObject({ state: 'ok', installed: '0.13.2', latest: null, updateAvailable: false, orgUpdateAvailable: false });
    } finally {
      fs.rmSync(link);
    }
  });
  it('project entry for another folder is not installed here', async () => {
    const out = fixture('plugin-list-project.json').replace('__PROJECT__', '/somewhere/else');
    expect((await pluginStatus('/c', dir, { runner: listRunner(out) })).state).toBe('missing');
  });
  it('multi-scope: the project scope loads here, and the stale user scope still offers an update', async () => {
    const e = (scope: string, version: string, projectPath?: string) => ({ id: 'ceo-of-agents@ceo-of-agents', version, scope, enabled: true, ...(projectPath ? { projectPath } : {}) });
    const out = JSON.stringify([e('user', '0.20.0'), e('project', '0.23.0', dir)]);
    const s = await pluginStatus('/c', dir, { runner: listRunner(out), fetchLatest: async () => '0.23.0' });
    expect(s).toMatchObject({ state: 'ok', installed: '0.23.0', updateAvailable: true });
    const reversed = JSON.stringify([e('project', '0.23.0', dir), e('user', '0.23.0')]);
    expect((await pluginStatus('/c', dir, { runner: listRunner(reversed), fetchLatest: async () => '0.23.0' })).updateAvailable).toBe(false);
  });
  it('below minimum', async () => {
    const out = fixture('plugin-list-user.json').replace('0.14.0', '0.12.9');
    expect((await pluginStatus('/c', dir, { runner: listRunner(out) })).belowMinimum).toBe(true);
  });
  it('enabled-not-installed', async () => {
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'ceo-of-agents@ceo-of-agents': true } }));
    expect((await pluginStatus('/c', dir, { runner: listRunner('[]') })).state).toBe('enabled-not-installed');
  });
  it('missing', async () => {
    expect((await pluginStatus('/c', dir, { runner: listRunner(fixture('plugin-list-empty.json')) })).state).toBe('missing');
  });
  it('unknown on failure or garbage', async () => {
    expect((await pluginStatus('/c', dir, { runner: mockRunner(() => fail('x')).runner })).state).toBe('unknown');
    expect((await pluginStatus('/c', dir, { runner: listRunner('garbage') })).state).toBe('unknown');
  });
  it('runs plugin list in the folder', async () => {
    const { runner, calls } = mockRunner(() => ok('[]'));
    await pluginStatus('/c', dir, { runner });
    expect(calls[0].cwd).toBe(dir);
  });
});

describe('devPluginStatus', () => {
  it('reports the dev folder version, no update, dev flag', async () => {
    writeOrg('0.12.0');
    fs.mkdirSync(path.join(dir, '.claude-plugin'));
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '0.20.0' }));
    const base = await pluginStatus('/c', dir, { runner: listRunner(fixture('plugin-list-user.json')), fetchLatest: async () => '0.99.0' });
    const s = devPluginStatus(base, dir);
    expect(s).toMatchObject({ state: 'ok', installed: '0.20.0', updateAvailable: false, orgUpdateAvailable: true, dev: true });
  });
});

describe('fetchLatestRelease', () => {
  it('strips v and sends headers', async () => {
    let init: RequestInit | undefined;
    const f = (async (_u: unknown, i?: RequestInit) => {
      init = i;
      return new Response(JSON.stringify({ tag_name: 'v0.15.1' }));
    }) as typeof fetch;
    expect(await fetchLatestRelease(f)).toBe('0.15.1');
    expect(init?.headers).toMatchObject({ Accept: 'application/vnd.github+json', 'User-Agent': 'ceo-of-agents-app' });
  });
  it('null on 404 and network error', async () => {
    expect(await fetchLatestRelease((async () => new Response('{}', { status: 404 })) as typeof fetch)).toBeNull();
    expect(
      await fetchLatestRelease((async () => {
        throw new Error('offline');
      }) as typeof fetch),
    ).toBeNull();
  });
  it('caches', async () => {
    let n = 0;
    const f = (async () => {
      n++;
      return new Response(JSON.stringify({ tag_name: '1.0.0' }));
    }) as typeof fetch;
    await fetchLatestRelease(f);
    await fetchLatestRelease(f);
    expect(n).toBe(1);
    clearLatestCache();
    await fetchLatestRelease(f);
    expect(n).toBe(2);
  });
});

describe('installPlugin / updatePlugin', () => {
  it('install adds the marketplace only when missing', async () => {
    const a = mockRunner((l) => (l.includes('marketplace list') ? ok('[]') : ok()));
    expect(await installPlugin('/c', dir, a.runner)).toEqual({ ok: true, error: null });
    expect(a.calls.map((c) => c.args.join(' '))).toEqual([
      'plugin marketplace list --json',
      'plugin marketplace add ceo-of-agents/ceo-of-agents-core',
      'plugin install ceo-of-agents@ceo-of-agents --scope project',
    ]);
    expect(a.calls.every((c) => c.cwd === dir)).toBe(true);
    const b = mockRunner((l) => (l.includes('marketplace list') ? ok(fixture('marketplace-list.json')) : ok()));
    await installPlugin('/c', dir, b.runner);
    expect(b.calls.some((c) => c.args.includes('add'))).toBe(false);
  });
  it('install with scope user passes --scope user; the default stays project', async () => {
    const u = mockRunner((l) => (l.includes('marketplace list') ? ok(fixture('marketplace-list.json')) : ok()));
    expect(await installPlugin('/c', dir, u.runner, 'user')).toEqual({ ok: true, error: null });
    expect(u.calls.at(-1)?.args.join(' ')).toBe('plugin install ceo-of-agents@ceo-of-agents --scope user');
    const d = mockRunner((l) => (l.includes('marketplace list') ? ok(fixture('marketplace-list.json')) : ok()));
    await installPlugin('/c', dir, d.runner);
    expect(d.calls.at(-1)?.args.join(' ')).toBe('plugin install ceo-of-agents@ceo-of-agents --scope project');
  });
  it('install failure flags a missing connection as offline, another error not', async () => {
    const offline = mockRunner((l) => (l.includes('marketplace list') ? ok(fixture('marketplace-list.json')) : fail('fatal: unable to access: Could not resolve host: github.com')));
    expect(await installPlugin('/c', dir, offline.runner)).toMatchObject({ ok: false, offline: true });
    const addOffline = mockRunner((l) => (l.includes('marketplace list') ? ok('[]') : fail('getaddrinfo ENOTFOUND github.com')));
    expect(await installPlugin('/c', dir, addOffline.runner)).toMatchObject({ ok: false, offline: true });
    const other = mockRunner((l) => (l.includes('marketplace list') ? ok(fixture('marketplace-list.json')) : fail('plugin not found')));
    const r = await installPlugin('/c', dir, other.runner);
    expect(r.ok).toBe(false);
    expect(r.offline).toBeUndefined();
  });
  it.each([
    ['addSource', '[]'],
    ['install', fixture('marketplace-list.json')],
  ] as const)('a failed %s gives the text of the place that shows it', async (step, list) => {
    const { runner } = mockRunner((l) => (l.includes('marketplace list') ? ok(list) : fail('boom')));
    expect((await installPlugin('/c', dir, runner)).error).toBe(`${t(`plugin.err.${step}`, pluginErrorVars('setup'))}\nboom`);
    expect((await installPlugin('/c', dir, runner, 'project', 'topBar')).error).toBe(`${t(`plugin.err.${step}.topBar`, pluginErrorVars('topBar'))}\nboom`);
  });
  it('isOfflineFailure matches no-connection wording only', () => {
    for (const s of ['getaddrinfo ENOTFOUND github.com', 'EAI_AGAIN', 'Could not resolve host: x', 'Network is unreachable', 'connect ECONNREFUSED 1.2.3.4:443', 'ETIMEDOUT', 'Connection timed out', 'Failed to connect to github.com port 443', 'TypeError: fetch failed']) expect(isOfflineFailure(s), s).toBe(true);
    for (const s of ['', 'plugin not found', 'Permission denied (publickey)', 'confirmation required']) expect(isOfflineFailure(s), s).toBe(false);
  });
  it('install failure carries stderr tail', async () => {
    const { runner } = mockRunner((l) => (l.includes('marketplace list') ? ok('[]') : l.includes('install') ? fail('l1\nl2\nboom') : ok()));
    const r = await installPlugin('/c', dir, runner);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('boom');
  });
  const entry = (scope: string, version: string, projectPath?: string) => ({ id: 'ceo-of-agents@ceo-of-agents', version, scope, enabled: true, ...(projectPath ? { projectPath } : {}) });
  const updateRunner = (list: unknown[], failOn?: { match: string; stderr: string }) =>
    mockRunner((l) => {
      if (l.includes('plugin list')) return ok(JSON.stringify(list));
      if (failOn && l.includes(failOn.match)) return fail(failOn.stderr);
      return ok();
    });
  it('update never passes -y, refreshes the marketplace first and updates the stale scope', async () => {
    const m = updateRunner([entry('project', '0.20.0', dir)]);
    expect(await updatePlugin('/c', dir, m.runner, '0.23.0')).toEqual({ ok: true, error: null });
    expect(m.calls.map((c) => c.args.join(' '))).toEqual([
      'plugin marketplace update ceo-of-agents',
      'plugin list --json',
      'plugin update ceo-of-agents@ceo-of-agents --scope project',
    ]);
    for (const c of m.calls) {
      expect(c.args).not.toContain('-y');
      expect(c.args).not.toContain('--yes');
      expect(c.cwd).toBe(dir);
    }
  });
  it('multi-scope: updates only the stale user scope when the project scope is current', async () => {
    const m = updateRunner([entry('user', '0.20.0'), entry('project', '0.23.0', dir)]);
    expect(await updatePlugin('/c', dir, m.runner, '0.23.0')).toEqual({ ok: true, error: null });
    expect(m.calls.map((c) => c.args.join(' ')).filter((l) => l.startsWith('plugin update'))).toEqual(['plugin update ceo-of-agents@ceo-of-agents --scope user']);
  });
  it('multi-scope: updates both stale scopes, and ignores a project of another folder', async () => {
    const m = updateRunner([entry('user', '0.20.0'), entry('project', '0.21.0', dir), entry('project', '0.10.0', '/elsewhere')]);
    await updatePlugin('/c', dir, m.runner, '0.23.0');
    expect(m.calls.map((c) => c.args.join(' ')).filter((l) => l.startsWith('plugin update'))).toEqual([
      'plugin update ceo-of-agents@ceo-of-agents --scope user',
      'plugin update ceo-of-agents@ceo-of-agents --scope project',
    ]);
  });
  it('without a known latest, the highest installed version is the target', async () => {
    const m = updateRunner([entry('user', '0.20.0'), entry('project', '0.23.0', dir)]);
    await updatePlugin('/c', dir, m.runner, null);
    expect(m.calls.filter((c) => c.args[1] === 'update' && c.args[2] !== undefined && c.args.includes('--scope')).map((c) => c.args[4])).toEqual(['user']);
  });
  it('a failed scope names the step, the command to run, and keeps stderr as detail; the other scope is still updated', async () => {
    const m = updateRunner([entry('user', '0.20.0'), entry('project', '0.21.0', dir)], { match: '--scope user', stderr: 'boom\nlast line' });
    const r = await updatePlugin('/c', dir, m.runner, '0.23.0');
    expect(r.ok).toBe(false);
    expect(r.error).toContain('user scope');
    expect(r.error).toContain('claude plugin update ceo-of-agents@ceo-of-agents --scope user');
    expect(r.detail).toBe('boom\nlast line');
    expect(m.calls.some((c) => c.args.includes('project'))).toBe(true);
  });
  it('marketplace failure over SSH is explained', async () => {
    const m = updateRunner([], { match: 'marketplace update', stderr: 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.' });
    const r = await updatePlugin('/c', dir, m.runner, '0.23.0');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/setting on this computer/);
    expect(r.error).not.toContain('claude plugin');
    expect(r.detail).toContain('claude plugin marketplace update ceo-of-agents');
    expect(r.detail).toContain('Permission denied (publickey)');
    // The same step, tried again over HTTPS; nothing after it runs.
    expect(m.calls.map((c) => c.args.join(' '))).toEqual(['plugin marketplace update ceo-of-agents', 'plugin marketplace update ceo-of-agents']);
  });
  it('latest unknown and nothing behind: not a success that did nothing', async () => {
    const m = updateRunner([entry('project', '0.23.0', dir)]);
    const r = await updatePlugin('/c', dir, m.runner, null);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/unknown/);
    expect(m.calls.some((c) => c.args[1] === 'update' && c.args.includes('--scope'))).toBe(false);
  });
  it('a real SSH failure on update is not labelled a confirm prompt', async () => {
    const { runner } = updateRunner([entry('project', '0.20.0', dir)], { match: 'plugin update', stderr: 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository. pass -y to accept' });
    const r = await updatePlugin('/c', dir, runner, '0.23.0');
    expect(r.error).toMatch(/setting on this computer/);
  });
  it('a failing list stops with the list step', async () => {
    const m = mockRunner((l) => (l.includes('plugin list') ? fail('nope') : ok()));
    const r = await updatePlugin('/c', dir, m.runner, '0.23.0');
    expect(r.error).toContain('installed plugins');
    expect(r.detail).toBe('nope');
  });
  it('update asking for confirmation keeps the command to the details', async () => {
    const { runner } = updateRunner([entry('project', '0.20.0', dir)], { match: 'plugin update', stderr: 'Confirmation required: pass -y when not interactive' });
    const r = await updatePlugin('/c', dir, runner, '0.23.0');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/approve/);
    expect(r.error).not.toContain('claude plugin');
    expect(r.detail).toContain('claude plugin update ceo-of-agents@ceo-of-agents --scope project');
  });

  describe('a download stopped by an SSH setting', () => {
    const ssh = 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.';
    const httpsRule = (env: NodeJS.ProcessEnv | undefined) => Object.entries(env ?? {}).some(([k, v]) => k.startsWith('GIT_CONFIG_VALUE_') && v === 'git@github.com:');

    it.each(['marketplace update', 'plugin update'])('%s is tried once more over HTTPS, and the update goes through', async (step) => {
      const tries: boolean[] = [];
      const base = updateRunner([entry('project', '0.20.0', dir)]);
      const runner: Runner = async (cmd, args, opts) => {
        if (!`${cmd} ${args.join(' ')}`.includes(step)) return base.runner(cmd, args, opts);
        tries.push(httpsRule(opts?.env));
        return httpsRule(opts?.env) ? base.runner(cmd, args, opts) : { code: 1, stdout: '', stderr: ssh, error: null };
      };
      expect(await updatePlugin('/c', dir, runner, '0.23.0')).toEqual({ ok: true, error: null });
      expect(tries).toEqual([false, true]);
    });

    it('is not tried again for another failure', async () => {
      const m = updateRunner([], { match: 'marketplace update', stderr: 'boom' });
      await updatePlugin('/c', dir, m.runner, '0.23.0');
      expect(m.calls.filter((c) => c.args.includes('marketplace'))).toHaveLength(1);
    });

    it('the rules reach git and beat a setting that sends GitHub over SSH, without touching that setting', async () => {
      const config = path.join(dir, 'gitconfig');
      const person = '[url "git@github.com:"]\n\tinsteadOf = https://github.com/\n';
      fs.writeFileSync(config, person);
      const base = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Kept' };
      // `--get-url` only rewrites the address: no connection is made.
      const resolve = async (url: string, env: NodeJS.ProcessEnv) => (await run('git', ['ls-remote', '--get-url', url], { cwd: dir, env })).stdout.trim();
      const https = 'https://github.com/ceo-of-agents/ceo-of-agents.git';
      expect(await resolve(https, base)).toBe('git@github.com:ceo-of-agents/ceo-of-agents.git');
      const env = githubHttpsEnv(base, 'ceo-of-agents/ceo-of-agents');
      expect(await resolve(https, env)).toBe(https);
      expect(await resolve('git@github.com:ceo-of-agents/ceo-of-agents.git', env)).toBe(https);
      expect(await resolve('ssh://git@github.com/ceo-of-agents/ceo-of-agents.git', env)).toBe(https);
      expect((await run('git', ['config', 'user.name'], { cwd: dir, env })).stdout.trim()).toBe('Kept');
      expect(fs.readFileSync(config, 'utf8')).toBe(person);
    });
  });
});

describe('plugin list cache', () => {
  let t = 0;
  const mk = () => new PluginListCache(() => t);
  const listCalls = (calls: { args: string[] }[]) => calls.filter((c) => c.args.includes('list')).length;
  beforeEach(() => {
    t = 1000;
  });

  it('runs the list once within the TTL, again after it, and when forced', async () => {
    const { runner, calls } = mockRunner((l) => (l.includes('plugin list') ? ok(fixture('plugin-list-user.json')) : undefined));
    const listCache = mk();
    for (let i = 0; i < 4; i++) await pluginStatus('/c', dir, { runner, listCache });
    expect(listCalls(calls)).toBe(1);
    t += PLUGIN_LIST_TTL_MS - 1;
    await pluginStatus('/c', dir, { runner, listCache });
    expect(listCalls(calls)).toBe(1);
    t += 1;
    await pluginStatus('/c', dir, { runner, listCache });
    expect(listCalls(calls)).toBe(2);
    await pluginStatus('/c', dir, { runner, listCache, force: true });
    expect(listCalls(calls)).toBe(3);
    listCache.invalidate(dir);
    await pluginStatus('/c', dir, { runner, listCache });
    expect(listCalls(calls)).toBe(4);
  });
  it('shares one run between concurrent callers', async () => {
    const { runner, calls } = mockRunner((l) => (l.includes('plugin list') ? ok(fixture('plugin-list-user.json')) : undefined));
    const listCache = mk();
    await Promise.all([1, 2, 3].map(() => pluginStatus('/c', dir, { runner, listCache })));
    expect(listCalls(calls)).toBe(1);
  });
  it('keeps folders apart', async () => {
    const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-hq2-')));
    try {
      const { runner, calls } = mockRunner((l) => (l.includes('plugin list') ? ok(fixture('plugin-list-user.json')) : undefined));
      const listCache = mk();
      await pluginStatus('/c', dir, { runner, listCache });
      await pluginStatus('/c', other, { runner, listCache });
      await pluginStatus('/c', dir, { runner, listCache });
      await pluginStatus('/c', other, { runner, listCache });
      expect(listCalls(calls)).toBe(2);
      expect(listCache.age(dir)).toBe(0);
      t += 5000;
      expect(listCache.age(dir)).toBe(5000);
      expect(listCache.age('/nowhere')).toBeNull();
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
  it('retries a failure after the short failure TTL, not at once', async () => {
    const { runner, calls } = mockRunner((l) => (l.includes('plugin list') ? fail('boom') : undefined));
    const listCache = mk();
    expect((await pluginStatus('/c', dir, { runner, listCache })).state).toBe('unknown');
    await pluginStatus('/c', dir, { runner, listCache });
    expect(listCalls(calls)).toBe(1);
    t += PLUGIN_LIST_FAIL_TTL_MS;
    await pluginStatus('/c', dir, { runner, listCache });
    expect(listCalls(calls)).toBe(2);
  });
  it('retries after a runner that rejects, once the failure TTL has passed', async () => {
    let n = 0;
    const runner = (async () => {
      n++;
      throw new Error('spawn exploded');
    }) as unknown as Runner;
    const listCache = mk();
    expect((await pluginStatus('/c', dir, { runner, listCache })).state).toBe('unknown');
    await pluginStatus('/c', dir, { runner, listCache });
    expect(n).toBe(1);
    t += PLUGIN_LIST_FAIL_TTL_MS;
    await pluginStatus('/c', dir, { runner, listCache });
    expect(n).toBe(2);
  });
  it('still reads org.yaml on every call while the list comes from the cache', async () => {
    const { runner, calls } = mockRunner((l) => (l.includes('plugin list') ? ok(fixture('plugin-list-user.json')) : undefined));
    const listCache = mk();
    writeOrg('0.12.0');
    expect(await pluginStatus('/c', dir, { runner, listCache })).toMatchObject({ hqFrameworkVersion: '0.12.0', orgUpdateAvailable: true });
    writeOrg('0.14.0');
    expect(await pluginStatus('/c', dir, { runner, listCache })).toMatchObject({ hqFrameworkVersion: '0.14.0', orgUpdateAvailable: false });
    expect(listCalls(calls)).toBe(1);
  });
});

describe('bundled copy', () => {
  const emptyList = () => listRunner('[]');
  const bundled = { dir: '/app/plugin', version: '0.28.0' };
  const installedAt = (v: string) => listRunner(JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: v, scope: 'user', enabled: true }]));

  it('is the plugin in use when no copy is installed (missing and enabled-not-installed)', async () => {
    writeOrg('0.27.0');
    const missing = await pluginStatus('/c', dir, { runner: emptyList(), fetchLatest: async () => '0.28.0', bundledVersion: bundled.version });
    expect(missing.state).toBe('missing');
    expect(bundledPluginStatus(missing, bundled)).toMatchObject({ state: 'ok', installed: '0.28.0', source: 'bundled', bundledVersion: '0.28.0', updateAvailable: false, orgUpdateAvailable: true, belowMinimum: false });
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'ceo-of-agents@ceo-of-agents': true } }));
    const enabled = await pluginStatus('/c', dir, { runner: emptyList(), bundledVersion: bundled.version });
    expect(enabled.state).toBe('enabled-not-installed');
    expect(bundledPluginStatus(enabled, bundled)).toMatchObject({ state: 'ok', source: 'bundled' });
  });
  it('is not applied when the state is unknown, when a copy is installed, or when the build has none', async () => {
    const unknown = await pluginStatus('/c', dir, { runner: mockRunner(() => undefined).runner, bundledVersion: bundled.version });
    expect(unknown.state).toBe('unknown');
    expect(bundledPluginStatus(unknown, bundled)).toBe(unknown);
    const installed = await pluginStatus('/c', dir, { runner: installedAt('0.28.0'), bundledVersion: bundled.version });
    expect(installed).toMatchObject({ state: 'ok', source: 'installed', bundledVersion: '0.28.0' });
    expect(bundledPluginStatus(installed, bundled)).toBe(installed);
    const missing = await pluginStatus('/c', dir, { runner: emptyList() });
    expect(bundledPluginStatus(missing, null)).toBe(missing);
    expect(missing.source).toBeNull();
  });
  it('an installed copy older than the bundled one is offered the Update, even when the latest check failed', async () => {
    const s = await pluginStatus('/c', dir, { runner: installedAt('0.20.0'), fetchLatest: async () => null, bundledVersion: '0.28.0' });
    expect(s).toMatchObject({ updateAvailable: true, updateTarget: '0.28.0', latest: null, source: 'installed' });
  });
  it('the update target is the newer of the latest release and the bundled copy', async () => {
    const newer = await pluginStatus('/c', dir, { runner: installedAt('0.20.0'), fetchLatest: async () => '0.30.0', bundledVersion: '0.28.0' });
    expect(newer.updateTarget).toBe('0.30.0');
    const older = await pluginStatus('/c', dir, { runner: installedAt('0.20.0'), fetchLatest: async () => '0.25.0', bundledVersion: '0.28.0' });
    expect(older.updateTarget).toBe('0.28.0');
  });
  it('never downgrades: an installed copy newer than (or equal to) the bundled one offers nothing', async () => {
    const newer = await pluginStatus('/c', dir, { runner: installedAt('0.30.0'), fetchLatest: async () => null, bundledVersion: '0.28.0' });
    expect(newer.updateAvailable).toBe(false);
    const same = await pluginStatus('/c', dir, { runner: installedAt('0.28.0'), fetchLatest: async () => '0.28.0', bundledVersion: '0.28.0' });
    expect(same.updateAvailable).toBe(false);
  });
  it('a managed copy older than the bundled one is not offered the Update', async () => {
    const out = JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: '0.20.0', scope: 'managed', enabled: true }]);
    const s = await pluginStatus('/c', dir, { runner: listRunner(out), bundledVersion: '0.28.0' });
    expect(s).toMatchObject({ managed: true, updateAvailable: false });
  });
  it('the dev folder wins and is marked as such', () => {
    const base = { state: 'missing', installed: null, latest: null, updateAvailable: false, hqFrameworkVersion: null, orgUpdateAvailable: false, belowMinimum: false, minimum: '0.13.0', latestCheckFailed: false, dev: false, source: null, bundledVersion: null, updateTarget: null } as const;
    expect(devPluginStatus({ ...base }, path.join(dir, 'nodev'))).toMatchObject({ source: 'dev', state: 'ok', dev: true });
  });
});
