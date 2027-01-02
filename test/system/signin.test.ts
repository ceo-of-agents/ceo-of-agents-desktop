import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignInState } from '../../src/shared/types';
import { SignInFlow, type SignInOptions } from '../../src/main/system/signin';
import { canRunInWindow, signInCommand, signInScript } from '../../src/main/system/signin-terminal';
import type { Spawner } from '../../src/main/system/exec';
import { t } from '../../src/shared/strings';
import { mockRunner, ok, fail, fixture } from './helpers';

const ADDRESS = 'https://claude.com/cai/oauth/authorize?a=1';
const HARD_PATH = "/Users/me/My Apps/O'Brien & Zoë/claude";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = null;
  signals: (string | undefined)[] = [];
  /** A process that ignores the first signal. */
  constructor(private readonly stubborn = false) {
    super();
  }
  get killed() {
    return this.signals.length > 0;
  }
  kill(signal?: string) {
    this.signals.push(signal);
    if (!this.stubborn) queueMicrotask(() => this.emit('exit', null));
    return true;
  }
}

let children: FakeChild[];
let spawned: { cmd: string; args: string[]; opts: { stdio?: unknown } }[];
let stubborn = false;
const spawner: Spawner = (cmd, args, opts) => {
  const child = new FakeChild(stubborn);
  children.push(child);
  spawned.push({ cmd, args, opts: opts as { stdio?: unknown } });
  return child as never;
};
const child = () => children.at(-1)!;

let signedIn = false;
let openFails = false;
let opened: { cmd: string; args: string[]; script: string; mode: number }[];
let tmp: string;
const { runner } = mockRunner((_, call) => {
  if (call.cmd === '/usr/bin/open') {
    const file = call.args[2];
    opened.push({ cmd: call.cmd, args: call.args, script: fs.readFileSync(file, 'utf8'), mode: fs.statSync(file).mode & 0o777 });
    return openFails ? fail('no') : ok();
  }
  return ok(signedIn ? fixture('auth-status-in.json') : fixture('auth-status-out.json'));
});

beforeEach(() => {
  vi.useFakeTimers();
  children = [];
  spawned = [];
  opened = [];
  signedIn = false;
  openFails = false;
  stubborn = false;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-signin-test-'));
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function make(opts: SignInOptions = {}) {
  const flow = new SignInFlow({ runner, spawner, platform: 'darwin', env: {}, tmpDir: tmp, ...opts });
  const states: SignInState[] = [];
  const notices: string[] = [];
  let done = 0;
  flow.on('state', (s: SignInState) => states.push(s));
  flow.on('notice', (s: string) => notices.push(s));
  flow.on('done', () => done++);
  return { flow, states, notices, done: () => done };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const folders = () => fs.readdirSync(tmp);
/** The removal of a folder is real file work behind the fake timers. */
const removed = async () => {
  vi.useRealTimers();
  await vi.waitFor(() => expect(folders()).toEqual([]));
};

describe('SignInFlow in the browser', () => {
  it('spawns auth login with stdin ignored, and the printed address reaches nothing', async () => {
    const { flow, states } = make();
    flow.start('/c');
    expect(spawned[0].args).toEqual(['auth', 'login']);
    expect(spawned[0].opts.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    expect(child().stdin).toBeNull();
    child().stdout.write(`Opening browser to sign in…\nIf the browser didn't open, visit: ${ADDRESS}\n`);
    child().stderr.write(`see ${ADDRESS}\n`);
    await tick();
    expect(states.at(-1)).toEqual({ running: true, error: null, command: "env -u CLAUDE_CONFIG_DIR -u CLAUDE_SECURESTORAGE_CONFIG_DIR '/c' auth login" });
    expect(JSON.stringify(states)).not.toContain('https://');
    flow.cancel();
  });
  it('polls until signed in, then kills and finishes', async () => {
    const { flow, states, notices, done } = make();
    flow.start('/c');
    await tick(3000);
    expect(flow.getState().running).toBe(true);
    signedIn = true;
    await tick(3000);
    expect(child().killed).toBe(true);
    expect(states.at(-1)).toEqual({ running: false, error: null });
    expect(notices).toEqual([]);
    expect(done()).toBe(1);
  });
  it('cancel stops everything', async () => {
    const { flow, done } = make();
    flow.start('/c');
    flow.cancel();
    expect(child().killed).toBe(true);
    expect(flow.getState().running).toBe(false);
    expect(done()).toBe(1);
    signedIn = true;
    await tick(10000);
    expect(done()).toBe(1);
  });
  it('times out after 10 minutes', async () => {
    const { flow, done } = make();
    flow.start('/c');
    await tick(600000);
    expect(flow.getState()).toEqual({ running: false, error: t('signin.err.timeout', { retry: t('prereq.signIn.again') }) });
    expect(done()).toBe(1);
  });
  it('process exit: keeps polling 30 s then errors', async () => {
    const { flow, done } = make();
    flow.start('/c');
    child().emit('exit', 0);
    await tick(20000);
    expect(flow.getState().running).toBe(true);
    await tick(11000);
    expect(flow.getState().running).toBe(false);
    expect(flow.getState().error).not.toBeNull();
    expect(done()).toBe(1);
  });
  it('process exit then signed in is success', async () => {
    const { flow } = make();
    flow.start('/c');
    child().emit('exit', 0);
    signedIn = true;
    await tick(3000);
    expect(flow.getState()).toEqual({ running: false, error: null });
  });
  it('a second click on Sign in starts nothing; Try again replaces the sign-in once the old one has ended', async () => {
    const { flow, states, done } = make();
    flow.start('/c');
    flow.start('/c');
    expect(spawned).toHaveLength(1);
    flow.retry('/c');
    expect(children[0].killed).toBe(true);
    expect(spawned).toHaveLength(1);
    await tick();
    expect(spawned).toHaveLength(2);
    expect(flow.getState()).toMatchObject({ running: true, again: true });
    expect(states.every((s) => s.running)).toBe(true);
    expect(done()).toBe(0);
    flow.cancel();
  });
  it('a try after a failure counts as a further one, a try after Cancel does not', async () => {
    const { flow } = make();
    flow.start('/c');
    expect(flow.getState().again).toBeUndefined();
    await tick(600000);
    flow.start('/c');
    await tick();
    expect(flow.getState().again).toBe(true);
    flow.cancel();
    flow.start('/c');
    await tick();
    expect(flow.getState().again).toBeUndefined();
    flow.cancel();
  });
});

describe('SignInFlow in a window (macOS)', () => {
  it('ends its own sign-in and waits for it, then opens the script in Terminal', async () => {
    stubborn = true;
    const { flow } = make();
    flow.start(HARD_PATH);
    const done = flow.startInTerminal(HARD_PATH);
    expect(flow.getState()).toMatchObject({ running: true, mode: 'terminal' });
    await tick(4999);
    expect(opened).toHaveLength(0);
    await tick(1);
    await done;
    expect(children[0].signals).toEqual([undefined, 'SIGKILL']);
    expect(opened).toHaveLength(1);
    const [folder] = folders();
    expect(folder).toMatch(/^coa-signin-\d+-\w{6}$/);
    expect(opened[0].args).toEqual(['-a', 'Terminal', path.join(tmp, folder, 'sign-in.command')]);
    if (process.platform !== 'win32') expect(opened[0].mode).toBe(0o700); // Windows has no POSIX modes
    expect(opened[0].script).toBe(signInScript(HARD_PATH, {}));
    expect(spawned).toHaveLength(1);
    flow.cancel();
  });
  it('polls every 3 s and ends by itself; the folder stays a minute', async () => {
    const { flow, notices, done } = make();
    await flow.startInTerminal('/c');
    await tick(3000);
    expect(flow.getState().running).toBe(true);
    signedIn = true;
    await tick(3000);
    expect(flow.getState()).toEqual({ running: false, error: null });
    expect(notices).toEqual([t('signin.window.done')]);
    expect(done()).toBe(1);
    await tick(53000);
    expect(folders()).toHaveLength(1);
    await tick(1000);
    await removed();
  });
  it('cancel only stops watching and says the window can be closed', async () => {
    const { flow, notices, done } = make();
    await flow.startInTerminal('/c');
    flow.cancel();
    expect(notices).toEqual([t('signin.window.stopped')]);
    signedIn = true;
    await tick(10000);
    expect(done()).toBe(1);
    expect(folders()).toHaveLength(1);
    await tick(50000);
    await removed();
  });
  it('a cancel while the old sign-in is ending opens nothing', async () => {
    stubborn = true;
    const { flow } = make();
    flow.start('/c');
    const done = flow.startInTerminal('/c');
    flow.cancel();
    await tick(6000);
    await done;
    expect(opened).toHaveLength(0);
  });
  it('is watched for 20 minutes', async () => {
    const { flow } = make();
    await flow.startInTerminal('/c');
    await tick(1199000);
    expect(flow.getState().running).toBe(true);
    await tick(1000);
    expect(flow.getState()).toMatchObject({ running: false, error: t('signin.window.timeout', { retry: t('prereq.signIn.again') }), command: expect.stringContaining('auth login') });
    await removed();
  });
  const again = () => ({ retry: t('prereq.signIn.again') });
  /** A flow whose window did not open. */
  const notOpened = async () => {
    openFails = true;
    const made = make();
    await made.flow.startInTerminal('/c');
    return made;
  };
  it('a window that does not open: the error, the command and no folder, and the watch goes on until signed in', async () => {
    const { flow, notices, done } = await notOpened();
    expect(flow.getState()).toEqual({ running: true, error: t('signin.window.failed'), mode: 'terminal', command: signInCommand('/c', {}, 'darwin') });
    expect(done()).toBe(0);
    await tick(3000);
    expect(flow.getState().running).toBe(true);
    signedIn = true;
    await tick(3000);
    expect(flow.getState()).toEqual({ running: false, error: null });
    expect(notices).toEqual([t('signin.byHand.done')]);
    expect(done()).toBe(1);
    await removed();
  });
  it('a window that does not open: Cancel stops the watch', async () => {
    const { flow, notices, done } = await notOpened();
    flow.cancel();
    expect(flow.getState()).toEqual({ running: false, error: null, cancelled: true });
    expect(notices).toEqual([t('signin.byHand.stopped')]);
    signedIn = true;
    await tick(10000);
    expect(done()).toBe(1);
    await removed();
  });
  it('a window that does not open: Try again signs in from the browser', async () => {
    const { flow, notices } = await notOpened();
    flow.retry('/c');
    expect(notices).toEqual([t('signin.byHand.replaced')]);
    expect(spawned).toHaveLength(1);
    expect(flow.getState()).toMatchObject({ running: true, error: null, again: true });
    expect(flow.getState().mode).toBeUndefined();
    flow.cancel();
    await removed();
  });
  it('a window that does not open: the same 20 minutes, then the command stays', async () => {
    const { flow, done } = await notOpened();
    await tick(1199000);
    expect(flow.getState().running).toBe(true);
    await tick(1000);
    expect(flow.getState()).toEqual({ running: false, error: t('signin.byHand.timeout', again()), command: signInCommand('/c', {}, 'darwin') });
    expect(done()).toBe(1);
    await removed();
  });
  it('Try again while watching: stops watching, says to close the window, signs in from the browser', async () => {
    const { flow, notices } = make();
    await flow.startInTerminal('/c');
    flow.retry('/c');
    expect(notices).toEqual([t('signin.window.replaced')]);
    expect(spawned).toHaveLength(1);
    expect(flow.getState()).toMatchObject({ running: true, again: true });
    expect(flow.getState().mode).toBeUndefined();
    flow.cancel();
    await tick(60000);
    await removed();
  });
  it('refuses a path that cannot be written safely', async () => {
    for (const bad of ['claude', './claude', '/a\nrm -rf x/claude', '/a\u0007/claude']) {
      const { flow } = make();
      await flow.startInTerminal(bad);
      expect(flow.getState(), bad).toEqual({ running: false, error: t('signin.window.path', { retry: t('prereq.signIn.again') }) });
    }
    expect(canRunInWindow('/c', { CLAUDE_CONFIG_DIR: '/a\nb' }, 'darwin')).toBe(false);
    expect(opened).toHaveLength(0);
    expect(folders()).toEqual([]);
  });
});

describe('the script and the command', () => {
  const env = { CLAUDE_CONFIG_DIR: "/Users/me/Claude's & config" };
  it('exports the config folder the app has and unsets the one it has not', () => {
    expect(signInScript(HARD_PATH, env).split('\n').slice(0, 3)).toEqual(['#!/bin/sh', "export CLAUDE_CONFIG_DIR='/Users/me/Claude'\\''s & config'", 'unset CLAUDE_SECURESTORAGE_CONFIG_DIR']);
    expect(signInScript('/c', {})).toContain('unset CLAUDE_CONFIG_DIR\nunset CLAUDE_SECURESTORAGE_CONFIG_DIR\n');
    expect(signInCommand('/c', { CLAUDE_CONFIG_DIR: '/d', CLAUDE_SECURESTORAGE_CONFIG_DIR: '' }, 'darwin')).toBe("CLAUDE_CONFIG_DIR='/d' CLAUDE_SECURESTORAGE_CONFIG_DIR='' '/c' auth login");
  });

  it.skipIf(process.platform === 'win32')('runs in /bin/sh with a fake Claude Code, whatever the names hold', () => {
    vi.useRealTimers();
    const dir = path.join(tmp, "My Apps & O'Brien Zoë $(touch no) `x`");
    fs.mkdirSync(dir);
    const claude = path.join(dir, 'claude');
    fs.writeFileSync(claude, '#!/bin/sh\necho "args=$*"\necho "dir=${CLAUDE_CONFIG_DIR-unset}"\necho "store=${CLAUDE_SECURESTORAGE_CONFIG_DIR-unset}"\nexit ${FAKE_CODE:-0}\n', { mode: 0o755 });
    const file = path.join(tmp, 'sign-in.command');
    fs.writeFileSync(file, signInScript(claude, env), { mode: 0o700 });
    expect(spawnSync('/bin/sh', ['-n', file]).status).toBe(0);
    const runIt = (code: string) => spawnSync('/bin/sh', [file], { encoding: 'utf8', env: { FAKE_CODE: code, CLAUDE_SECURESTORAGE_CONFIG_DIR: '/from-the-shell' } }).stdout;
    const good = runIt('0');
    expect(good).toContain(`args=auth login\ndir=${env.CLAUDE_CONFIG_DIR}\nstore=unset\n`);
    expect(good).toContain(t('signin.script.done'));
    expect(runIt('1')).toContain(t('signin.script.failed', { again: t('prereq.signIn.again') }));
    // The copyable command, typed into a shell, reaches the same program.
    const typed = spawnSync('/bin/sh', ['-c', signInCommand(claude, env, 'darwin')], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } });
    expect(typed.stdout).toContain(`args=auth login\ndir=${env.CLAUDE_CONFIG_DIR}\nstore=unset\n`);
    expect(fs.existsSync(path.join(dir, 'no'))).toBe(false);
    expect(fs.existsSync('no')).toBe(false);
  });
});

describe('SignInFlow in a window (Windows)', () => {
  const windows = () => {
    const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
    let fails = false;
    const unref = vi.fn();
    const windowSpawn = (cmd: string, args: string[], opts: object) => {
      calls.push({ cmd, args, opts: opts as Record<string, unknown> });
      const proc = Object.assign(new EventEmitter(), { unref });
      queueMicrotask(() => proc.emit(fails ? 'error' : 'spawn', new Error('no')));
      return proc as never;
    };
    return { calls, unref, fail: () => (fails = true), ...make({ platform: 'win32', env: { SystemRoot: 'C:\\Windows', Path: 'p' }, windowSpawn }) };
  };
  const claude = "C:\\Users\\Zoë & Co\\a 100% (new)! ^dir\\O'Brien\\claude.exe";

  it('fixed arguments; the path travels in the environment', async () => {
    const w = windows();
    await w.flow.startInTerminal(claude);
    expect(w.calls).toEqual([
      {
        cmd: 'C:\\Windows\\System32\\cmd.exe',
        args: ['/d', '/c', 'start', '""', '"C:\\Windows\\System32\\cmd.exe"', '/d', '/s', '/v:on', '/k', '""!COA_CLAUDE!" auth login"'],
        opts: { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true, env: { SystemRoot: 'C:\\Windows', Path: 'p', COA_CLAUDE: claude } },
      },
    ]);
    expect(w.unref).toHaveBeenCalled();
    expect(w.flow.getState()).toEqual({ running: true, error: null, mode: 'terminal', command: `"${claude}" auth login` });
    signedIn = true;
    await tick(3000);
    expect(w.notices).toEqual([t('signin.window.doneWindows')]);
  });
  it('refuses a double quote and a control character', async () => {
    for (const bad of ['C:\\a"&calc&"\\claude.exe', 'C:\\a\r\n\\claude.exe', 'claude.exe']) {
      const w = windows();
      await w.flow.startInTerminal(bad);
      expect(w.calls, bad).toHaveLength(0);
      expect(w.flow.getState().command, bad).toBeUndefined();
    }
  });
  it('a window that does not open gives the command and keeps watching', async () => {
    const w = windows();
    w.fail();
    await w.flow.startInTerminal(claude);
    expect(w.flow.getState()).toEqual({ running: true, error: t('signin.window.failed'), mode: 'terminal', command: `"${claude}" auth login` });
    signedIn = true;
    await tick(3000);
    expect(w.flow.getState()).toEqual({ running: false, error: null });
    expect(w.notices).toEqual([t('signin.byHand.doneWindows')]);
  });
});

// A turn was refused (HTTP 401) while `auth status` still says signed in: only the login's own end says it worked.
describe('SignInFlow when Claude Code still says signed in', () => {
  beforeEach(() => {
    signedIn = true;
  });

  it('does not end at the first check, and ends when the login ends well', async () => {
    const { flow, done } = make();
    flow.start('/c');
    await tick(60000);
    expect(child().killed).toBe(false);
    expect(flow.getState().running).toBe(true);
    child().emit('exit', 0);
    await tick();
    expect(flow.getState()).toEqual({ running: false, error: null });
    expect(done()).toBe(1);
  });
  it('a login that ends badly is a failure', async () => {
    const { flow } = make();
    flow.start('/c');
    await tick();
    child().emit('exit', 1);
    await tick(60000);
    expect(flow.getState()).toEqual({ running: false, error: t('signin.err.notFinished', { retry: t('prereq.signIn.again') }) });
  });
  it('a window that does not open ends at once, with "Try again": nothing run by hand could be seen', async () => {
    openFails = true;
    const { flow, done } = make();
    await flow.startInTerminal('/c');
    expect(flow.getState()).toEqual({ running: false, error: t('signin.window.failedRetry', { retry: t('prereq.signIn.again') }) });
    expect(done()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    await removed();
  });
  it('a cancel says it was cancelled, never that it worked', async () => {
    const { flow } = make();
    flow.start('/c');
    await tick();
    flow.cancel();
    expect(flow.getState()).toEqual({ running: false, error: null, cancelled: true });
  });
  it('in a window (macOS) only the script says it worked', async () => {
    const { flow, notices } = make();
    await flow.startInTerminal('/c');
    await tick(60000);
    expect(flow.getState().running).toBe(true);
    const [folder] = folders();
    expect(opened[0].script).toContain('signed-in');
    fs.writeFileSync(path.join(tmp, folder, 'signed-in'), '');
    await tick(3000);
    expect(flow.getState()).toEqual({ running: false, error: null });
    expect(notices).toEqual([t('signin.window.done')]);
    await removed();
  });
  it('in a command window (Windows) the command leaves the mark', async () => {
    const calls: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const windowSpawn = (_: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
      calls.push({ args, env: opts.env! });
      const proc = Object.assign(new EventEmitter(), { unref: () => undefined });
      queueMicrotask(() => proc.emit('spawn'));
      return proc as never;
    };
    const { flow } = make({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, windowSpawn });
    await flow.startInTerminal('C:\\claude.exe');
    await tick(10000);
    expect(flow.getState().running).toBe(true);
    expect(calls[0].args.at(-1)).toBe('""!COA_CLAUDE!" auth login && type nul > "!COA_DONE!""');
    fs.writeFileSync(calls[0].env.COA_DONE!, '');
    await tick(3000);
    expect(flow.getState()).toEqual({ running: false, error: null });
    await tick(60000);
    await removed();
  });

  it.skipIf(process.platform === 'win32')('the script marks a good sign-in only', () => {
    vi.useRealTimers();
    const claude = path.join(tmp, 'claude');
    fs.writeFileSync(claude, '#!/bin/sh\nexit ${FAKE_CODE:-0}\n', { mode: 0o755 });
    const file = path.join(tmp, 'sign-in.command');
    fs.writeFileSync(file, signInScript(claude, {}, true), { mode: 0o700 });
    const mark = path.join(tmp, 'signed-in');
    spawnSync('/bin/sh', [file], { env: { FAKE_CODE: '1' } });
    expect(fs.existsSync(mark)).toBe(false);
    spawnSync('/bin/sh', [file], { env: { FAKE_CODE: '0' } });
    expect(fs.existsSync(mark)).toBe(true);
  });

  // With a fake `claude` and real processes: `auth status` says signed in while the person is still in the browser.
  it.skipIf(process.platform === 'win32')('a fake claude: the login is left to finish', async () => {
    vi.useRealTimers();
    const claude = path.join(tmp, 'claude');
    const done = path.join(tmp, 'login-finished');
    fs.writeFileSync(claude, `#!/bin/sh\nif [ "$2" = status ]; then echo '{"loggedIn":true}'; exit 0; fi\nsleep 1\n: > '${done}'\n`, { mode: 0o755 });
    const flow = new SignInFlow({ env: { PATH: '/usr/bin:/bin' }, pollMs: 50 });
    flow.start(claude);
    await vi.waitFor(() => expect(flow.getState().running).toBe(false), { timeout: 10000 });
    expect(flow.getState().error).toBeNull();
    expect(fs.existsSync(done)).toBe(true);
  }, 15000);
});
