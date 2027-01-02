// A local origin for the tests that need real git: main, with the tag v1.0.0 behind its head (a merged side branch in
// between), and the tag v2.0.0 on a branch that was never merged.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface TagOrigin {
  env: NodeJS.ProcessEnv;
  /** A new clone of the origin, checked out at `tag`, through a file:// URL so that --depth works. */
  clone: (tag: string, options?: string[]) => string;
  remove: () => void;
}

export function makeTagOrigin(): TagOrigin {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-tags-'));
  const repo = path.join(root, 'origin');
  const who = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.org' };
  // No settings of this computer (signing, hooks, default branch).
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...who };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env, stdio: 'pipe' });
  const commit = (message: string) => git('commit', '--quiet', '--allow-empty', '-m', message);
  fs.mkdirSync(repo);
  git('init', '--quiet');
  git('symbolic-ref', 'HEAD', 'refs/heads/main');
  commit('first');
  commit('released');
  git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
  git('checkout', '--quiet', '-b', 'side');
  commit('side work');
  git('checkout', '--quiet', 'main');
  commit('later');
  git('merge', '--quiet', '--no-ff', '-m', 'merge', 'side');
  git('checkout', '--quiet', '-b', 'unmerged');
  commit('never merged');
  git('tag', 'v2.0.0');
  git('checkout', '--quiet', 'main');
  let clones = 0;
  return {
    env,
    clone: (tag, options = []) => {
      const dir = path.join(root, `clone-${++clones}`);
      execFileSync('git', ['clone', '--quiet', '--branch', tag, ...options, pathToFileURL(repo).href, dir], { env, stdio: 'pipe' });
      return dir;
    },
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
