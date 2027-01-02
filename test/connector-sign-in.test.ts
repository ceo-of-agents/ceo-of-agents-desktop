// The sign-in of a connector: how the command gets a terminal, and what of a failure reaches the person. The process runner
// is a fake; the outputs are shaped like Claude Code's, escapes included, with an invented address.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorEditor, type ConnectorEditorDeps } from '../src/main/org/connector-editor';
import { canRetry, signInFailure, type SignInFailure } from '../src/main/org/sign-in-failure';
import { run as realRun, type RunResult } from '../src/main/system/exec';
import { EXPECT_PATH, PTY_SCRIPT, ptyCommand } from '../src/main/system/pty-command';

const ADDRESS = 'https://auth.example.com/authorize?code_challenge=abc&state=xyz';
/** A hyperlink and colours around the address and the reason, as a terminal gets them. */
const printed = (reason: string): string => `Opening \x1b]8;;${ADDRESS}\x07${ADDRESS}\x1b]8;;\x07\r\n\x1b[31m${reason}\x1b[39m\r\n`;

const CASES: ReadonlyArray<[SignInFailure, string, RegExp]> = [
  ['refused', 'OAuth error: access_denied', /cancelled or refused/],
  ['unreachable', 'SDK auth failed: ECONNREFUSED: Unable to connect. Is the computer able to access the url?', /did not answer/],
  ['busy', 'OAuth callback port 3118 is already in use', /in the way of the sign-in/],
  ['unsupported', 'SDK auth failed: Dynamic Client Registration rejected (HTTP 404): not found', /does not support this way/],
  ['unknownName', 'No MCP server named "api"', /was not found among the connectors/],
  ['notInteractive', `Couldn't complete authentication for "api": this isn't an interactive terminal. Re-run in one`, /does not work on this computer yet/],
  ['other', 'Something nobody has seen', /^The sign-in did not finish\.$/],
];

const ok: RunResult = { code: 0, stdout: '', stderr: '', error: null };
const failed = (reason: string): RunResult => ({ code: 1, stdout: printed(reason), stderr: '', error: null });

function make(over: Partial<ConnectorEditorDeps> = {}) {
  const run = vi.fn<ConnectorEditorDeps['run']>(async () => ok);
  const deps: ConnectorEditorDeps = {
    claudePath: () => '/bin/claude',
    hqPath: () => '/hq',
    run,
    local: () => [{ name: 'api', transport: 'http', target: 'https://example.com/mcp' }],
    loaded: () => [],
    restart: vi.fn(async () => 'done' as const),
    changed: vi.fn(),
    claudeVersion: () => '2.1.358',
    openExternal: vi.fn(),
    platform: 'darwin',
    exists: () => true,
    ...over,
  };
  return { ed: new ConnectorEditor(deps), run: deps.run as typeof run };
}

describe('ptyCommand', () => {
  const ARGS = ['mcp', 'login', 'claude.ai Some Name [x] $y'];
  it('on macOS hands the command to expect as arguments, never inside the fixed script', () => {
    const c = ptyCommand('/path with space/claude', ARGS, 'darwin', () => true);
    expect(c).toEqual({ cmd: EXPECT_PATH, args: ['-f', '-', '/path with space/claude', ...ARGS], input: PTY_SCRIPT });
    expect(c.input).not.toMatch(/claude|mcp|Some Name/);
    expect(c.input).toContain('spawn -noecho {*}$argv');
  });
  it('runs the command as it is without expect, on Windows and on Linux', () => {
    const direct = { cmd: '/bin/claude', args: ARGS, input: '' };
    expect(ptyCommand('/bin/claude', ARGS, 'darwin', () => false)).toEqual(direct);
    expect(ptyCommand('/bin/claude', ARGS, 'win32', () => true)).toEqual(direct);
    expect(ptyCommand('/bin/claude', ARGS, 'linux', () => true)).toEqual(direct);
  });
});

// The real script with the system's expect and a shell script in the place of claude.
describe.runIf(process.platform === 'darwin' && fs.existsSync(EXPECT_PATH))('the expect script', () => {
  let dir = '';
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = (body: string): string => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-pty-'));
    const file = path.join(dir, 'fake.sh');
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };
  const go = (file: string, args: string[] = [], timeoutMs = 20_000) => {
    const c = ptyCommand(file, args);
    return realRun(c.cmd, c.args, { input: c.input, timeoutMs });
  };

  it('gives a terminal, passes arguments unchanged and returns the exit code', async () => {
    const odd = ['claude.ai Some Name [exit 3] $y', 'é ; `id` {', '-n'];
    const r = await go(script(`[ -t 0 ] && [ -t 1 ] && echo terminal\nprintf '<%s>\\n' "$@"\nexit 7`), odd);
    expect(r.code).toBe(7);
    expect(r.stdout.replace(/\r/g, '')).toBe(`terminal\n${odd.map((a) => `<${a}>\n`).join('')}`);
  });
  it('is not zero when a signal ends the command', async () => {
    expect((await go(script('kill -KILL $$'))).code).toBe(1);
  });
  it('a timeout is reported as one and ends the command, even one that ignores the request', async () => {
    const pidFile = path.join(os.tmpdir(), `coa-pty-pid-${process.pid}`);
    const r = await go(script('trap "" TERM HUP\necho $$ > "$1"\nsleep 30'), [pidFile], 1500);
    expect(r.error).toBe('timeout');
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    fs.rmSync(pidFile);
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

describe('the runner', () => {
  it('says timeout when the time limit ends a command', async () => {
    expect((await realRun(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { timeoutMs: 300 })).error).toBe('timeout');
  });
});

describe('signInFailure', () => {
  it.each(CASES)('reads %s through the escapes', (kind, reason) => {
    expect(signInFailure(printed(reason), null)).toBe(kind);
  });
  it('a timeout wins over the output; only steps that can work are tried again', () => {
    expect(signInFailure(printed('OAuth error: access_denied'), 'timeout')).toBe('timeout');
    expect(CASES.filter(([k]) => canRetry(k)).map(([k]) => k)).toEqual(['refused', 'unreachable', 'busy', 'other']);
  });
});

describe('a failed sign-in', () => {
  const spies = () => (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
  const clean = (result: unknown, called: ReturnType<typeof spies>) => {
    expect(JSON.stringify(result)).not.toMatch(/auth\.example|code_challenge|OAuth|SDK|MCP|terminal|\\u001b/);
    for (const s of called) expect(s).not.toHaveBeenCalled();
  };

  it.each(CASES)('%s: both call sites give the plain text, through expect', async (kind, reason, text) => {
    const called = spies();
    const one = make({ run: vi.fn(async () => failed(reason)) });
    const r = await one.ed.signIn('org1', 'api');
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(text), retry: canRetry(kind) });
    expect('connectOnClaudeAi' in r).toBe(kind === 'notInteractive');
    expect(one.run).toHaveBeenCalledWith(EXPECT_PATH, ['-f', '-', '/bin/claude', 'mcp', 'login', 'api'], expect.objectContaining({ cwd: '/hq', input: PTY_SCRIPT, timeoutMs: 5 * 60_000 }));
    clean(r, called);

    const two = make({ run: vi.fn<ConnectorEditorDeps['run']>(async (_c, a) => (a.includes('add') ? ok : failed(reason))), local: () => [] });
    const c = await two.ed.connectCatalog('org1', 'linear');
    expect(c).toMatchObject({ ok: false, error: expect.stringMatching(/^Linear was added/), retry: canRetry(kind) });
    expect(two.run).toHaveBeenLastCalledWith(EXPECT_PATH, ['-f', '-', '/bin/claude', 'mcp', 'login', 'linear'], expect.objectContaining({ input: PTY_SCRIPT }));
    if (!c.ok) expect(c.error.includes('sign in later')).toBe(canRetry(kind));
    clean(c, called);
    vi.restoreAllMocks();
  });

  it('a timeout of the runner carries its output nowhere', async () => {
    const called = spies();
    const { ed } = make({ run: vi.fn(async () => ({ code: 1, stdout: printed(''), stderr: '', error: 'timeout' })) });
    const r = await ed.signIn('org1', 'api');
    expect(r).toMatchObject({ error: expect.stringContaining('5 minutes'), retry: true });
    clean(r, called);
    vi.restoreAllMocks();
  });

  it('without expect runs claude itself; on Windows the refusal points to claude.ai', async () => {
    const mac = make({ exists: () => false });
    await mac.ed.signIn('org1', 'api');
    expect(mac.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', 'api'], expect.objectContaining({ input: '' }));
    const win = make({ platform: 'win32', run: vi.fn(async () => ({ code: 1, stdout: '', stderr: CASES[5][1], error: null })) });
    expect(await win.ed.signIn('org1', 'api')).toEqual({
      ok: false,
      error: 'Signing in to api from the app does not work on this computer yet. You may be able to connect it on claude.ai instead.',
      retry: false,
      connectOnClaudeAi: true,
    });
    expect(win.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', 'api'], expect.anything());
  });

  it('still knows a connector hosted on claude.ai when the words are coloured', async () => {
    const NAME = 'claude.ai Example Tracker';
    const { ed } = make({ loaded: () => [{ name: NAME, status: 'needs-auth', source: 'claudeai', chats: [], block: null }], run: vi.fn(async () => failed('This server is Anthropic-\x1b[1mhosted')) });
    expect(await ed.signIn('org1', NAME)).toEqual({ ok: false, error: 'This connector signs in on claude.ai, not in Claude Code.', connectOnClaudeAi: true });
  });
});
