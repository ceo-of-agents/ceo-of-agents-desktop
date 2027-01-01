// A computer with no name and email set in Git cannot commit. The app then gives the org's own repository a fixed identity of its
// own (`config --local` only, never the global file), and takes it away once the person sets one. Never throws.
import fs from 'node:fs';
import path from 'node:path';
import { run, type Runner } from '../system/exec';

export const LOCAL_NAME = 'CEO of Agents';
/** `.invalid` is a reserved domain: the address belongs to nobody and can receive nothing. */
export const LOCAL_EMAIL = 'owner@ceo-of-agents.invalid';

interface Value {
  scope: string;
  /** Ours: in the repository's config, and equal to our constant. */
  ours: boolean;
}

interface Key {
  key: 'user.name' | 'user.email';
  fixed: string;
  values: Value[];
  /** Git has another source for it (the EMAIL variable, which `user.useConfigOnly` turns off): nothing to write. */
  fromEnv: boolean;
}

type Git = (...args: string[]) => ReturnType<Runner>;

// No hook of the repository's runs for these calls.
const gitIn = (folder: string, runner: Runner): Git => (...args) => runner('git', ['-c', 'core.fsmonitor=false', '-C', folder, ...args], { timeoutMs: 15_000 });

/** The non-empty values of `user.name` and `user.email` as git resolves them in the folder; null when git could not say. */
// GIT_AUTHOR_*, GIT_COMMITTER_*, author.* and committer.* always beat user.*, so they need no handling here.
async function readIdentity(git: Git): Promise<Key[] | null> {
  const keys: Key[] = [];
  for (const [key, fixed] of [['user.name', LOCAL_NAME], ['user.email', LOCAL_EMAIL]] as const) {
    const r = await git('config', '--show-scope', '-z', '--get-all', key);
    if (r.error || (r.code !== 0 && r.code !== 1)) return null;
    // `scope NUL value NUL`, once per value; exit 1 is "no value".
    const parts = r.stdout.split('\0');
    const values: Value[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (parts[i + 1].trim()) values.push({ scope: parts[i], ours: parts[i] === 'local' && parts[i + 1] === fixed });
    }
    let fromEnv = false;
    if (key === 'user.email' && process.env.EMAIL?.trim()) {
      const only = await git('config', '--type=bool', '--get', 'user.useConfigOnly');
      if (only.error || (only.code !== 0 && only.code !== 1)) return null;
      fromEnv = only.stdout.trim() !== 'true';
    }
    keys.push({ key, fixed, values, fromEnv });
  }
  return keys;
}

/** Fills what is missing in the hq's own repository, and drops our value once the person has one outside it. */
export async function ensureIdentity(hq: string, runner: Runner = run): Promise<void> {
  try {
    const git = gitIn(hq, runner);
    const top = await git('rev-parse', '--show-toplevel');
    if (top.code !== 0 || !top.stdout.trim()) return;
    // Only a repository of its own: a folder inside a bigger one is left alone.
    if (fs.realpathSync.native(top.stdout.trim()) !== fs.realpathSync.native(hq)) return;
    const keys = await readIdentity(git);
    if (!keys) return;
    for (const { key, fixed, values, fromEnv } of keys) {
      const ours = values.some((v) => v.ours);
      const theirs = values.filter((v) => !v.ours);
      if (ours) {
        // Ours would hide an identity set elsewhere. By value pattern: `--fixed-value` needs git 2.30.
        if (theirs.some((v) => v.scope !== 'local' && v.scope !== 'worktree')) await git('config', '--local', '--unset-all', key, `^${fixed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
      } else if (!theirs.length && !fromEnv) {
        await git('config', '--local', key, fixed);
      }
    }
  } catch (e) {
    console.error('could not check the git identity', e);
  }
}

/** For a folder about to become an org: when git has no full identity there, makes it a repository and gives it ours. */
export async function prepareIdentity(folder: string, runner: Runner = run): Promise<void> {
  try {
    const git = gitIn(folder, runner);
    const keys = await readIdentity(git);
    if (!keys) return;
    const ownRepo = fs.existsSync(path.join(folder, '.git'));
    // With no repository of its own, local and worktree values belong to an outer one and are gone after `git init`.
    const stays = (v: Value) => ownRepo || (v.scope !== 'local' && v.scope !== 'worktree');
    if (keys.every((k) => k.values.some(stays) || k.fromEnv)) return;
    if (!ownRepo) {
      const init = await git('init', '--quiet');
      if (init.code !== 0 || init.error) return;
    }
    // Reads again inside the repository, so an `includeIf "gitdir:"` identity counts.
    await ensureIdentity(folder, runner);
  } catch (e) {
    console.error('could not prepare the git identity', e);
  }
}
