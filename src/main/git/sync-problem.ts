// Why an exchange with GitHub failed, read from git's own words. git is asked in English (`LC_ALL=C`, git.ts).
import type { SyncProblem } from '../../shared/types';

// Asked first: a server that answers "denied to <user>" knows who is asking.
const PERMISSION = /permission to \S+ denied|permission denied to |repository not found|repository '[^']*' not found|returned error: 403|write access to repository not granted|protected branch hook declined.*permission|saml sso/i;
const SIGN_IN = /could not read (username|password)|authentication failed|invalid username or (password|token)|password authentication (is not supported|was removed)|support for password authentication was removed|terminal prompts disabled|returned error: 401|permission denied \((publickey|password|keyboard-interactive)/i;
const OFFLINE = /could not resolve (host|hostname|proxy)|failed to connect to|couldn't connect to|connection (timed out|refused|reset|closed by)|operation timed out|network is (unreachable|down)|no route to host|ssl_error_syscall|ssl_connect|empty reply from server|recv failure|send failure|remote end hung up unexpectedly|temporary failure in name resolution|returned error: 5\d\d|^timeout$/im;

export function classifyGitFailure(output: string | null | undefined): SyncProblem {
  const text = output ?? '';
  if (PERMISSION.test(text)) return 'permission';
  if (SIGN_IN.test(text)) return 'signIn';
  if (OFFLINE.test(text)) return 'offline';
  return 'other';
}
