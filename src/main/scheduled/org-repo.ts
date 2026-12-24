// The org's own GitHub repository, for a task that is given the whole org: which one it is (from the hq's remote addresses),
// whether anyone can read it, and whether the hq has changes GitHub may not have. What is not certain is said as such.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ScheduledOrgVisibility } from '../../shared/scheduled-plan';
import { childEnv, run, type Runner } from '../system/exec';
import { isRepositoryUrl } from './plan';

export type OrgRepo = { state: 'ready'; repository: string; name: string } | { state: 'notOnGithub' } | { state: 'several' } | { state: 'insideAnother' };

/** `[user@]host:path`, the form git takes beside addresses with a scheme. */
const SCP = /^(?:[^@/\\:]+@)?([^/\\:]+):(?!\/\/)(.+)$/;
const SCHEMES = ['https:', 'http:', 'ssh:', 'git:'];

/** `owner/repo` of an address on github.com itself; null for any other. */
function nameOnGithub(address: string): string | null {
  const text = address.trim();
  let host: string;
  let where: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (!SCHEMES.includes(url.protocol) || url.search || url.hash) return null;
    [host, where] = [url.hostname, url.pathname];
  } else {
    const scp = SCP.exec(text);
    if (!scp) return null;
    [, host, where] = scp;
  }
  if (host.toLowerCase() !== 'github.com') return null;
  const parts = where.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
  return parts.length === 2 && parts.every(Boolean) ? parts.join('/') : null;
}

/** The one repository on github.com among the hq's remote addresses (names compared ignoring case). */
export function githubRepository(urls: readonly string[]): OrgRepo {
  const names = new Map<string, string>();
  for (const url of urls) {
    const name = nameOnGithub(url);
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  if (names.size > 1) return { state: 'several' };
  const [name] = names.values();
  const repository = `https://github.com/${name}`;
  return name && isRepositoryUrl(repository) ? { state: 'ready', repository, name } : { state: 'notOnGithub' };
}

const VISIBILITY_TIMEOUT_MS = 8000;
/** What GitHub answers to someone with no credentials about a repository they cannot read. */
const CLOSED = /could not read Username|Authentication failed|Repository not found/i;

/**
 * An environment in which git has none of the user's credentials and settings: an empty home (no global config, no .netrc,
 * no address rewriting), no system config, no GIT_* of the app's own, nothing to ask a password with.
 */
function anonymousEnv(home: string): NodeJS.ProcessEnv {
  const env = childEnv();
  const replaced = ['HOME', 'XDG_CONFIG_HOME', 'USERPROFILE', 'SSH_ASKPASS', 'LC_ALL'];
  // Windows takes a name in any case.
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key) || replaced.includes(key.toUpperCase())) delete env[key];
  return {
    ...env,
    HOME: home,
    XDG_CONFIG_HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: path.dirname(home),
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    LC_ALL: 'C',
  };
}

/** Whether anyone can read `owner/repo` on GitHub, asked with no credentials. Offline, no git, or anything else: unknown. */
export async function visibilityOf(name: string, runner: Runner = run): Promise<ScheduledOrgVisibility> {
  const address = `https://github.com/${name}`;
  if (!isRepositoryUrl(address)) return 'unknown';
  let dir: string | undefined;
  try {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-visibility-')));
    const r = await runner('git', ['-c', 'credential.helper=', '-c', 'core.askPass=', 'ls-remote', '--quiet', `${address}.git`, 'HEAD'], { cwd: dir, env: anonymousEnv(dir), timeoutMs: VISIBILITY_TIMEOUT_MS });
    if (r.error) return 'unknown';
    if (r.code === 0) return 'public';
    return CLOSED.test(r.stderr) ? 'private' : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether the hq is a folder inside a larger repository; null when the top of its repository cannot be told. */
export async function insideAnother(hq: string, runner: Runner = run): Promise<boolean | null> {
  try {
    const r = await runner('git', ['-C', hq, 'rev-parse', '--show-toplevel'], { timeoutMs: 15_000 });
    const top = r.stdout.replace(/\r?\n$/, '');
    if (r.code !== 0 || r.error || !top) return null;
    return fs.realpathSync.native(top) !== fs.realpathSync.native(hq);
  } catch {
    return null;
  }
}

/** Whether the hq has changes, commits not sent or no upstream; null when it cannot be told. */
export async function unsynced(hq: string, runner: Runner = run): Promise<boolean | null> {
  try {
    const r = await runner('git', ['--no-optional-locks', '-C', hq, 'status', '--porcelain=v2', '--branch', '--untracked-files=normal'], { timeoutMs: 15_000 });
    if (r.code !== 0 || r.error) return null;
    const lines = r.stdout.split('\n').filter(Boolean);
    if (lines.some((l) => !l.startsWith('#'))) return true;
    // No upstream, or one that is gone, has no count.
    const ahead = lines.map((l) => /^# branch\.ab \+(\d+) -\d+/.exec(l)).find((m) => m !== null)?.[1];
    return ahead === undefined || Number(ahead) > 0;
  } catch {
    return null;
  }
}
