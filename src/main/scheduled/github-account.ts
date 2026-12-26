// The GitHub account this computer is set up with for the org's repository, shown where that repository is connected. Read
// from local settings only: no network, and no password or token is asked for or shown. What is read is never kept, logged
// or put in an error; anything not certain is null.
import { childEnv, run, type Runner } from '../system/exec';

const TIMEOUT_MS = 5000;
/** A GitHub name: letters, digits and single hyphens not at the ends, up to 39. */
const NAME = /^(?=.{1,39}$)[a-z0-9]+(?:-[a-z0-9]+)*$/i;
/** Names that stand in for a token. */
const TECHNICAL = ['git', 'oauth2', 'x-access-token', 'x-oauth-basic'];
/** GitHub's command line tool set as git's credential helper: `!<path>gh auth git-credential`, the path quoted or not. */
const GH_HELPER = /^!\s*(?:'(?:[^']*[/\\])?gh(?:\.exe)?'|"(?:[^"]*[/\\])?gh(?:\.exe)?"|(?:[^\s'"]*[/\\])?gh(?:\.exe)?)\s+auth\s+git-credential$/i;
const HOST = 'github.com';

export function githubName(value: string): string | null {
  return NAME.test(value) && !TECHNICAL.includes(value.toLowerCase()) ? value : null;
}

/**
 * An https address on github.com, with the name in it when it has one. Null when nothing may be read for it: another kind
 * of address, another host, a password in it, or a user part that is not a name.
 */
export function syncAddress(address: string): { url: string; user: string | null } | null {
  const parts = /^https:\/\/(?:([^/?#]*)@)?([^/?#@]*)([/?#].*)?$/i.exec(address);
  if (!parts) return null;
  const [, userPart, host] = parts;
  if (!/^github\.com(?::443)?$/i.test(host)) return null;
  if (userPart === undefined) return { url: address, user: null };
  // A colon is a password, even an empty one.
  const user = userPart.includes(':') ? null : githubName(userPart);
  return user === null ? null : { url: address, user };
}

/** How closely a `credential.<pattern>` matches: the length of the host and of the path it names. */
type Rank = readonly [number, number];
const ANY: Rank = [0, 0];

const segments = (path: string) => path.split('/').filter(Boolean);

/** Null: the pattern is not for this address. 'unsure': it cannot be told. */
function rankOf(pattern: string, address: URL): Rank | null | 'unsure' {
  // Without a scheme git compares the parts as written.
  if (!pattern.includes('://')) {
    if (pattern === HOST || pattern === `${HOST}/`) return ANY;
    return pattern.includes(HOST) || pattern.includes('*') ? 'unsure' : null;
  }
  const parts = /^([a-z][a-z0-9+.-]*):\/\/(?:([^/?#]*)@)?([^/?#@]*)([^?#]*)$/i.exec(pattern);
  if (!parts) return 'unsure';
  const [, scheme, user, authority, path] = parts;
  // The address has no user when this is asked.
  if (scheme.toLowerCase() !== 'https' || user !== undefined) return null;
  const [, host, port = '443'] = /^(.*?)(?::(\d+))?$/.exec(authority.toLowerCase()) ?? [];
  if (!host) return 'unsure';
  const labels = host.split('.');
  const own = address.hostname.split('.');
  if (port !== '443' || labels.length !== own.length || !labels.every((l, i) => l === '*' || l === own[i])) return null;
  const wanted = segments(path);
  const has = segments(address.pathname);
  if (!wanted.every((s, i) => s === has[i])) return null;
  return [host.replaceAll('*', '').length, wanted.join('/').length + 1];
}

/**
 * The credential helpers git would use for an address, from `git config --null --get-regexp` of every helper, in the order
 * git reads them: an empty value clears the list, and an entry less specific than one already read is passed over, as git
 * does. Null when it cannot be told.
 */
export function helpersInForce(listed: string, address: string): string[] | null {
  const url = new URL(address);
  let best = ANY;
  let helpers: string[] = [];
  for (const entry of listed.split('\0').filter(Boolean)) {
    const end = entry.indexOf('\n');
    const key = end < 0 ? entry : entry.slice(0, end);
    const value = end < 0 ? '' : entry.slice(end + 1);
    const pattern = /^credential\.(?:(.*)\.)?helper$/s.exec(key);
    if (!pattern) continue;
    const rank = pattern[1] === undefined ? ANY : rankOf(pattern[1], url);
    if (rank === 'unsure') return null;
    if (rank === null || (rank[0] - best[0] || rank[1] - best[1]) < 0) continue;
    best = rank;
    if (value) helpers.push(value);
    else helpers = [];
  }
  return helpers;
}

/** The GitHub name for the hq's repository, as this computer is set up; null when it is not known. */
export async function githubAccountOf(hq: string, runner: Runner = run, env: NodeJS.ProcessEnv = childEnv()): Promise<string | null> {
  const options = { env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeoutMs: TIMEOUT_MS };
  /** The output without its last line end; '' for "none" (exit 1), null when the command failed. */
  const ask = async (cmd: string, args: string[], extra: NodeJS.ProcessEnv = {}): Promise<string | null> => {
    const r = await runner(cmd, args, { ...options, env: { ...options.env, ...extra } });
    if (r.error || (r.code !== 0 && r.code !== 1)) return null;
    return r.code === 0 ? r.stdout.replace(/\r?\n$/, '') : '';
  };
  const git = (...args: string[]) => ask('git', ['-C', hq, ...args]);

  try {
    // The address the org syncs with: the current branch's remote, else origin, else the only one.
    const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD');
    if (branch === null) return null;
    const upstream = branch ? await git('config', '--get', `branch.${branch}.remote`) : '';
    const listed = await git('remote');
    if (upstream === null || !listed) return null;
    const remotes = listed.split(/\r?\n/).filter(Boolean);
    // A branch that follows one of this repository's own has `.`: no remote.
    const followed = upstream === '.' ? '' : upstream;
    const remote = followed || (remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : '');
    if (!remotes.includes(remote)) return null;
    // get-url applies insteadOf.
    const url = await git('remote', 'get-url', '--', remote);
    const address = url ? syncAddress(url) : null;
    if (!address) return null;
    if (address.user) return address.user;

    for (const where of [address.url, `https://${HOST}`]) {
      const r = await runner('git', ['-C', hq, 'config', '--get-urlmatch', 'credential.username', where], options);
      if (r.error || (r.code !== 0 && r.code !== 1)) return null;
      // Set, even to nothing: that is the name git would send.
      if (r.code === 0) return githubName(r.stdout.replace(/\r?\n$/, ''));
    }

    const helpers = await git('config', '--null', '--get-regexp', '^credential\\.(.*\\.)?helper$');
    if (helpers === null) return null;
    const inForce = helpersInForce(helpers, address.url);
    if (inForce?.length !== 1 || !GH_HELPER.test(inForce[0])) return null;
    // With a token in the environment git signs in with that, whoever is active in the tool.
    if (Object.entries(env).some(([key, value]) => /^(GH|GITHUB)_TOKEN$/i.test(key) && value)) return null;
    // Reads the tool's own settings; its notices and telemetry, which would use the network, are off.
    const user = await ask('gh', ['config', 'get', '-h', HOST, 'user'], { GH_TELEMETRY: 'false', GH_NO_UPDATE_NOTIFIER: '1' });
    return user ? githubName(user) : null;
  } catch {
    return null;
  }
}
