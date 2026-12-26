// The GitHub name this computer is set up with for the org's repository. Real git in temporary repositories with a home of
// their own and no system config, GitHub's tool a fake: nothing here reaches the network or reads the user's settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { githubAccountOf, githubName, helpersInForce, syncAddress } from '../../src/main/scheduled/github-account';
import { run, type Runner, type RunResult } from '../../src/main/system/exec';

const HTTPS = 'https://github.com/example/notes.git';
const GH = '!/opt/homebrew/bin/gh auth git-credential';

let tmp: string;
let hq: string;
let env: NodeJS.ProcessEnv;
let ghSays: RunResult;
let calls: [string, string[]][];

const result = (patch: Partial<RunResult> = {}): RunResult => ({ code: 0, stdout: '', stderr: '', error: null, ...patch });
const runner: Runner = (cmd, args, opts) => {
  calls.push([cmd, args]);
  return cmd === 'gh' ? Promise.resolve(ghSays) : run(cmd, args, opts);
};
const git = async (...args: string[]) => {
  const r = await run('git', ['-C', hq, ...args], { env });
  if (r.code !== 0) throw new Error(r.stderr);
};
const account = (more: NodeJS.ProcessEnv = {}) => githubAccountOf(hq, runner, { ...env, ...more });
const askedGh = () => calls.filter(([cmd]) => cmd === 'gh');

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-github-'));
  hq = path.join(tmp, 'hq');
  fs.mkdirSync(hq);
  env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|GH_|GITHUB_)/i.test(k)));
  Object.assign(env, { HOME: tmp, USERPROFILE: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_NOSYSTEM: '1' });
  calls = [];
  ghSays = result({ stdout: 'ada-example\n' });
  await git('init', '--quiet', '--initial-branch=main');
  await git('remote', 'add', 'origin', HTTPS);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('a name', () => {
  it.each(['a', 'ada-example', 'Ada9', 'a'.repeat(39)])('takes %s', (name) => expect(githubName(name)).toBe(name));
  it.each(['', '-ada', 'ada-', 'ada--x', 'a'.repeat(40), '0123456789abcdef0123456789abcdef01234567', 'ghp_abc123', 'ada.x', 'ada@x', 'git', 'OAuth2', 'x-access-token', 'X-OAuth-Basic'])('refuses %j', (name) =>
    expect(githubName(name)).toBeNull(),
  );
});

describe('the address', () => {
  it('has the user, or none', () => {
    expect(syncAddress('https://ada-example@github.com/example/notes')?.user).toBe('ada-example');
    expect(syncAddress('HTTPS://GitHub.com:443/example/notes')?.user).toBeNull();
  });
  it.each([
    'https://ada:secret@github.com/example/notes',
    'https://ada:@github.com/example/notes',
    'https://ghp_abc123@github.com/example/notes',
    'https://x-access-token@github.com/example/notes',
    'https://@github.com/example/notes',
    'http://github.com/example/notes',
    'ssh://git@github.com/example/notes',
    'git@github.com:example/notes',
    'github-work:example/notes',
    'https://github.com.example.com/example/notes',
    'https://github.com:8443/example/notes',
    'https://github.com\\@example.com/example/notes',
    '/srv/notes.git',
  ])('gives nothing for %s', (url) => expect(syncAddress(url)).toBeNull());
});

describe('the helpers in force', () => {
  const list = (...entries: [string, string][]) => helpersInForce(entries.map(([k, v]) => `${k}\n${v}\0`).join(''), HTTPS);
  const SPECIFIC = 'credential.https://github.com.helper';

  it('clears on an empty one, and adds otherwise', () => {
    expect(list(['credential.helper', 'store'], [SPECIFIC, ''], [SPECIFIC, GH])).toEqual([GH]);
    expect(list(['credential.helper', 'store'], [SPECIFIC, GH])).toEqual(['store', GH]);
  });
  it('passes over one less specific than one already read, as git does', () => {
    expect(list([SPECIFIC, GH], ['credential.helper', 'store'], ['credential.helper', ''])).toEqual([GH]);
  });
  it('leaves out other addresses', () => {
    expect(list(['credential.https://example.com.helper', 'a'], ['credential.http://github.com.helper', 'b'], ['credential.https://ada@github.com.helper', 'c'], ['credential.https://github.com/other.helper', 'd'])).toEqual([]);
  });
  it('cannot tell a pattern about github.com with no scheme and a path', () => {
    expect(list(['credential.github.com/example.helper', 'a'])).toBeNull();
  });
});

describe('the account', () => {
  const helpers = async (...values: string[]) => {
    for (const value of values) await git('config', '--global', '--add', 'credential.https://github.com.helper', value);
  };

  it('is the user in the address, and nothing else is asked', async () => {
    await git('remote', 'set-url', 'origin', 'https://ada-example@github.com/example/notes.git');
    expect(await account()).toBe('ada-example');
    expect(calls.some(([, args]) => args.includes('config') && args.includes('--get-urlmatch'))).toBe(false);
    expect(askedGh()).toEqual([]);
  });

  it.each(['https://ada:s3cretpart@github.com/example/notes', 'https://ghp_s3cretpart@github.com/example/notes', 'https://x-access-token@github.com/example/notes', 'https://0123456789abcdef0123456789abcdef01234567@github.com/example/notes'])(
    'is not known with %s, whatever else is set, and no part of it comes back',
    async (url) => {
      await git('remote', 'set-url', 'origin', url);
      await git('config', 'credential.username', 'ada-example');
      await helpers('', GH);
      const found = await account();
      expect(found).toBeNull();
      expect(JSON.stringify({ found })).not.toMatch(/s3cret|ghp_|x-access|0123456789/);
      expect(askedGh()).toEqual([]);
    },
  );

  it.each(['git@github.com:example/notes.git', 'ssh://git@github.com/example/notes.git', 'github-work:example/notes.git', 'https://gitlab.example.com/example/notes'])('is not known with %s, and nothing else is tried', async (url) => {
    await git('remote', 'set-url', 'origin', url);
    await git('config', 'credential.username', 'ada-example');
    expect(await account()).toBeNull();
    expect(calls.some(([, args]) => args.includes('--get-urlmatch') || args.includes('--get-regexp'))).toBe(false);
  });

  it('reads the address as git rewrites it', async () => {
    await git('config', '--global', 'url.git@github.com:.insteadOf', 'https://github.com/');
    await git('config', 'credential.username', 'ada-example');
    expect(await account()).toBeNull();
  });

  it("is the remote the branch follows, before origin", async () => {
    await git('remote', 'add', 'work', 'https://ada-work@github.com/example/notes.git');
    await git('config', 'branch.main.remote', 'work');
    expect(await account()).toBe('ada-work');
  });

  it('is the only remote when there is no origin, and none of two', async () => {
    await git('remote', 'rename', 'origin', 'one');
    await git('remote', 'set-url', 'one', 'https://ada-one@github.com/example/notes');
    expect(await account()).toBe('ada-one');
    await git('remote', 'add', 'two', HTTPS);
    expect(await account()).toBeNull();
  });

  it.each(['credential.username', 'credential.https://github.com.username', 'credential.https://github.com/example/notes.git.username'])('is the name in %s', async (key) => {
    await git('config', '--global', key, 'ada-example');
    expect(await account()).toBe('ada-example');
    expect(askedGh()).toEqual([]);
  });

  it('is not known when git has a name that is none, and the tool is not asked', async () => {
    await git('config', 'credential.username', 'ada@example.com');
    await helpers('', GH);
    expect(await account()).toBeNull();
    expect(askedGh()).toEqual([]);
  });

  it.each([GH, "!'/Program Files/GitHub CLI/gh.exe' auth git-credential", '!gh auth git-credential'])("is the account of GitHub's tool when git signs in with %s", async (helper) => {
    await git('config', '--global', 'credential.helper', 'store');
    await helpers('', helper);
    expect(await account()).toBe('ada-example');
  });

  it('asks exactly these, none of them over the network', async () => {
    await git('config', 'branch.main.remote', 'origin');
    await helpers('', GH);
    calls = [];
    const spy = vi.fn(runner);
    expect(await githubAccountOf(hq, spy, env)).toBe('ada-example');
    const C = ['-C', hq];
    expect(calls).toEqual([
      ['git', [...C, 'symbolic-ref', '--quiet', '--short', 'HEAD']],
      ['git', [...C, 'config', '--get', 'branch.main.remote']],
      ['git', [...C, 'remote']],
      ['git', [...C, 'remote', 'get-url', '--', 'origin']],
      ['git', [...C, 'config', '--get-urlmatch', 'credential.username', HTTPS]],
      ['git', [...C, 'config', '--get-urlmatch', 'credential.username', 'https://github.com']],
      ['git', [...C, 'config', '--null', '--get-regexp', '^credential\\.(.*\\.)?helper$']],
      ['gh', ['config', 'get', '-h', 'github.com', 'user']],
    ]);
    for (const [, , opts] of spy.mock.calls) expect(opts).toMatchObject({ timeoutMs: 5000, env: { GIT_TERMINAL_PROMPT: '0' } });
    expect(spy.mock.calls.at(-1)![2]!.env).toMatchObject({ GH_TELEMETRY: 'false', GH_NO_UPDATE_NOTIFIER: '1' });
  });

  it('does not ask the tool after another helper with no reset', async () => {
    await git('config', '--global', 'credential.helper', 'store');
    await helpers(GH);
    expect(await account()).toBeNull();
    expect(askedGh()).toEqual([]);
  });

  it('does not ask the tool with no helper, or one that only looks like it', async () => {
    expect(await account()).toBeNull();
    await helpers('', '!/usr/local/bin/notgh auth git-credential');
    expect(await account()).toBeNull();
    expect(askedGh()).toEqual([]);
  });

  it.each(['GH_TOKEN', 'GITHUB_TOKEN'])('does not ask the tool with %s set', async (name) => {
    await helpers('', GH);
    expect(await account({ [name]: 'anything' })).toBeNull();
    expect(askedGh()).toEqual([]);
  });

  it.each<[string, Partial<RunResult>]>([
    ['is missing', { code: null, error: 'spawn gh ENOENT' }],
    ['fails', { code: 1, stderr: 'no' }],
    ['is too slow', { code: null, error: 'timeout' }],
    ['answers something else', { stdout: 'not a name\n' }],
  ])('is not known when the tool %s', async (_what, patch) => {
    await helpers('', GH);
    ghSays = result(patch);
    expect(await account()).toBeNull();
  });

  it('never throws', async () => {
    await expect(githubAccountOf(hq, () => Promise.reject(new Error('gone')), env)).resolves.toBeNull();
    await expect(githubAccountOf(path.join(tmp, 'none'), runner, env)).resolves.toBeNull();
  });
});
