import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorLog, describeError, LOG_MAX_BYTES, reportError, SafetyNet, setReporter, type SafetyNetDeps } from '../../src/main/system/unexpected-errors';
import { t } from '../../src/shared/strings';

const meta = { time: new Date('2026-01-02T03:04:05Z'), version: '9.9.9', platform: 'darwin' };
const SECRETS = ['the plan for the launch', 'sk-ant-oat01-abcdef', 'someone@example.com', '/Users/jdoe', 'secret', 'jdoe'];
const MESSAGE = `Unexpected token: "the plan for the launch" sk-ant-oat01-abcdef someone@example.com /Users/jdoe/notes.txt\n    at secret (/Users/jdoe/secret.js:1:1)`;

function expectClean(value: unknown): void {
  const text = JSON.stringify(value);
  for (const s of SECRETS) expect(text).not.toContain(s);
}

describe('describeError', () => {
  it('keeps the class, the code, the syscall and the frames, never the message, a cause or extra fields', () => {
    const e = Object.assign(new SyntaxError(MESSAGE), { code: 'ENOENT', syscall: 'open', path: '/Users/jdoe/x', cause: new Error('the plan for the launch') });
    const entry = describeError('uncaught', e, meta);
    expect(entry).toMatchObject({ time: '2026-01-02T03:04:05.000Z', version: '9.9.9', platform: 'darwin', source: 'uncaught', name: 'SyntaxError', code: 'ENOENT', syscall: 'open' });
    expect(Object.keys(entry).sort()).toEqual(['code', 'name', 'platform', 'source', 'stack', 'syscall', 'time', 'version']);
    expect(entry.stack.length).toBeGreaterThan(0);
    expect(entry.stack.length).toBeLessThanOrEqual(15);
    expect(entry.stack.join('\n')).toContain('unexpected-errors.test.ts:');
    for (const f of entry.stack) expect(f).not.toMatch(/[\\/]/);
    expectClean(entry);
  });

  it('keeps the frames of a Node error with a code in its header, and of an error with no message', () => {
    let nodeError: unknown;
    try {
      Buffer.from(1 as unknown as string);
    } catch (e) {
      nodeError = e;
    }
    expect(describeError('uncaught', nodeError, meta).stack.length).toBeGreaterThan(0);
    expect(describeError('uncaught', new Error(), meta).stack.length).toBeGreaterThan(0);
  });

  it('drops every frame when the message cannot be told apart from them', () => {
    const changed = new Error('first');
    void changed.stack;
    changed.message = 'another';
    expect(describeError('uncaught', changed, meta).stack).toEqual([]);
    // Shortened after the stack was made: the rest of the old message would follow the new one.
    const shortened = new Error(MESSAGE);
    void shortened.stack;
    shortened.message = 'Unexpected token';
    expect(describeError('uncaught', shortened, meta).stack).toEqual([]);
    const emptied = new Error(MESSAGE);
    void emptied.stack;
    emptied.message = '';
    expectClean(describeError('uncaught', emptied, meta));
  });

  it('writes only shapes it knows from a frame, a class name, a code or a label', () => {
    const e = new Error('m');
    e.stack = 'Error: m\n    at Object.someone@example.com (/Users/jdoe/dist/main.js:3:9)\n    at run (C:\\Users\\jdoe\\the plan.js:4:2)';
    class Named extends Error {}
    Object.defineProperty(Named, 'name', { value: 'the plan for the launch' });
    const named = Object.assign(new Named('m'), { code: 'sk-ant-oat01-abcdef', syscall: 'x'.repeat(41) });
    expect(describeError('uncaught', e, meta).stack).toEqual(['? main.js:3:9', 'run ?:4:2']);
    const entry = describeError('someone@example.com', named, meta);
    expect(entry).toMatchObject({ source: 'unknown', name: 'Error' });
    expect(entry.code).toBeUndefined();
    expect(entry.syscall).toBeUndefined();
    expectClean(entry);
  });

  it('records a thrown value that is not an error without any of it', () => {
    for (const value of ['the plan for the launch', 42, null, undefined, { message: 'secret', stack: 'secret', code: 'secret' }]) {
      const entry = describeError('rejection', value, meta);
      expect(entry).toMatchObject({ name: 'NonError', stack: [] });
      expectClean(entry);
    }
  });

  it('survives an error whose getters throw', () => {
    const hostile = new Error('m');
    for (const key of ['constructor', 'code', 'syscall', 'stack', 'message']) Object.defineProperty(hostile, key, { get: () => { throw new Error('secret'); } });
    const proxy = new Proxy({}, { getPrototypeOf: () => { throw new Error('secret'); }, get: () => { throw new Error('secret'); } });
    expect(describeError('uncaught', hostile, meta)).toMatchObject({ name: 'Error', stack: [] });
    expect(describeError('uncaught', proxy, meta)).toMatchObject({ name: 'NonError', stack: [] });
  });
});

describe('createErrorLog', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-errlog-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const lines = (file: string) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { time: string; source: string });

  it('asks for the file at each write and makes its folder', () => {
    let folder = path.join(dir, 'first');
    const write = createErrorLog({ file: () => path.join(folder, 'errors.log'), version: () => '1' });
    folder = path.join(dir, 'second', 'deeper');
    write('uncaught', new Error('x'));
    expect(fs.existsSync(path.join(dir, 'first'))).toBe(false);
    expect(lines(path.join(folder, 'errors.log'))).toHaveLength(1);
  });

  it('writes at most 20 entries a minute', () => {
    const file = path.join(dir, 'errors.log');
    let time = 1_000_000;
    const write = createErrorLog({ file: () => file, version: () => '1', now: () => time });
    for (let i = 0; i < 50; i++) write('uncaught', new Error('x'));
    expect(lines(file)).toHaveLength(20);
    time += 59_999;
    write('uncaught', new Error('x'));
    expect(lines(file)).toHaveLength(20);
    time += 1;
    write('uncaught', new Error('x'));
    expect(lines(file)).toHaveLength(21);
  });

  it('never grows past 256 KB: the oldest half goes', () => {
    const file = path.join(dir, 'errors.log');
    let time = 0;
    const write = createErrorLog({ file: () => file, version: () => '1', now: () => (time += 60_000) });
    let before = 0;
    let dropped = false;
    for (let i = 0; i < 1500 && !dropped; i++) {
      write('uncaught', new Error('x'));
      const size = fs.statSync(file).size;
      expect(size).toBeLessThanOrEqual(LOG_MAX_BYTES);
      if (size < before) {
        dropped = true;
        expect(size).toBeGreaterThan(before / 3);
        expect(size).toBeLessThan(before * 0.6);
      }
      before = size;
    }
    expect(dropped).toBe(true);
    const all = lines(file);
    expect(all[all.length - 1].time).toBe(new Date(time).toISOString());
    expect(all[0].time > new Date(60_000).toISOString()).toBe(true);
  });

  it('cuts a file that is already far too big down to the limit', () => {
    const file = path.join(dir, 'errors.log');
    fs.writeFileSync(file, `${'x'.repeat(100)}\n`.repeat(10_000));
    createErrorLog({ file: () => file, version: () => '1' })('uncaught', new Error('x'));
    expect(fs.statSync(file).size).toBeLessThanOrEqual(LOG_MAX_BYTES);
  });

  it('never throws', () => {
    fs.writeFileSync(path.join(dir, 'blocked'), '');
    const write = createErrorLog({ file: () => path.join(dir, 'blocked', 'errors.log'), version: () => '1' });
    expect(() => write('uncaught', new Error('x'))).not.toThrow();
    const broken = createErrorLog({ file: () => { throw new Error('no folder'); }, version: () => '1' });
    expect(() => broken('uncaught', new Error('x'))).not.toThrow();
  });
});

describe('SafetyNet', () => {
  function make(over: Partial<SafetyNetDeps> = {}) {
    const calls: string[] = [];
    const clock = { time: 0 };
    const deps: SafetyNetDeps = {
      log: vi.fn((source: string) => void calls.push(`log ${source}`)),
      showStartupError: vi.fn((text: string) => void calls.push(`box ${text}`)),
      stopChildren: vi.fn(() => void calls.push('stop')),
      exit: vi.fn((code: number) => void calls.push(`exit ${code}`)),
      notice: vi.fn(),
      askQuit: vi.fn(() => Promise.resolve(false)),
      quit: vi.fn(),
      now: () => clock.time,
      ...over,
    };
    return { net: new SafetyNet(deps), deps, calls, clock };
  }
  const boom = new Error('x');
  const settle = () => new Promise((r) => setImmediate(r));

  it('before the window is up: logs, stops the children, shows one box and exits 1, however many errors arrive', () => {
    const { net, deps, calls } = make();
    net.uncaught(boom);
    net.uncaught(boom);
    net.startFailed(boom);
    expect(deps.showStartupError).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledTimes(1);
    expect(calls.slice(0, 4)).toEqual(['log uncaught', 'stop', `box ${t('unexpected.startFailed')}`, 'exit 1']);
    expect(deps.notice).not.toHaveBeenCalled();
  });

  it('a failed start takes the same way, with its own reason when there is one, even with the window up', () => {
    const { net, calls } = make();
    net.windowUp();
    net.startFailed(boom, 'the org folder cannot be read');
    expect(calls).toEqual(['log startup', 'stop', 'box the org folder cannot be read', 'exit 1']);
  });

  it('still exits when the children cannot be stopped or the box cannot be shown', () => {
    const fail = () => { throw new Error('no'); };
    const { net, deps } = make({ stopChildren: fail, showStartupError: fail });
    net.uncaught(boom);
    expect(deps.exit).toHaveBeenCalledWith(1);
  });

  it('after startup: the app goes on, with one notice per run for errors and reports', () => {
    const { net, deps } = make();
    net.windowUp();
    net.interfaceReady();
    net.report('chat-log', boom);
    net.uncaught(boom);
    net.report('session-store', boom);
    expect(deps.notice).toHaveBeenCalledTimes(1);
    expect(deps.notice).toHaveBeenCalledWith(t('unexpected.notice'));
    expect(deps.log).toHaveBeenCalledTimes(3);
    expect(deps.exit).not.toHaveBeenCalled();
    expect(deps.showStartupError).not.toHaveBeenCalled();
  });

  it('a report during startup does not end the app, and its notice waits for the interface', () => {
    const { net, deps } = make();
    net.report('chat-log', boom);
    expect(deps.log).toHaveBeenCalledTimes(1);
    expect(deps.exit).not.toHaveBeenCalled();
    expect(deps.notice).not.toHaveBeenCalled();
    net.windowUp();
    net.interfaceReady();
    expect(deps.notice).toHaveBeenCalledTimes(1);
  });

  it('an error after the window is up but before the interface listens is told once, when it does', () => {
    const { net, deps } = make();
    net.windowUp();
    net.uncaught(boom);
    expect(deps.notice).not.toHaveBeenCalled();
    net.interfaceReady();
    net.interfaceReady();
    expect(deps.notice).toHaveBeenCalledTimes(1);
    expect(deps.notice).toHaveBeenCalledWith(t('unexpected.notice'));
  });

  it('an error while the interface is gone is told when it listens again', () => {
    const { net, deps } = make();
    net.windowUp();
    net.interfaceReady();
    net.interfaceGone();
    net.uncaught(boom);
    expect(deps.notice).not.toHaveBeenCalled();
    net.interfaceReady();
    expect(deps.notice).toHaveBeenCalledTimes(1);
    net.interfaceGone();
    net.uncaught(boom);
    net.interfaceReady();
    expect(deps.notice).toHaveBeenCalledTimes(1);
  });

  it('an owed notice is not given once quitting or after a failed start', () => {
    const quitting = make();
    quitting.net.windowUp();
    quitting.net.uncaught(boom);
    quitting.net.quitting();
    quitting.net.interfaceReady();
    expect(quitting.deps.notice).not.toHaveBeenCalled();
    const failed = make();
    failed.net.report('chat-log', boom);
    failed.net.startFailed(boom);
    failed.net.interfaceReady();
    expect(failed.deps.notice).not.toHaveBeenCalled();
  });

  it('a notice that cannot be given does not escape', () => {
    const { net } = make({ notice: () => { throw new Error('no'); } });
    net.windowUp();
    net.uncaught(boom);
    expect(() => net.interfaceReady()).not.toThrow();
  });

  it('asks once per run after 5 uncaught errors within 60 seconds, and quits only when told to', async () => {
    const { net, deps, clock } = make({ askQuit: vi.fn(() => Promise.resolve(true)) });
    net.windowUp();
    for (let i = 0; i < 4; i++) net.uncaught(boom);
    clock.time = 60_000;
    for (let i = 0; i < 4; i++) net.uncaught(boom);
    expect(deps.askQuit).not.toHaveBeenCalled();
    clock.time = 119_999;
    net.uncaught(boom);
    for (let i = 0; i < 20; i++) net.uncaught(boom);
    expect(deps.askQuit).toHaveBeenCalledTimes(1);
    await settle();
    expect(deps.quit).toHaveBeenCalledTimes(1);
    expect(deps.exit).not.toHaveBeenCalled();
  });

  it('keeps going when the answer is no', async () => {
    const { net, deps } = make();
    net.windowUp();
    for (let i = 0; i < 5; i++) net.uncaught(boom);
    await settle();
    expect(deps.quit).not.toHaveBeenCalled();
  });

  it('a rejection is only logged: no notice, not counted, and the app does not end at startup', () => {
    const early = make();
    early.net.rejection(boom);
    expect(early.deps.exit).not.toHaveBeenCalled();
    const { net, deps } = make();
    net.windowUp();
    for (let i = 0; i < 10; i++) net.rejection(boom);
    for (let i = 0; i < 4; i++) net.uncaught(boom);
    expect(deps.askQuit).not.toHaveBeenCalled();
    const quiet = make();
    quiet.net.windowUp();
    quiet.net.interfaceReady();
    quiet.net.rejection(boom);
    expect(quiet.deps.notice).not.toHaveBeenCalled();
    expect(quiet.deps.log).toHaveBeenCalledWith('rejection', boom);
  });

  it('while quitting: log only', () => {
    const { net, deps } = make();
    net.windowUp();
    net.interfaceReady();
    net.quitting();
    for (let i = 0; i < 6; i++) net.uncaught(boom);
    net.report('chat-log', boom);
    net.windowUp();
    net.uncaught(boom);
    expect(deps.log).toHaveBeenCalledTimes(8);
    expect(deps.notice).not.toHaveBeenCalled();
    expect(deps.askQuit).not.toHaveBeenCalled();
    expect(deps.showStartupError).not.toHaveBeenCalled();
    net.startFailed(boom);
    expect(deps.showStartupError).not.toHaveBeenCalled();
    expect(deps.exit).toHaveBeenCalledWith(1);
  });

  it('an error raised while handling one does not loop or escape', () => {
    const log = vi.fn(() => {
      net.uncaught(boom);
      net.report('chat-log', boom);
      throw new Error('log broke');
    });
    const { net } = make({ log });
    net.windowUp();
    expect(() => net.uncaught(boom)).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('reportError goes to the reporter and never throws', () => {
    const seen: string[] = [];
    setReporter((source) => {
      seen.push(source);
      throw new Error('no');
    });
    expect(() => reportError('chat-log', boom)).not.toThrow();
    expect(seen).toEqual(['chat-log']);
    setReporter(() => undefined);
  });
});
