import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureIdentity, LOCAL_EMAIL, LOCAL_NAME, prepareIdentity } from '../../src/main/git/identity';
import { run, type Runner } from '../../src/main/system/exec';

let root: string;
let hq: string;
let global: string;

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commit = (cwd: string) => git(cwd, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x');
const author = (cwd: string) => git(cwd, 'log', '-1', '--format=%an <%ae>|%cn <%ce>').trim();
const who = (name: string, email: string) => `${name} <${email}>|${name} <${email}>`;
const local = (key: string, cwd = hq) => {
  try {
    return git(cwd, 'config', '--local', key).trim();
  } catch {
    return null;
  }
};
const setGlobal = (text: string) => fs.writeFileSync(global, `[user]\n\tuseConfigOnly = true\n${text}`);
const ANN = '\tname = Ann\n\temail = ann@example.com\n';
/** A path as git config wants it (no backslash escapes on Windows). */
const slashed = (p: string) => p.replace(/\\/g, '/');

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-ident-')));
  global = path.join(root, 'gitconfig');
  vi.stubEnv('GIT_CONFIG_GLOBAL', global);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('EMAIL', '');
  for (const v of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) vi.stubEnv(v, undefined);
  setGlobal('');
  hq = path.join(root, 'my new org');
  fs.mkdirSync(hq);
  git(hq, 'init', '-q');
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('ensureIdentity', () => {
  it('lets a computer with no identity commit, without touching the global file', async () => {
    const before = fs.readFileSync(global);
    expect(() => commit(hq)).toThrow(/Please tell me who you are|auto-detection is disabled/);
    await ensureIdentity(hq);
    await ensureIdentity(hq);
    commit(hq);
    expect(author(hq)).toBe(who(LOCAL_NAME, LOCAL_EMAIL));
    expect(git(hq, 'config', '--local', '--get-all', 'user.name').trim()).toBe(LOCAL_NAME);
    expect(fs.readFileSync(global)).toEqual(before);
  });

  it('never overrides a global identity', async () => {
    setGlobal(ANN);
    await ensureIdentity(hq);
    expect(local('user.name')).toBeNull();
    expect(local('user.email')).toBeNull();
  });

  it.each([
    ['name', '\tname = Ann\n', who('Ann', LOCAL_EMAIL)],
    ['email', '\temail = ann@example.com\n', who(LOCAL_NAME, 'ann@example.com')],
    ['email, the name being empty', '\tname = ""\n\temail = ann@example.com\n', who(LOCAL_NAME, 'ann@example.com')],
  ])('fills only what is missing when there is only a global %s', async (_has, text, expected) => {
    setGlobal(text);
    await ensureIdentity(hq);
    commit(hq);
    expect(author(hq)).toBe(expected);
  });

  it("keeps the person's local identity", async () => {
    setGlobal(ANN);
    git(hq, 'config', 'user.name', 'Bea');
    git(hq, 'config', 'user.email', 'bea@example.com');
    await ensureIdentity(hq);
    commit(hq);
    expect(author(hq)).toBe(who('Bea', 'bea@example.com'));
  });

  it('drops its own values once the person sets a global identity', async () => {
    await ensureIdentity(hq);
    setGlobal(ANN);
    await ensureIdentity(hq);
    expect(local('user.name')).toBeNull();
    expect(local('user.email')).toBeNull();
    commit(hq);
    expect(author(hq)).toBe(who('Ann', 'ann@example.com'));
  });

  it('counts an includeIf gitdir identity', async () => {
    const extra = path.join(root, 'extra');
    fs.writeFileSync(extra, `[user]\n${ANN}`);
    setGlobal(`[includeIf "gitdir:${slashed(hq)}/"]\n\tpath = ${slashed(extra)}\n`);
    await ensureIdentity(hq);
    expect(local('user.name')).toBeNull();
    expect(local('user.email')).toBeNull();
  });

  it('writes no email when git takes EMAIL', async () => {
    fs.writeFileSync(global, '');
    vi.stubEnv('EMAIL', 'env@example.com');
    await ensureIdentity(hq);
    expect(local('user.name')).toBe(LOCAL_NAME);
    expect(local('user.email')).toBeNull();
    commit(hq);
    expect(author(hq)).toBe(who(LOCAL_NAME, 'env@example.com'));
  });

  it('writes its email when user.useConfigOnly makes git ignore EMAIL', async () => {
    vi.stubEnv('EMAIL', 'env@example.com');
    await ensureIdentity(hq);
    expect(local('user.email')).toBe(LOCAL_EMAIL);
    commit(hq);
    expect(author(hq)).toBe(who(LOCAL_NAME, LOCAL_EMAIL));
  });

  it('leaves a folder inside a bigger repository alone', async () => {
    const inner = path.join(hq, 'inner');
    fs.mkdirSync(inner);
    await ensureIdentity(inner);
    expect(local('user.name')).toBeNull();
  });

  it('changes nothing when git cannot answer', async () => {
    const config = path.join(hq, '.git', 'config');
    const before = fs.readFileSync(config);
    const broken: Runner = (cmd, args, opts) => (args.includes('user.email') ? Promise.resolve({ code: 128, stdout: '', stderr: 'bad', error: null }) : run(cmd, args, opts));
    await ensureIdentity(hq, broken);
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await ensureIdentity(hq, () => Promise.reject(new Error('boom')));
    await ensureIdentity(path.join(root, 'nope'));
    expect(fs.readFileSync(config)).toEqual(before);
    vi.restoreAllMocks();
  });

  it('works in a linked worktree', async () => {
    git(hq, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first');
    const tree = path.join(root, 'linked tree');
    git(hq, 'worktree', 'add', '-q', '-b', 'linked', tree);
    await expect(ensureIdentity(tree)).resolves.toBeUndefined();
    commit(tree);
    expect(author(tree)).toBe(who(LOCAL_NAME, LOCAL_EMAIL));
  });
});

describe('prepareIdentity', () => {
  let folder: string;
  beforeEach(() => {
    folder = path.join(root, 'next org');
    fs.mkdirSync(folder);
  });

  it('makes a repository with an identity when there is none', async () => {
    await prepareIdentity(folder);
    commit(folder);
    expect(author(folder)).toBe(who(LOCAL_NAME, LOCAL_EMAIL));
  });

  it("does not count an outer repository's local identity", async () => {
    git(hq, 'config', 'user.name', 'Bea');
    git(hq, 'config', 'user.email', 'bea@example.com');
    const inner = path.join(hq, 'inner');
    fs.mkdirSync(inner);
    await prepareIdentity(inner);
    commit(inner);
    expect(author(inner)).toBe(who(LOCAL_NAME, LOCAL_EMAIL));
  });

  it('does nothing when the identity resolves', async () => {
    setGlobal(ANN);
    await prepareIdentity(folder);
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it('writes nothing when an includeIf identity appears with the repository', async () => {
    const extra = path.join(root, 'extra');
    fs.writeFileSync(extra, `[user]\n${ANN}`);
    setGlobal(`[includeIf "gitdir:${slashed(folder)}/"]\n\tpath = ${slashed(extra)}\n`);
    await prepareIdentity(folder);
    expect(local('user.name', folder)).toBeNull();
    commit(folder);
    expect(author(folder)).toBe(who('Ann', 'ann@example.com'));
  });
});
