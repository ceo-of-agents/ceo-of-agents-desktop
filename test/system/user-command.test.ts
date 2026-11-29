import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanOutput, commandContext, commandProblem, shellFor, startUserCommand, USER_COMMAND_MAX_LENGTH } from '../../src/main/system/user-command';

let dir: string;
beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-cmd-')));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const win = process.platform === 'win32';
// On Windows the real shellFor picks Git Bash (installed on the CI runner); elsewhere /bin/sh.
const run = (command: string, o: { timeoutMs?: number; maxOutput?: number } = {}) =>
  startUserCommand(command, { cwd: dir, ...(win ? {} : { shell: '/bin/sh' }), killGraceMs: 200, ...o });

describe('startUserCommand', () => {
  it('runs a plain command in the given folder', async () => {
    // Git Bash prints POSIX-style paths; `pwd -W` gives the Windows form (with `/`).
    const r = await run(win ? 'echo hello; pwd -W' : 'echo hello; pwd').done;
    const want = win ? dir.replace(/\\/g, '/') : dir;
    expect(r).toMatchObject({ outcome: 'done', exitCode: 0, stdout: `hello\n${want}\n`, stderr: '', truncated: false });
  });

  it('reports a failing command with its exit code and stderr', async () => {
    const r = await run('echo oops >&2; exit 3').done;
    expect(r).toMatchObject({ outcome: 'failed', exitCode: 3, stdout: '', stderr: 'oops\n' });
  });

  it('keeps only the first characters of a long output and says so', async () => {
    const r = await run('i=0; while [ $i -lt 5000 ]; do echo line-$i; i=$((i+1)); done', { maxOutput: 1000 }).done;
    expect(r.outcome).toBe('done');
    expect(r.truncated).toBe(true);
    expect(r.stdout.length).toBe(1000);
    expect(r.stdout.startsWith('line-0\nline-1\n')).toBe(true);
  });

  it('cancel stops the whole process group', { timeout: process.platform === 'win32' ? 15000 : 5000 }, async () => {
    const marker = path.join(dir, 'after').replace(/\\/g, '/');
    const c = run(`sleep 30; touch ${marker}`);
    await new Promise((r) => setTimeout(r, 100));
    const t0 = Date.now();
    c.cancel();
    const r = await c.done;
    expect(r.outcome).toBe('cancelled');
    expect(Date.now() - t0).toBeLessThan(process.platform === 'win32' ? 5000 : 2000);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('finishes a cancelled command whose pipes never close', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    const child = Object.assign(new EventEmitter(), { pid: 0, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    const c = startUserCommand('sleep 30', { cwd: dir, spawn: (() => child) as never });
    c.cancel();
    child.emit('exit', 1);
    const t0 = Date.now();
    const r = await c.done;
    expect(r.outcome).toBe('cancelled');
    expect(r.exitCode).toBe(1);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('stops a command that runs past the timeout', async () => {
    const r = await run('sleep 30', { timeoutMs: 150 }).done;
    expect(r.outcome).toBe('timeout');
  });

  it('reports a shell that cannot start', async () => {
    const r = await startUserCommand('echo x', { cwd: dir, shell: path.join(dir, 'no-such-shell') }).done;
    expect(r.outcome).toBe('error');
    expect(r.error).toBeTruthy();
  });
});

describe('commandProblem', () => {
  it('refuses empty, too long, control and invisible characters', () => {
    expect(commandProblem('  ')).toBe('empty');
    expect(commandProblem('x'.repeat(USER_COMMAND_MAX_LENGTH + 1))).toBe('long');
    expect(commandProblem('echo a\u001b[2Kb')).toBe('chars');
    expect(commandProblem('echo a\u202eb')).toBe('chars');
    expect(commandProblem('echo a\u200bb')).toBe('chars');
    expect(commandProblem('git status\n\tgit log', 'darwin')).toBeNull();
  });
  it('Windows: a newline is refused (cmd.exe would run only the first line); macOS accepts it', () => {
    expect(commandProblem('echo a\necho b', 'win32')).toBe('newline');
    expect(commandProblem('echo a\r\necho b', 'win32')).toBe('newline');
    expect(commandProblem('echo a', 'win32')).toBeNull();
    expect(commandProblem('echo a\necho b', 'darwin')).toBeNull();
  });
});

describe('output for the model', () => {
  it('strips terminal codes and CRLF', () => {
    expect(cleanOutput('\u001b[31mred\u001b[0m\r\nnext')).toBe('red\nnext');
  });

  it('uses the bash-input, bash-stdout and bash-stderr form, with how it ended', () => {
    expect(commandContext('ls', { outcome: 'done', exitCode: 0, stdout: 'a\n', stderr: '', truncated: false })).toBe(
      '<bash-input>ls</bash-input>\n<bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>',
    );
    expect(commandContext('x', { outcome: 'failed', exitCode: 2, stdout: '', stderr: 'bad\n', truncated: true })).toBe(
      '<bash-input>x</bash-input>\n<bash-stdout></bash-stdout><bash-stderr>bad\n[exit code 2]\n[output truncated]</bash-stderr>',
    );
    expect(commandContext('x', { outcome: 'cancelled', exitCode: null, stdout: '', stderr: '', truncated: false })).toContain('[stopped by the user]');
  });
});

describe('shellFor', () => {
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
  it('macOS: the login shell with -c', () => {
    expect(shellFor('ls', { platform: 'darwin', env: { SHELL: '/nonexistent' } })).toEqual({ file: '/bin/zsh', args: ['-c', 'ls'] });
  });
  it('Windows: Git Bash when present, 64-bit first', () => {
    expect(shellFor('ls', { platform: 'win32', env, isFile: () => true })).toEqual({ file: 'C:\\Program Files\\Git\\bin\\bash.exe', args: ['-c', 'ls'] });
    expect(shellFor('ls', { platform: 'win32', env, isFile: (p) => p.startsWith('C:\\Program Files (x86)') }).file).toBe('C:\\Program Files (x86)\\Git\\bin\\bash.exe');
  });
  it('Windows: Git Bash args are the command unquoted', () => {
    expect(shellFor('echo "a b"', { platform: 'win32', env, isFile: () => true }).args).toEqual(['-c', 'echo "a b"']);
  });
  it('Windows: cmd.exe with verbatim arguments otherwise', () => {
    expect(shellFor('dir', { platform: 'win32', env, isFile: () => false })).toEqual({ file: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/s', '/c', '"dir"'], windowsVerbatimArguments: true });
    expect(shellFor('dir', { platform: 'win32', env: {}, isFile: () => false }).file).toBe('cmd.exe');
  });
});

describe('startUserCommand on Windows', () => {
  it('does not detach, hides the window and ends the tree with taskkill', async () => {
    const { EventEmitter } = await import('node:events');
    const child = Object.assign(new EventEmitter(), { pid: 4321, stdout: null, stderr: null, kill: () => true });
    let opts: Record<string, unknown> = {};
    const r = startUserCommand('dir', {
      cwd: dir,
      platform: 'win32',
      isFile: () => false,
      timeoutMs: 20,
      killGraceMs: 10,
      spawn: (_cmd, _args, o) => {
        opts = o as Record<string, unknown>;
        return child as never;
      },
    });
    await new Promise((res) => setTimeout(res, 60));
    child.emit('close', null);
    expect((await r.done).outcome).toBe('timeout');
    expect(opts).toMatchObject({ detached: false, windowsHide: true, windowsVerbatimArguments: true });
  });
});

describe('startUserCommand with a newline on Windows', () => {
  it('finishes with an error and never spawns', async () => {
    let spawned = 0;
    const r = await startUserCommand('echo a\necho b', {
      cwd: dir,
      platform: 'win32',
      isFile: () => false,
      spawn: () => {
        spawned++;
        throw new Error('must not spawn');
      },
    }).done;
    expect(spawned).toBe(0);
    expect(r.outcome).toBe('error');
    expect(r.error).toMatch(/multi-line commands are not supported on windows/i);
  });
});
