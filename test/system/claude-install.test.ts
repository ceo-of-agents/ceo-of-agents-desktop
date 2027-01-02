import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usualBinDirs, windowsClaudeDirs } from '../../src/main/system/exec';
import { locateClaude } from '../../src/main/system/locate';
import { MAC_REQUIREMENT, POWERSHELL_VERIFY } from '../../src/main/system/claude-install';
import { readUpdatePolicy, type ClaudeUpdatePolicy } from '../../src/main/system/claude-update-policy';
import { PrereqFixer, type PrereqFixDeps } from '../../src/main/system/prereq-fix';
import { DownloadFailure, type DownloadFailureCode } from '../../src/main/system/verified-download';
import { t } from '../../src/shared/strings';
import type { PrereqFixStates, PrereqStatus } from '../../src/shared/types';
import { fakeHop, fakeRunner, fakeSpawner, sha256, type Answer, type Spawned } from './fix-fakes';
import { fail, ok } from './helpers';

const BASE = 'https://downloads.claude.ai/claude-code-releases';
const BINARY = Buffer.from('a fake claude binary');
const VERSION = '2.1.400';
const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64'];

const manifest = (size = BINARY.length, checksum = sha256(BINARY)): string => JSON.stringify({ platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { checksum, size }])) });

function releases(over: Record<string, Answer> = {}, version = VERSION): Record<string, Answer> {
  const answers: Record<string, Answer> = { [`${BASE}/latest`]: { body: `${version}\n` }, [`${BASE}/${version}/manifest.json`]: { body: manifest() } };
  for (const p of PLATFORMS) answers[`${BASE}/${version}/${p}/claude${p.startsWith('win') ? '.exe' : ''}`] = { body: [BINARY.subarray(0, 5), BINARY.subarray(5)] };
  return { ...answers, ...over };
}

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fix-test-'));
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(tmp, { recursive: true, force: true });
});

interface World {
  answers?: Record<string, Answer>;
  installed?: PrereqStatus['claude'];
  policy?: Partial<ClaudeUpdatePolicy>;
  exit?: number;
  /** The installer ends well but Claude Code is not there afterwards. */
  nothing?: boolean;
  verify?: { code: number; stdout: string };
  deps?: Partial<PrereqFixDeps>;
  onSpawn?: ((s: Spawned) => void) | null;
}

const missing: PrereqStatus['claude'] = { found: false, path: null, version: null, supported: false, range: '' };
const found = (version: string, supported: boolean): PrereqStatus['claude'] => ({ found: true, path: '/h/.local/bin/claude', version, supported, range: '' });

function world(w: World = {}) {
  let claude = w.installed ?? missing;
  let refreshes = 0;
  const events: PrereqFixStates[] = [];
  const files: string[] = [];
  const net = fakeHop(w.answers ?? releases());
  const run = fakeRunner((cmd, args) => {
    if (cmd === '/usr/bin/codesign') {
      files.push(args[args.length - 1]);
      return w.verify ? fail(w.verify.stdout, w.verify.code) : ok();
    }
    if (cmd.endsWith('powershell.exe')) return { ...ok(w.verify?.stdout ?? 'Valid\r\nAnthropic, PBC\r\n'), code: w.verify?.code ?? 0 };
    return fail('unexpected');
  });
  const processes = fakeSpawner(
    w.onSpawn === null
      ? undefined
      : (w.onSpawn ??
          ((s) => {
            if (!w.nothing && !w.exit) claude = found(VERSION, true);
            s.end(w.exit ?? 0, 'installer output');
          })),
  );
  const fixer = new PrereqFixer({
    emit: (s) => events.push(s),
    refresh: async () => {
      refreshes++;
      return { claude, signedIn: null, git: { found: true, version: '2', devToolsMissing: false }, plugin: null, checkedAt: '' };
    },
    policy: async () => ({ disabled: false, channel: 'latest', minimumVersion: null, maximumVersion: null, ...w.policy }),
    claudeUpdating: () => false,
    hop: net.hop,
    runner: run.runner,
    spawner: processes.spawner,
    env: () => ({ SystemRoot: 'C:\\Windows', PSModulePath: 'x', A: '1' }),
    platform: 'darwin',
    arch: 'arm64',
    tmpDir: tmp,
    ...w.deps,
  });
  return { fixer, events, net, run, processes, files, refreshes: () => refreshes, state: () => fixer.states().claude, setClaude: (c: PrereqStatus['claude']) => (claude = c) };
}

const neverRun = (w: ReturnType<typeof world>): void => {
  expect(w.processes.spawned).toEqual([]);
  expect(fs.readdirSync(tmp)).toEqual([]);
};

const until = async (test: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !test(); i++) await new Promise((r) => setTimeout(r, 2));
  expect(test()).toBe(true);
};

describe('installing Claude Code', () => {
  it('macOS: downloads, checks the signature, runs install and removes the folder', async () => {
    const w = world();
    await w.fixer.start('claude');
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, done: true });
    expect(w.net.asked).toEqual([`${BASE}/latest`, `${BASE}/${VERSION}/manifest.json`, `${BASE}/${VERSION}/darwin-arm64/claude`]);
    const file = w.files[0];
    expect(path.dirname(path.dirname(file))).toBe(tmp);
    expect(w.run.calls.map((c) => [c.cmd, c.args])).toEqual([['/usr/bin/codesign', ['--verify', '--strict', `-R=${MAC_REQUIREMENT}`, file]]]);
    const [s] = w.processes.spawned;
    expect([s.file, s.args, s.opts.cwd, s.opts.detached, s.opts.windowsHide, s.opts.shell]).toEqual([file, ['install', VERSION], path.dirname(file), true, true, undefined]);
    // Its output goes to a file, never a pipe: quitting the app does not break it.
    expect(s.opts.stdio).toEqual(['ignore', expect.any(Number), expect.any(Number)]);
    expect(fs.readdirSync(tmp)).toEqual([]);
    const phases = w.events.map((e) => [e.claude.phase, e.claude.canCancel]);
    expect(phases[0]).toEqual(['checking', true]);
    expect(phases).toContainEqual(['downloading', true]);
    expect(phases).toContainEqual(['installing', true]);
    expect(w.events.some((e) => e.claude.received === BINARY.length && e.claude.total === BINARY.length)).toBe(true);
  });

  it('Windows: checks the publisher with a fixed command and the path in the environment', async () => {
    const w = world({ deps: { platform: 'win32', arch: 'x64' } });
    await w.fixer.start('claude');
    expect(w.state().phase).toBe('idle');
    const [check] = w.run.calls;
    expect(check.cmd).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(check.args).toEqual(['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_VERIFY]);
    const [s] = w.processes.spawned;
    expect(check.env).toEqual({ SystemRoot: 'C:\\Windows', A: '1', COA_VERIFY_FILE: s.file });
    expect(path.basename(s.file)).toBe('claude.exe');
    expect(s.args).toEqual(['install', VERSION]);
    expect(s.opts.windowsHide).toBe(true);
    expect(w.net.asked[2]).toBe(`${BASE}/${VERSION}/win32-x64/claude.exe`);
  });

  it('takes the ARM build for a translated app and for an x64 app on ARM Windows', async () => {
    const mac = world({ deps: { arch: 'x64', translated: true } });
    await mac.fixer.start('claude');
    expect(mac.net.asked[2]).toContain('/darwin-arm64/');
    const win = world({ deps: { platform: 'win32', arch: 'x64', env: () => ({ PROCESSOR_ARCHITEW6432: 'ARM64' }) } });
    await win.fixer.start('claude');
    expect(win.net.asked[2]).toContain('/win32-arm64/');
  });

  it('does nothing when a supported Claude Code is there', async () => {
    const w = world({ installed: found(VERSION, true) });
    await w.fixer.start('claude');
    expect(w.state().phase).toBe('idle');
    expect(w.net.asked).toEqual([]);
  });

  it('takes the other channel when the first is outside the range, by its exact version', async () => {
    const w = world({ answers: releases({ [`${BASE}/latest`]: { body: '9.0.0' }, [`${BASE}/stable`]: { body: VERSION } }) });
    await w.fixer.start('claude');
    expect(w.processes.spawned[0].args).toEqual(['install', VERSION]);
    expect(w.state().phase).toBe('idle');
  });

  it("starts from the person's channel, also for a first install", async () => {
    const stable = world({ policy: { channel: 'stable' }, answers: releases({ [`${BASE}/stable`]: { body: VERSION } }) });
    await stable.fixer.start('claude');
    expect(stable.net.asked[0]).toBe(`${BASE}/stable`);
    expect(stable.net.asked).not.toContain(`${BASE}/latest`);
    expect(stable.processes.spawned[0].args).toEqual(['install', VERSION]);
    const back = world({ policy: { channel: 'stable' }, answers: releases({ [`${BASE}/stable`]: { body: '8.0.0' } }) });
    await back.fixer.start('claude');
    expect(back.net.asked.slice(0, 2)).toEqual([`${BASE}/stable`, `${BASE}/latest`]);
    expect(back.processes.spawned[0].args).toEqual(['install', VERSION]);
  });

  /** The real policy read, from an environment and an empty computer. */
  const policyOf = (env: NodeJS.ProcessEnv) => () => readUpdatePolicy({ env, home: tmp, managedDir: path.join(tmp, 'none'), platform: 'linux' });

  it('DISABLE_UPDATES stops a first install; DISABLE_AUTOUPDATER does not', async () => {
    const off = world({ deps: { policy: policyOf({ DISABLE_UPDATES: '1' }) } });
    await off.fixer.start('claude');
    expect(off.state()).toMatchObject({ phase: 'failed', error: t('claudeUpdate.disabled') });
    neverRun(off);
    expect(off.net.asked).toEqual([]);
    const manual = world({ deps: { policy: policyOf({ DISABLE_AUTOUPDATER: '1' }) } });
    await manual.fixer.start('claude');
    expect(manual.state().phase).toBe('idle');
    expect(manual.processes.spawned[0].args).toEqual(['install', VERSION]);
  });

  it('asks for a newer app when latest and stable are both outside the range', async () => {
    const w = world({ answers: releases({ [`${BASE}/latest`]: { body: '9.0.0' }, [`${BASE}/stable`]: { body: '8.0.0' } }) });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', next: 'updateApp', error: t('prereqFix.claude.appTooOld') });
    neverRun(w);
  });

  const failures: Array<[string, Record<string, Answer>, string, string]> = [
    ['HTML instead of a version', { [`${BASE}/latest`]: { body: '<!doctype html><p>not here</p>' } }, 'prereqFix.claude.unavailable', 'seeCountries'],
    ['403', { [`${BASE}/latest`]: { status: 403 } }, 'prereqFix.claude.unavailable', 'seeCountries'],
    ['451', { [`${BASE}/latest`]: { status: 451 } }, 'prereqFix.claude.unavailable', 'seeCountries'],
    ['404', { [`${BASE}/latest`]: { status: 404 } }, 'prereqFix.claude.unavailable', 'seeCountries'],
    ['a version answer over the cap', { [`${BASE}/latest`]: { body: 'x'.repeat(64 * 1024 + 1) } }, 'prereqFix.claude.unavailable', 'seeCountries'],
    ['a manifest that is not JSON', { [`${BASE}/${VERSION}/manifest.json`]: { body: '<!doctype html>' } }, 'prereqFix.claude.unavailable', 'retry'],
    ['a server error', { [`${BASE}/latest`]: { status: 500 } }, 'prereqFix.claude.unavailable', 'retry'],
    ['no connection', { [`${BASE}/latest`]: { error: new Error('getaddrinfo ENOTFOUND') } }, 'prereqFix.offline', 'retry'],
    ['a wrong hash', { [`${BASE}/${VERSION}/darwin-arm64/claude`]: { body: Buffer.from('a fake claude binarY') } }, 'prereqFix.mismatch', 'retry'],
    ['a short file', { [`${BASE}/${VERSION}/darwin-arm64/claude`]: { body: 'short' } }, 'prereqFix.mismatch', 'retry'],
    ['a long file', { [`${BASE}/${VERSION}/darwin-arm64/claude`]: { body: Buffer.concat([BINARY, BINARY]) } }, 'prereqFix.mismatch', 'retry'],
    ['a redirect to another host', { [`${BASE}/${VERSION}/darwin-arm64/claude`]: { status: 302, location: 'https://example.com/claude' } }, 'prereqFix.mismatch', 'retry'],
    ['a redirect to http', { [`${BASE}/${VERSION}/darwin-arm64/claude`]: { status: 302, location: 'http://downloads.claude.ai/claude' } }, 'prereqFix.mismatch', 'retry'],
    ['a manifest without this platform', { [`${BASE}/${VERSION}/manifest.json`]: { body: '{"platforms":{}}' } }, 'prereqFix.claude.unavailable', 'retry'],
    ['a manifest over the cap', { [`${BASE}/${VERSION}/manifest.json`]: { body: 'x'.repeat(256 * 1024 + 1) } }, 'prereqFix.claude.unavailable', 'retry'],
    ['a size over the maximum', { [`${BASE}/${VERSION}/manifest.json`]: { body: manifest(2 ** 31) } }, 'prereqFix.claude.unavailable', 'retry'],
  ];
  it.each(failures)('fails on %s and runs nothing', async (_name, over, key, next) => {
    const w = world({ answers: releases(over) });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', canCancel: false, error: t(key), next });
    neverRun(w);
    expect(w.net.asked.every((u) => u.startsWith('https://downloads.claude.ai/'))).toBe(true);
    expect(w.refreshes()).toBeGreaterThanOrEqual(2);
  });

  // Every reason a download can give, by code, at each of the three reads: a new code does not compile until it has its row.
  type Row = [key: string, next: string];
  const all = (key: string, next = 'retry'): [Row, Row, Row] => [[key, next], [key, next], [key, next]];
  const away = 'prereqFix.claude.unavailable';
  const codes: Record<DownloadFailureCode, [version: Row, manifest: Row, binary: Row]> = {
    offline: all('prereqFix.offline'),
    certificate: all('prereqFix.certificate'),
    stall: all('prereqFix.stalled'),
    diskFull: all('prereqFix.diskFull'),
    write: all('prereqFix.writeFailed'),
    mismatch: all('prereqFix.mismatch'),
    blocked: all('prereqFix.mismatch'),
    status: all(away),
    cancelled: all(away),
    forbidden: all(away, 'seeCountries'),
    notFound: all(away, 'seeCountries'),
    tooLarge: [[away, 'seeCountries'], [away, 'retry'], [away, 'retry']],
  };
  const reads = [`${BASE}/latest`, `${BASE}/${VERSION}/manifest.json`, `${BASE}/${VERSION}/darwin-arm64/claude`];
  it.each(Object.entries(codes))('download failure "%s" at each read', async (code, rows) => {
    for (const [i, [key, next]] of rows.entries()) {
      const w = world({ answers: releases({ [reads[i]]: { error: new DownloadFailure(code as DownloadFailureCode) } }) });
      await w.fixer.start('claude');
      expect(w.state(), reads[i]).toMatchObject({ phase: 'failed', error: t(key), next });
      neverRun(w);
    }
  });

  it('only explains on a computer it cannot be installed on', async () => {
    const w = world({ deps: { platform: 'linux' } });
    await w.fixer.start('claude');
    expect(w.state()).toEqual({ phase: 'failed', canCancel: false, error: t('prereqFix.unsupportedComputer') });
  });

  it('says when the disk is full', async () => {
    const open = fs.promises.open;
    fs.promises.open = (async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      handle.writeFile = async () => {
        throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      };
      return handle;
    }) as typeof open;
    const w = world();
    try {
      await w.fixer.start('claude');
    } finally {
      fs.promises.open = open;
    }
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.diskFull'), next: 'retry' });
    neverRun(w);
  });

  it('gives up on a download that stalls', async () => {
    const w = world({ answers: releases({ [`${BASE}/${VERSION}/darwin-arm64/claude`]: { body: BINARY.subarray(0, 3), hang: true } }), deps: { stallMs: 20 } });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.stalled'), next: 'retry' });
    neverRun(w);
  });

  it.each([
    ['darwin', { code: 3, stdout: 'code failed to satisfy specified code requirement(s)' }],
    ['win32', { code: 0, stdout: 'Valid\r\nSomeone Else\r\n' }],
    ['win32', { code: 0, stdout: 'NotSigned\r\n\r\n' }],
    ['win32', { code: 0, stdout: 'HashMismatch\r\nAnthropic, PBC\r\n' }],
    ['win32', { code: 1, stdout: '' }],
  ] as const)('%s: a file with the wrong signer is deleted and never run (%j)', async (platform, verify) => {
    const w = world({ verify, deps: { platform } });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.claude.publisher'), next: 'retry' });
    neverRun(w);
  });

  it('fails with the output when the installer stops', async () => {
    const w = world({ exit: 1 });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.claude.stopped'), next: 'retry', detail: 'exit code 1\ninstaller output' });
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('fails when the installer ends well and Claude Code is not found', async () => {
    const w = world({ nothing: true });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.claude.stopped'), detail: 'exit code 0\ninstaller output' });
  });

  /** An installer the test ends when it wants to. */
  const slow = async (deps: Partial<PrereqFixDeps> = {}) => {
    const w = world({ onSpawn: null, deps });
    const done = w.fixer.start('claude');
    // With a short `installerMs` the run may have given up already when this looks.
    await until(() => w.processes.spawned.length === 1 && (w.state().canCancel || w.state().phase === 'failed'));
    const finish = (code = 0): void => {
      if (!code) w.setClaude(found(VERSION, true));
      w.processes.spawned[0].end(code, 'installer output');
    };
    return { ...w, done, finish };
  };

  it('never kills an installer that takes too long, and "Try again" waits for the same one', async () => {
    const w = await slow({ installerMs: 20 });
    await w.done;
    expect(w.state()).toMatchObject({ phase: 'failed', next: 'retry', error: t('prereqFix.claude.stillRunning', { retry: t('prereqFix.tryAgain') }) });
    expect(w.processes.spawned[0].child.killed).toBe(false);
    expect(w.fixer.busy('claude')).toBe(true);
    const asked = w.net.asked.length;
    // The second wait's deadline is on a clock that stands still: it cannot pass before the installer's end is read,
    // however long deleting its folder takes.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const again = w.fixer.start('claude');
    expect(w.state()).toEqual({ phase: 'installing', canCancel: true });
    w.finish();
    await again;
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, done: true });
    expect(w.processes.spawned).toHaveLength(1);
    expect(w.net.asked).toHaveLength(asked);
    expect(fs.readdirSync(tmp)).toEqual([]);
    expect(w.fixer.busy('claude')).toBe(false);
  });

  it('the run that picked the installer up reports how it ended', async () => {
    const w = await slow();
    w.fixer.cancel('claude');
    const again = w.fixer.start('claude');
    w.finish(1);
    await again;
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.claude.stopped'), detail: 'exit code 1\ninstaller output' });
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('"Stop waiting" kills nothing; at the end the folder goes and the requirements are read again', async () => {
    const w = await slow();
    expect(w.state()).toEqual({ phase: 'installing', canCancel: true });
    w.fixer.cancel('claude');
    await w.done;
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false });
    expect(w.processes.spawned[0].child.killed).toBe(false);
    expect(fs.readdirSync(tmp)).toHaveLength(1);
    expect(w.fixer.busy('claude')).toBe(true);
    const reads = w.refreshes();
    w.finish();
    await until(() => w.state().ended === 1);
    expect(w.refreshes()).toBeGreaterThan(reads);
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, ended: 1 });
    expect(fs.readdirSync(tmp)).toEqual([]);
    expect(w.fixer.busy('claude')).toBe(false);
  });

  it('a "still running" failure goes away when that installer ends', async () => {
    const w = await slow({ installerMs: 20 });
    await w.done;
    w.finish();
    await until(() => w.state().phase === 'idle');
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('cancel in the middle of the download leaves no file and no later event', async () => {
    const w = world({ answers: releases({ [`${BASE}/${VERSION}/darwin-arm64/claude`]: { body: BINARY.subarray(0, 3), hang: true } }) });
    const done = w.fixer.start('claude');
    await until(() => w.state().received === 3);
    w.fixer.cancel('claude');
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false });
    const events = w.events.length;
    await done;
    expect(w.events.length).toBe(events);
    neverRun(w);
  });

  it('quitting kills no installer and leaves its folder', async () => {
    const w = await slow();
    const events = w.events.length;
    w.fixer.dispose();
    await w.done;
    expect(w.processes.spawned[0].child.killed).toBe(false);
    expect(fs.existsSync(w.processes.spawned[0].file)).toBe(true);
    w.finish();
    await new Promise((r) => setTimeout(r, 10));
    expect(fs.existsSync(w.processes.spawned[0].file)).toBe(true);
    expect(w.events.length).toBe(events);
  });

  it('a second start does nothing', async () => {
    const w = world();
    const first = w.fixer.start('claude');
    const second = w.fixer.start('claude');
    expect(second).toBe(first);
    await first;
    expect(w.processes.spawned).toHaveLength(1);
  });

  it('does nothing while Claude Code is updating', async () => {
    const w = world({ deps: { claudeUpdating: () => true } });
    await w.fixer.start('claude');
    expect(w.events).toEqual([]);
    expect(w.net.asked).toEqual([]);
  });

  it.each([
    [{ disabled: true }, 'claudeUpdate.disabled'],
    [{ maximumVersion: '2.1.399' }, 'claudeUpdate.limited'],
    [{ minimumVersion: '2.1.500' }, 'claudeUpdate.limited'],
  ])('keeps to the update policy, installed or missing (%j)', async (policy, key) => {
    for (const installed of [found('2.0.0', false), missing]) {
      const w = world({ installed, policy });
      await w.fixer.start('claude');
      expect(w.state()).toMatchObject({ phase: 'failed', error: t(key, { latest: VERSION }) });
      neverRun(w);
    }
  });

  const brew: PrereqStatus['claude'] = { found: true, path: '/opt/homebrew/bin/claude', version: '2.1.390', supported: true, range: '' };

  it('installs beside a working copy the app cannot update, and that install is then the one found', async () => {
    const w = world({ installed: brew });
    await w.fixer.start('claude');
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, done: true });
    expect(w.processes.spawned[0].args).toEqual(['install', VERSION]);
  });

  it('leaves a working native copy alone', async () => {
    const w = world({ installed: found('2.1.390', true) });
    await w.fixer.start('claude');
    expect(w.state().phase).toBe('idle');
    neverRun(w);
  });

  it('never replaces a working copy with an older one', async () => {
    const w = world({ installed: { ...brew, version: '2.1.999' } });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.claude.notNewer', { version: '2.1.999' }) });
    neverRun(w);
  });

  it('is not done while the app still finds the other copy', async () => {
    const w = world({ installed: brew, nothing: true });
    await w.fixer.start('claude');
    expect(w.state()).toMatchObject({ phase: 'failed', next: 'retry' });
  });

  it.each([
    ['darwin', '/h/.local/bin/claude', ['/h/.local/bin', '/opt/homebrew/bin']],
    ['win32', 'C:\\h\\.local\\bin\\claude.exe', ['C:\\h\\.local\\bin', 'C:\\h\\WinGet\\Links']],
  ] as const)('%s: the installed copy is found before the one that stays', async (platform, native, dirs) => {
    expect(await locateClaude({ platform, devBin: null, dirs: [...dirs], isExecutable: () => true })).toBe(native);
  });

  it('the usual folders start with the one the installer writes to', () => {
    expect(usualBinDirs('/h', 'darwin')[0]).toBe('/h/.local/bin');
    expect(windowsClaudeDirs({ USERPROFILE: 'C:\\h' })[0]).toBe('C:\\h\\.local\\bin');
  });

  it('asks no more than about five progress events a second', async () => {
    const chunks = Array.from({ length: BINARY.length }, (_, i) => BINARY.subarray(i, i + 1));
    const w = world({ answers: releases({ [`${BASE}/${VERSION}/darwin-arm64/claude`]: { body: chunks } }), deps: { now: () => 1000 } });
    await w.fixer.start('claude');
    // The start, the first chunk and the last one.
    expect(w.events.filter((e) => e.claude.phase === 'downloading').map((e) => e.claude.received)).toEqual([0, 1, BINARY.length]);
  });
});
