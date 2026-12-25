// The org's repository on GitHub: which one the hq's remotes name, who can read it, and whether something was not sent.
// Nothing here reaches the network: git is a fake, or real git asked about its own settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { githubRepository, unsynced, visibilityOf } from '../../src/main/scheduled/org-repo';
import { run, type Runner, type RunResult } from '../../src/main/system/exec';

const ready = { state: 'ready', repository: 'https://github.com/example/notes', name: 'example/notes' };

describe('the repository the remotes name', () => {
  it.each([
    'https://github.com/example/notes',
    'https://github.com/example/notes.git',
    'https://github.com/example/notes/',
    'https://ada:token@github.com/example/notes.git',
    'https://GitHub.com/example/notes',
    'ssh://git@github.com/example/notes.git',
    'git@github.com:example/notes.git',
    'github.com:example/notes',
  ])('reads %s', (url) => {
    expect(githubRepository([url])).toEqual(ready);
  });

  it.each([
    'https://github.com.example.com/example/notes',
    'https://example.com/github.com/example/notes',
    'https://gitlab.example.com/example/notes.git',
    'git@github.com.example.com:example/notes',
    'git@github-work:example/notes',
    'ssh://git@ssh.github.com:443/example/notes.git',
    '/srv/github.com/example/notes',
    'https://github.com/example',
    'https://github.com/example/notes/tree/main',
    'https://github.com/example/%2e%2e',
    'https://github.com/example/notes?x=1',
  ])('does not count %s', (url) => {
    expect(githubRepository([url])).toEqual({ state: 'notOnGithub' });
  });

  it('is one when the same is named twice, whatever its case, and beside a remote elsewhere', () => {
    expect(githubRepository(['git@github.com:example/notes.git', 'https://github.com/Example/Notes', 'https://gitlab.example.com/example/notes'])).toEqual(ready);
  });

  it('is several with two', () => {
    expect(githubRepository(['git@github.com:example/notes.git', 'https://github.com/someone/notes'])).toEqual({ state: 'several' });
  });

  it('is none with no remote', () => {
    expect(githubRepository([])).toEqual({ state: 'notOnGithub' });
  });
});

const answering = (result: Partial<RunResult>) => vi.fn<Runner>(() => Promise.resolve({ code: 0, stdout: '', stderr: '', error: null, ...result }));

describe('who can read it', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each<[string, Partial<RunResult>, string]>([
    ['git reads it', {}, 'public'],
    ['a name is asked for', { code: 128, stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" }, 'private'],
    ['the sign-in fails', { code: 128, stderr: 'fatal: Authentication failed' }, 'private'],
    ['it is not found', { code: 128, stderr: 'remote: Repository not found.' }, 'private'],
    ['there is no network', { code: 128, stderr: 'fatal: unable to access: Could not resolve host: github.com' }, 'unknown'],
    ['it takes too long', { code: null, error: 'timeout' }, 'unknown'],
    ['there is no git', { code: null, error: 'spawn git ENOENT' }, 'unknown'],
  ])('when %s', async (_name, result, expected) => {
    expect(await visibilityOf('example/notes', answering(result))).toBe(expected);
  });

  it('asks with no credentials and in an empty home, which it removes', async () => {
    for (const [k, v] of Object.entries({ GIT_DIR: '/somewhere', GIT_CONFIG_GLOBAL: '/somewhere', GIT_ASKPASS: '/bin/echo', SSH_ASKPASS: '/bin/echo', GIT_CONFIG_COUNT: '1' })) vi.stubEnv(k, v);
    const runner = answering({});
    await visibilityOf('example/notes', runner);
    const [cmd, args, opts] = runner.mock.calls[0];
    expect(cmd).toBe('git');
    expect(args).toEqual(['-c', 'credential.helper=', '-c', 'core.askPass=', 'ls-remote', '--quiet', 'https://github.com/example/notes.git', 'HEAD']);
    const home = opts!.cwd!;
    expect(home.startsWith(fs.realpathSync(os.tmpdir()))).toBe(true);
    expect(opts!.env).toMatchObject({ HOME: home, XDG_CONFIG_HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', LC_ALL: 'C' });
    expect(Object.keys(opts!.env!).filter((k) => k.startsWith('GIT_')).sort()).toEqual(['GIT_ASKPASS', 'GIT_CEILING_DIRECTORIES', 'GIT_CONFIG_NOSYSTEM', 'GIT_TERMINAL_PROMPT']);
    expect(opts!.timeoutMs).toBe(8000);
    expect(fs.existsSync(home)).toBe(false);
  });

  it('leaves real git with none of the settings of the user', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-home-'));
    fs.writeFileSync(path.join(home, '.gitconfig'), '[url "git@example.com:"]\n\tinsteadOf = https://github.com/\n');
    vi.stubEnv('HOME', home);
    let listed = '';
    // Git's own list of what it would use, in place of the question to GitHub.
    await visibilityOf('example/notes', async (cmd, args, opts) => {
      listed = (await run(cmd, [...args.slice(0, 4), 'config', '--list', '--show-origin'], opts)).stdout;
      return { code: 0, stdout: '', stderr: '', error: null };
    });
    expect(listed).toContain('credential.helper=');
    expect(listed).not.toContain('insteadof');
    expect(listed.split('\n').filter(Boolean).every((l) => l.startsWith('command line:'))).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('asks nothing about a name that is not one', async () => {
    const runner = answering({});
    expect(await visibilityOf('example/notes/../x', runner)).toBe('unknown');
    expect(runner).not.toHaveBeenCalled();
  });
});

describe('what was not sent', () => {
  const head = '# branch.oid abc\n# branch.head main\n';
  const tracked = `${head}# branch.upstream origin/main\n`;

  it.each<[string, Partial<RunResult>, boolean | null]>([
    ['all is sent', { stdout: `${tracked}# branch.ab +0 -3\n` }, false],
    ['a commit is ahead', { stdout: `${tracked}# branch.ab +1 -0\n` }, true],
    ['a file is changed', { stdout: `${tracked}# branch.ab +0 -0\n1 .M N... 100644 100644 100644 a b notes.md\n` }, true],
    ['a file is new', { stdout: `${tracked}# branch.ab +0 -0\n? new.md\n` }, true],
    ['there is no upstream', { stdout: head }, true],
    ['the upstream is gone', { stdout: tracked }, true],
    ['it is not a repository', { code: 128, stderr: 'fatal: not a git repository' }, null],
    ['git takes too long', { code: null, error: 'timeout' }, null],
  ])('when %s', async (_name, result, expected) => {
    expect(await unsynced('/hq', answering(result))).toBe(expected);
  });
});
