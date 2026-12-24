// The copy of the org's folder a trial reads, on throwaway repositories. All data is invented.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareOrgFolder } from '../../src/main/scheduled/trial-folder';

// Git starts many processes: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let tmp: string;
let hq: string;
let dest: string;

const git = (...args: string[]) => execFileSync('git', ['-C', hq, ...args], { encoding: 'utf8', input: '' });
const write = (name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(hq, name)), { recursive: true });
  fs.writeFileSync(path.join(hq, name), text);
};
const commit = () => {
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
};
const read = (name: string) => fs.readFileSync(path.join(dest, name), 'utf8');

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-trial-folder-'));
  // A name that a file address has to escape.
  hq = path.join(tmp, 'h q #1');
  dest = path.join(tmp, 'copy');
  // Never the user's own git settings.
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  for (const who of ['AUTHOR', 'COMMITTER']) {
    vi.stubEnv(`GIT_${who}_NAME`, 'Ada');
    vi.stubEnv(`GIT_${who}_EMAIL`, 'ada@example.com');
  }
  fs.mkdirSync(hq);
  git('init', '-q');
  write('.gitignore', 'secret.txt\n');
  write('company/state.md', 'first\n');
  commit();
});
afterEach(() => {
  vi.unstubAllEnvs();
  // Started processes may run with their cwd in tmp: Windows frees the folder a moment after they exit (EBUSY), so retry.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('prepareOrgFolder', () => {
  it('holds what is committed and nothing else, and leaves the source as it was', async () => {
    write('company/state.md', 'second\n');
    commit();
    write('company/state.md', 'not committed\n');
    write('untracked.md', 'x');
    write('secret.txt', 'x');
    write('staged.md', 'x');
    git('add', 'staged.md');
    const before = git('status', '--porcelain', '--ignored');
    expect(await prepareOrgFolder(hq, dest)).toBe(true);
    expect(fs.readdirSync(dest).sort()).toEqual(['.gitignore', 'company']);
    expect(read('company/state.md')).toBe('second\n');
    expect(git('status', '--porcelain', '--ignored')).toBe(before);
  });

  it('writes a committed symlink as a plain file', async () => {
    const blob = execFileSync('git', ['-C', hq, 'hash-object', '-w', '--stdin'], { encoding: 'utf8', input: '/etc/hosts' }).trim();
    git('update-index', '--add', '--cacheinfo', `120000,${blob},link`);
    git('commit', '-q', '-m', 'link');
    expect(await prepareOrgFolder(hq, dest)).toBe(true);
    expect(fs.lstatSync(path.join(dest, 'link')).isFile()).toBe(true);
    expect(read('link')).toBe('/etc/hosts');
  });

  it('runs no hook', async () => {
    const hooks = path.join(tmp, 'hooks');
    const mark = path.join(tmp, 'ran');
    fs.mkdirSync(hooks);
    fs.writeFileSync(path.join(hooks, 'post-checkout'), `#!/bin/sh\ntouch "${mark.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
    const config = path.join(tmp, 'gitconfig');
    fs.writeFileSync(config, `[core]\n\thooksPath = ${hooks.replace(/\\/g, '/')}\n`);
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    expect(await prepareOrgFolder(hq, dest)).toBe(true);
    expect(fs.existsSync(mark)).toBe(false);
  });

  it('takes an empty folder', async () => {
    fs.mkdirSync(dest);
    expect(await prepareOrgFolder(hq, dest)).toBe(true);
    expect(read('company/state.md')).toBe('first\n');
  });

  it('refuses a folder that holds something, and leaves it', async () => {
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'mine'), 'x');
    expect(await prepareOrgFolder(hq, dest)).toBe(false);
    expect(read('mine')).toBe('x');
  });

  it('refuses a place inside the source, and relative paths', async () => {
    expect(await prepareOrgFolder(hq, path.join(hq, 'copy'))).toBe(false);
    expect(await prepareOrgFolder(hq, hq)).toBe(false);
    expect(await prepareOrgFolder(hq, 'copy')).toBe(false);
    expect(fs.existsSync(path.join(hq, 'copy'))).toBe(false);
    expect(fs.existsSync(path.join(hq, 'company', 'state.md'))).toBe(true);
  });

  it('is false for a folder that is not a repository, and leaves nothing', async () => {
    const plain = path.join(tmp, 'plain');
    fs.mkdirSync(plain);
    vi.stubEnv('GIT_CEILING_DIRECTORIES', tmp);
    expect(await prepareOrgFolder(plain, dest)).toBe(false);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('is false when git fails or cannot start, and removes what was made', async () => {
    const failed = await prepareOrgFolder(hq, dest, {
      run: () => {
        fs.mkdirSync(dest);
        fs.writeFileSync(path.join(dest, 'half'), 'x');
        return Promise.resolve({ code: null, stdout: '', stderr: '', error: 'timeout' });
      },
    });
    expect(failed).toBe(false);
    expect(fs.existsSync(dest)).toBe(false);
    expect(await prepareOrgFolder(hq, dest, { run: () => Promise.reject(new Error('no git')) })).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('is false when a symlink is in the result', async () => {
    const linked = await prepareOrgFolder(hq, dest, {
      run: () => {
        fs.mkdirSync(path.join(dest, 'a'), { recursive: true });
        fs.symlinkSync('/etc/hosts', path.join(dest, 'a', 'link'));
        return Promise.resolve({ code: 0, stdout: '', stderr: '', error: null });
      },
    });
    expect(linked).toBe(false);
    expect(fs.existsSync(dest)).toBe(false);
  });
});
