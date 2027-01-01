import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignInState } from '../../src/shared/types';
import { SignInFlow } from '../../src/main/system/signin';
import { signInErrorVars } from '../../src/shared/button-labels';
import { t } from '../../src/shared/strings';
import type { Spawner } from '../../src/main/system/exec';
import { mockRunner, ok, fixture } from './helpers';

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  killed = false;
  kill() {
    this.killed = true;
    return true;
  }
}

let child: FakeChild;
let written: string[] = [];
let spawnArgs: { cmd: string; args: string[]; opts: { stdio?: unknown } } | null;
const spawner: Spawner = (cmd, args, opts) => {
  child = new FakeChild();
  written = [];
  child.stdin.on('data', (b: Buffer) => written.push(String(b)));
  spawnArgs = { cmd, args, opts: opts as { stdio?: unknown } };
  return child as never;
};
let signedIn = false;
const { runner } = mockRunner(() => ok(signedIn ? fixture('auth-status-in.json') : fixture('auth-status-out.json')));

beforeEach(() => {
  vi.useFakeTimers();
  signedIn = false;
});
afterEach(() => vi.useRealTimers());

function make() {
  const flow = new SignInFlow({ runner, spawner });
  const states: SignInState[] = [];
  let done = 0;
  flow.on('state', (s: SignInState) => states.push(s));
  flow.on('done', () => done++);
  return { flow, states, done: () => done };
}

describe('SignInFlow', () => {
  it('spawns auth login with stdin piped and keeps only the first URL', async () => {
    const { flow, states } = make();
    flow.start('/c');
    expect(spawnArgs?.args).toEqual(['auth', 'login']);
    expect(spawnArgs?.opts.stdio).toEqual(['pipe', 'pipe', 'pipe']);
    expect(written).toEqual([]);
    child.stdout.write("Opening browser to sign in…\nIf the browser didn't open, visit: https://claude.com/cai/oauth/authorize?a=1\n");
    child.stderr.write('see https://other.example/x\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.getState().url).toBe('https://claude.com/cai/oauth/authorize?a=1');
    expect(states.at(-1)?.running).toBe(true);
    flow.cancel();
  });
  it('polls until signed in, then kills and finishes', async () => {
    const { flow, states, done } = make();
    flow.start('/c');
    await vi.advanceTimersByTimeAsync(3000);
    expect(flow.getState().running).toBe(true);
    signedIn = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(child.killed).toBe(true);
    expect(states.at(-1)).toEqual({ running: false, url: null, error: null });
    expect(done()).toBe(1);
  });
  it('cancel stops everything', async () => {
    const { flow, done } = make();
    flow.start('/c');
    flow.cancel();
    expect(child.killed).toBe(true);
    expect(flow.getState().running).toBe(false);
    expect(done()).toBe(1);
    signedIn = true;
    await vi.advanceTimersByTimeAsync(10000);
    expect(done()).toBe(1);
  });
  it('times out after 10 minutes', async () => {
    const { flow, done } = make();
    flow.start('/c');
    await vi.advanceTimersByTimeAsync(600000);
    expect(flow.getState().running).toBe(false);
    expect(flow.getState().error).toMatch(/did not finish in 10 minutes/);
    expect(done()).toBe(1);
  });
  it('process exit: keeps polling 30 s then errors', async () => {
    const { flow, done } = make();
    flow.start('/c');
    child.emit('exit', 0);
    await vi.advanceTimersByTimeAsync(20000);
    expect(flow.getState().running).toBe(true);
    await vi.advanceTimersByTimeAsync(11000);
    expect(flow.getState().running).toBe(false);
    expect(flow.getState().error).not.toBeNull();
    expect(done()).toBe(1);
  });
  it('process exit then signed in is success', async () => {
    const { flow } = make();
    flow.start('/c');
    child.emit('exit', 0);
    signedIn = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(flow.getState()).toEqual({ running: false, url: null, error: null });
  });
});

describe('SignInFlow: the pasted code', () => {
  const CODE = 'abc123_-XY#state456';
  const tick = () => vi.advanceTimersByTimeAsync(0);
  async function prompted() {
    const m = make();
    m.flow.start('/c');
    child.stdout.write("If the browser didn't open, visit: https://claude.com/x\nPaste code here if prompted > ");
    await tick();
    return m;
  }

  it('sees the prompt split over two chunks', async () => {
    const { flow } = make();
    flow.start('/c');
    child.stdout.write('Opening browser…\nPaste code he');
    await tick();
    expect(flow.getState().codeReady).toBeUndefined();
    child.stdout.write('re if prompted > ');
    await tick();
    expect(flow.getState().codeReady).toBe(true);
    flow.cancel();
  });
  it('writes nothing before the prompt or when nothing runs', async () => {
    const { flow } = make();
    flow.submitCode(CODE);
    flow.start('/c');
    flow.submitCode(CODE);
    await tick();
    expect(written).toEqual([]);
    expect(flow.getState().codeStatus).toBeUndefined();
    flow.cancel();
  });
  it('writes a valid code once, trimmed, with one newline, and never ends stdin', async () => {
    const { flow } = await prompted();
    flow.submitCode(`  ${CODE}\n`);
    flow.submitCode(CODE);
    flow.submitCode('nonsense');
    await tick();
    expect(written).toEqual([`${CODE}\n`]);
    expect(flow.getState().codeStatus).toBe('sent');
    expect(child.stdin.writableEnded).toBe(false);
    flow.cancel();
  });
  it.each([
    ['a newline inside', 'ab\ncd#ef'],
    ['a carriage return inside', 'ab\rcd#ef'],
    ['a space', 'ab cd#ef'],
    ['no #', 'abcdef'],
    ['two #', 'a#b#c'],
    ['nothing before #', '#abc'],
    ['nothing after #', 'abc#'],
    ['non ASCII', 'abé#cd'],
    ['a control character', 'ab\u0004#cd'],
    ['over long', `${'a'.repeat(2047)}#b`],
    ['empty', ''],
    ['a number', 12],
    ['an object', { toString: () => 'a#b' }],
    ['nothing', undefined],
  ])('writes nothing for %s', async (_name, input) => {
    const { flow } = await prompted();
    flow.submitCode(input);
    await tick();
    expect(written).toEqual([]);
    expect(flow.getState().codeStatus).toBe('badFormat');
    flow.submitCode(CODE);
    await tick();
    expect(written).toEqual([`${CODE}\n`]);
    flow.cancel();
  });
  it('a refused code ends the sign-in at once', async () => {
    const { flow, done } = await prompted();
    flow.submitCode(CODE);
    child.stderr.write("Couldn't log in: request failed\n");
    await tick();
    child.emit('exit', 1, null);
    expect(flow.getState()).toEqual({ running: false, url: 'https://claude.com/x', error: t('signin.err.codeRefused', signInErrorVars()) });
    expect(done()).toBe(1);
  });
  it('exit 0 checks the sign-in straight away', async () => {
    const { flow, done } = await prompted();
    flow.submitCode(CODE);
    signedIn = true;
    child.emit('exit', 0, null);
    await tick();
    expect(flow.getState()).toEqual({ running: false, url: null, error: null });
    expect(done()).toBe(1);
  });
  it('exit 0 keeps the grace while not signed in yet', async () => {
    const { flow } = await prompted();
    flow.submitCode(CODE);
    child.emit('exit', 0, null);
    await vi.advanceTimersByTimeAsync(20000);
    expect(flow.getState()).toMatchObject({ running: true, codeStatus: 'sent' });
    flow.cancel();
  });
  it('an exit with no code sent takes the field away and keeps the grace', async () => {
    const { flow } = await prompted();
    child.emit('exit', 1, null);
    expect(flow.getState()).toMatchObject({ running: true, codeReady: false });
    flow.submitCode(CODE);
    await tick();
    expect(written).toEqual([]);
    flow.cancel();
  });
  it.each(["That doesn't look like the full code.", 'That is a web address, not the code.', 'Paste the verification code.'])('lets the person try again when Claude Code says: %s', async (line) => {
    const { flow } = await prompted();
    flow.submitCode(CODE);
    child.stderr.write(line.slice(0, 8));
    child.stderr.write(`${line.slice(8)}\n`);
    await tick();
    expect(flow.getState()).toMatchObject({ running: true, codeStatus: 'badFormat' });
    flow.submitCode('second#code');
    await tick();
    expect(written).toEqual([`${CODE}\n`, 'second#code\n']);
    expect(flow.getState().codeStatus).toBe('sent');
    flow.cancel();
  });
  it('can be cancelled after a code', async () => {
    const { flow, done } = await prompted();
    flow.submitCode(CODE);
    flow.cancel();
    expect(child.killed).toBe(true);
    child.emit('exit', 1, null);
    expect(flow.getState()).toEqual({ running: false, url: null, error: null });
    expect(done()).toBe(1);
  });
  it('survives an error on stdin', async () => {
    const { flow } = await prompted();
    flow.submitCode(CODE);
    expect(() => child.stdin.emit('error', new Error('EPIPE'))).not.toThrow();
    expect(flow.getState().running).toBe(true);
    flow.cancel();
  });
  it('the code is in no emitted state', async () => {
    const { flow, states } = await prompted();
    flow.submitCode(CODE);
    child.stderr.write(`Couldn't log in: ${CODE}\n`);
    await tick();
    child.emit('exit', 1, null);
    expect(states.length).toBeGreaterThan(2);
    expect(JSON.stringify(states)).not.toContain('abc123');
  });
});
