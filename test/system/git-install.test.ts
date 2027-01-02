import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APPLE_INSTALLER_NAME, GIT_INSTALLER_ARGS } from '../../src/main/system/git-install';
import { GIT_FOR_WINDOWS } from '../../src/main/system/git-pin';
import { PrereqFixer, prereqHelpUrl, type PrereqFixDeps } from '../../src/main/system/prereq-fix';
import { t } from '../../src/shared/strings';
import type { GitStatus, PrereqFixStates } from '../../src/shared/types';
import { DownloadFailure, type DownloadFailureCode } from '../../src/main/system/verified-download';
import { fakeHop, fakeRunner, fakeSpawner, sha256, type Answer, type Spawned } from './fix-fakes';
import { fail, ok } from './helpers';

const INSTALLER = Buffer.from('a fake git installer');
const pin = {
  ...GIT_FOR_WINDOWS,
  x64: { ...GIT_FOR_WINDOWS.x64, size: INSTALLER.length, sha256: sha256(INSTALLER) },
  arm64: { ...GIT_FOR_WINDOWS.arm64, size: INSTALLER.length, sha256: sha256(INSTALLER) },
};
const URL_X64 = `${pin.baseUrl}/${pin.x64.name}`;
const ASSET = 'https://release-assets.githubusercontent.com/file?token=1';
const answers = (over: Record<string, Answer> = {}): Record<string, Answer> => ({
  [URL_X64]: { status: 302, location: ASSET },
  [ASSET]: { body: INSTALLER },
  [`${pin.baseUrl}/${pin.arm64.name}`]: { status: 302, location: ASSET },
  ...over,
});

const there: GitStatus = { found: true, version: '2.56.1', devToolsMissing: false };
const gone: GitStatus = { found: false, version: null, devToolsMissing: false };

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fix-test-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

interface World {
  platform?: NodeJS.Platform;
  answers?: Record<string, Answer>;
  /** What each `pgrep` answers, the last one from then on. */
  windows?: number[];
  /** Git works from this check on (1 is the first). */
  worksAt?: number;
  xcode?: { code: number; stderr: string };
  exit?: number | null;
  deps?: Partial<PrereqFixDeps>;
}

function world(w: World = {}) {
  let installed = false;
  let checks = 0;
  let greps = 0;
  const events: PrereqFixStates[] = [];
  const net = fakeHop(w.answers ?? answers());
  const run = fakeRunner((cmd) => {
    if (cmd === '/usr/bin/xcode-select') return w.xcode ? fail(w.xcode.stderr, w.xcode.code) : ok();
    if (cmd === '/usr/bin/pgrep') {
      const codes = w.windows ?? [0];
      return { ...ok(), code: codes[Math.min(greps++, codes.length - 1)] };
    }
    return fail('unexpected');
  });
  const processes = fakeSpawner(
    w.exit === null
      ? undefined
      : (s: Spawned) => {
          if (!w.exit) installed = true;
          s.end(w.exit ?? 0);
        },
  );
  const fixer = new PrereqFixer({
    emit: (s) => events.push(s),
    refresh: async () => ({ claude: { found: false, path: null, version: null, supported: false, range: '' }, signedIn: null, git: gone, plugin: null, checkedAt: '' }),
    policy: async () => ({ disabled: false, channel: 'latest', minimumVersion: null, maximumVersion: null }),
    claudeUpdating: () => false,
    git: async () => (installed || (w.worksAt !== undefined && ++checks >= w.worksAt) ? there : gone),
    hop: net.hop,
    gitPin: pin,
    runner: run.runner,
    spawner: processes.spawner,
    env: () => ({ A: '1' }),
    platform: w.platform ?? 'darwin',
    arch: 'x64',
    tmpDir: tmp,
    pollMs: 1,
    ...w.deps,
  });
  return { fixer, events, net, run, processes, state: () => fixer.states().git };
}

const until = async (test: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !test(); i++) await new Promise((r) => setTimeout(r, 2));
  expect(test()).toBe(true);
};

describe('installing Git on macOS', () => {
  it("opens Apple's installer, waits until Git works and is done", async () => {
    const w = world({ worksAt: 4 });
    await w.fixer.start('git');
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, done: true });
    expect(w.run.calls.map((c) => [c.cmd, c.args])).toEqual([
      ['/usr/bin/xcode-select', ['--install']],
      ['/usr/bin/pgrep', ['-f', APPLE_INSTALLER_NAME]],
      ['/usr/bin/pgrep', ['-f', APPLE_INSTALLER_NAME]],
    ]);
    expect(w.events.map((e) => e.git.phase)).toEqual(['checking', 'waiting', 'idle']);
    expect(w.events[1].git.canCancel).toBe(true);
  });

  it('does nothing when Git already works', async () => {
    const w = world({ worksAt: 1 });
    await w.fixer.start('git');
    expect(w.run.calls).toEqual([]);
    expect(w.state().phase).toBe('idle');
  });

  it("fails when Apple's window was closed", async () => {
    const w = world({ windows: [0, 1, 1, 0, 1, 1, 1] });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.git.windowClosed'), next: 'retry' });
    expect(w.run.calls.filter((c) => c.cmd === '/usr/bin/pgrep')).toHaveLength(7);
  });

  it('concludes nothing from a window it never saw', async () => {
    const w = world({ windows: [1], worksAt: 8 });
    await w.fixer.start('git');
    expect(w.state().phase).toBe('idle');
  });

  it('gives up after the longest wait', async () => {
    let now = 0;
    const w = world({ deps: { now: () => (now += 1000), waitMs: 5000 } });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.git.appleSlow'), next: 'retry' });
  });

  it('sends to Software Update when the tools are already installed', async () => {
    const w = world({ xcode: { code: 1, stderr: 'xcode-select: error: command line tools are already installed, use "Software Update" to install updates' } });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.git.alreadyInstalled'), next: 'openSoftwareUpdate' });
  });

  it('asks to try again on any other failure, with what was said', async () => {
    const w = world({ xcode: { code: 1, stderr: 'xcode-select: error: something else' } });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.git.appleStart'), next: 'retry', detail: 'xcode-select: error: something else' });
  });

  it('cancel stops waiting, and no event follows', async () => {
    const w = world({ deps: { pollMs: 60_000 } });
    const done = w.fixer.start('git');
    await until(() => w.state().phase === 'waiting');
    w.fixer.cancel('git');
    const events = w.events.length;
    await done;
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false });
    expect(w.events.length).toBe(events);
    expect(w.run.calls.map((c) => c.cmd)).toEqual(['/usr/bin/xcode-select']);
  });
});

describe('installing Git on Windows', () => {
  it('downloads the pinned installer, runs it with the fixed arguments and finds Git', async () => {
    const w = world({ platform: 'win32' });
    await w.fixer.start('git');
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, done: true });
    expect(w.net.asked).toEqual([URL_X64, ASSET]);
    const [s] = w.processes.spawned;
    expect([path.basename(s.file), s.args]).toEqual([pin.x64.name, ['/SP-', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART']]);
    expect(s.args).toEqual(GIT_INSTALLER_ARGS);
    expect(s.opts).toMatchObject({ detached: true, stdio: 'ignore' });
    expect(w.events.map((e) => e.git.phase)).toContain('waiting');
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('takes the ARM installer on ARM', async () => {
    const w = world({ platform: 'win32', deps: { translated: true } });
    await w.fixer.start('git');
    expect(w.processes.spawned[0].file.endsWith(pin.arm64.name)).toBe(true);
  });

  it.each([
    ['a wrong hash', { [ASSET]: { body: Buffer.from('a fake git installeR') } }, 'prereqFix.mismatch', 'retry'],
    ['a wrong size', { [ASSET]: { body: 'x' } }, 'prereqFix.mismatch', 'retry'],
    ['another host', { [URL_X64]: { status: 302, location: 'https://example.com/git.exe' } }, 'prereqFix.mismatch', 'retry'],
    ['http', { [URL_X64]: { status: 302, location: 'http://release-assets.githubusercontent.com/file' } }, 'prereqFix.mismatch', 'retry'],
    ['a missing release', { [URL_X64]: { status: 404 } }, 'prereqFix.git.download', 'openDownloadPage'],
    ['no connection', { [URL_X64]: { error: new Error('ECONNREFUSED') } }, 'prereqFix.offline', 'retry'],
  ] as Array<[string, Record<string, Answer>, string, string]>)('%s: nothing is run and nothing stays', async (_name, over, key, next) => {
    const w = world({ platform: 'win32', answers: answers(over) });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t(key), next });
    expect(w.processes.spawned).toEqual([]);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  // Every reason a download can give, by code: a new code does not compile until it has its row.
  const codes: Record<DownloadFailureCode, [string, string]> = {
    offline: ['prereqFix.offline', 'retry'],
    certificate: ['prereqFix.certificate', 'retry'],
    stall: ['prereqFix.stalled', 'retry'],
    diskFull: ['prereqFix.diskFull', 'retry'],
    write: ['prereqFix.writeFailed', 'retry'],
    mismatch: ['prereqFix.mismatch', 'retry'],
    blocked: ['prereqFix.mismatch', 'retry'],
    status: ['prereqFix.git.download', 'retry'],
    forbidden: ['prereqFix.git.download', 'openDownloadPage'],
    notFound: ['prereqFix.git.download', 'openDownloadPage'],
    tooLarge: ['prereqFix.git.download', 'openDownloadPage'],
    cancelled: ['prereqFix.git.download', 'openDownloadPage'],
  };
  it.each(Object.entries(codes))('download failure "%s"', async (code, [key, next]) => {
    const w = world({ platform: 'win32', answers: answers({ [URL_X64]: { error: new DownloadFailure(code as DownloadFailureCode) } }) });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t(key), next });
  });

  it('a refused permission window fails with the exit code', async () => {
    const w = world({ platform: 'win32', exit: 1 });
    await w.fixer.start('git');
    expect(w.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.git.notInstalled'), next: 'retry', detail: 'exit code 1' });
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('cancel during the download leaves no file', async () => {
    const w = world({ platform: 'win32', answers: answers({ [ASSET]: { body: INSTALLER.subarray(0, 4), hang: true } }) });
    const done = w.fixer.start('git');
    await until(() => w.state().received === 4);
    w.fixer.cancel('git');
    await done;
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false });
    expect(w.processes.spawned).toEqual([]);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  /** An installer the test ends when it wants to. */
  const slow = async (deps: Partial<PrereqFixDeps> = {}) => {
    let reads = 0;
    let works = false;
    const w = world({
      platform: 'win32',
      exit: null,
      deps: {
        git: async () => (works ? there : gone),
        refresh: async () => {
          reads++;
          return { claude: { found: false, path: null, version: null, supported: false, range: '' }, signedIn: null, git: works ? there : gone, plugin: null, checkedAt: '' };
        },
        ...deps,
      },
    });
    const done = w.fixer.start('git');
    await until(() => w.processes.spawned.length === 1);
    const finish = (): void => {
      works = true;
      w.processes.spawned[0].end(0);
    };
    return { ...w, done, finish, reads: () => reads };
  };

  it('"Stop waiting" kills nothing, starting again waits for the same installer', async () => {
    const w = await slow();
    expect(w.state()).toEqual({ phase: 'waiting', canCancel: true });
    expect(w.processes.spawned[0].args).toEqual(GIT_INSTALLER_ARGS);
    expect(w.processes.spawned[0].opts).toMatchObject({ detached: true, stdio: 'ignore', windowsHide: false });
    w.fixer.cancel('git');
    await w.done;
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false });
    expect(w.processes.spawned[0].child.killed).toBe(false);
    expect(fs.existsSync(w.processes.spawned[0].file)).toBe(true);
    const asked = w.net.asked.length;
    const again = w.fixer.start('git');
    expect(w.state()).toEqual({ phase: 'waiting', canCancel: true });
    w.finish();
    await again;
    expect(w.state()).toEqual({ phase: 'idle', canCancel: false, done: true });
    expect(w.processes.spawned).toHaveLength(1);
    expect(w.net.asked).toHaveLength(asked);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('after "Stop waiting" the end of the installer removes the folder and reads the requirements', async () => {
    const w = await slow();
    w.fixer.cancel('git');
    const reads = w.reads();
    w.finish();
    await until(() => w.state().ended === 1);
    expect(w.reads()).toBeGreaterThan(reads);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('never stops the installer: not at quit, not after the longest wait', async () => {
    const quit = await slow();
    quit.fixer.dispose();
    await quit.done;
    expect(quit.processes.spawned[0].child.killed).toBe(false);
    expect(fs.existsSync(quit.processes.spawned[0].file)).toBe(true);

    const late = await slow({ installerMs: 20 });
    await late.done;
    expect(late.state()).toMatchObject({ phase: 'failed', error: t('prereqFix.git.windowsSlow', { retry: t('prereqFix.tryAgain') }), next: 'retry' });
    expect(late.processes.spawned[0].child.killed).toBe(false);
    expect(fs.existsSync(late.processes.spawned[0].file)).toBe(true);
  });
});

describe('a computer Git cannot be installed on', () => {
  it('only explains: no download page outside Windows', async () => {
    const w = world({ platform: 'linux' });
    await w.fixer.start('git');
    expect(w.state()).toEqual({ phase: 'failed', canCancel: false, error: t('prereqFix.unsupportedComputer') });
  });
});

describe('the pinned Git', () => {
  it('is the release the numbers were read from', () => {
    expect(GIT_FOR_WINDOWS.version).toBe('2.56.1.windows.2');
    expect(GIT_FOR_WINDOWS.x64).toEqual({ name: 'Git-2.56.1.2-64-bit.exe', size: 75244576, sha256: '4666c08263a3d9e2b2631cc27a4b4b4fac67ce9815470b8fe10219dc09bd8b1f' });
    expect(GIT_FOR_WINDOWS.arm64).toEqual({ name: 'Git-2.56.1.2-arm64.exe', size: 72881112, sha256: '5ff5bb442ad5cfead030b4a3e490dc7e7d74b83f3a6b1ed85c8e66529c36cbff' });
    expect(GIT_FOR_WINDOWS.baseUrl).toBe('https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2');
  });
});

describe('prereqHelpUrl', () => {
  it('opens the Files and Folders privacy pane on a Mac only', () => {
    expect(prereqHelpUrl('filesAndFolders', 'darwin')).toBe('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders');
    expect(prereqHelpUrl('filesAndFolders', 'win32')).toBeNull();
  });
  it('knows the fixed targets only, Software Update on macOS only', () => {
    expect(prereqHelpUrl('claudeCountries', 'win32')).toBe('https://www.anthropic.com/supported-countries');
    expect(prereqHelpUrl('claudeCountries', 'darwin')).toBe('https://www.anthropic.com/supported-countries');
    expect(prereqHelpUrl('claudeDownloadPage', 'win32')).toBeNull();
    expect(prereqHelpUrl('gitDownloadPage', 'win32')).toBe('https://git-scm.com/download/win');
    expect(prereqHelpUrl('softwareUpdate', 'darwin')).toBe('x-apple.systempreferences:com.apple.Software-Update-Settings.extension');
    for (const target of ['softwareUpdate', 'https://example.com', 'toString', '__proto__', 7, null]) expect(prereqHelpUrl(target, 'win32')).toBeNull();
  });
});
