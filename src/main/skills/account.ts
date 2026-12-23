// The account line of the Skills view: who the personal area belongs to. Source: `claude auth status` (JSON), read for `authMethod`,
// `email`, `orgName` and `loggedIn` only; credentials are never read, `orgId` and any other id are never kept. The line shows only
// for a claude.ai sign-in; any other state is a reason code the view turns into a plain sentence (`skills.account.*` strings).
import path from 'node:path';
import { own } from '../../shared/own';
import type { SkillsAccount } from '../../shared/skills-api';
import { run as defaultRun, type Runner } from '../system/exec';
import { userConfigDir } from '../hq/user-agent';
import { readRegularFile } from './safe-fs';


const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max = 300): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined);

/** True when the user's settings turn the account skill sync off (`syncClaudeAiSkills: false`). Only that one key is read. */
export function skillSyncOff(configDir: string = userConfigDir()): boolean {
  const r = readRegularFile(path.join(configDir, 'settings.json'), 1024 * 1024);
  if (!r || r.truncated) return false;
  try {
    return own(obj(JSON.parse(r.bytes.toString('utf8'))), 'syncClaudeAiSkills') === false;
  } catch {
    return false;
  }
}

/** Pure: the account for the output of `claude auth status` and the sync switch. */
export function parseAccountStatus(stdout: string, syncOff: boolean): SkillsAccount {
  let doc: unknown;
  try {
    doc = JSON.parse(stdout);
  } catch {
    return { ok: false, reason: 'command-failed' };
  }
  const o = obj(doc);
  const method = text(own(o, 'authMethod'), 40);
  const loggedIn = own(o, 'loggedIn');
  if (method === undefined) return { ok: false, reason: loggedIn === false ? 'not-signed-in' : 'command-failed' };
  switch (method) {
    case 'none':
      return { ok: false, reason: 'not-signed-in' };
    case 'api_key':
    case 'api_key_helper':
      return { ok: false, reason: 'api-key' };
    case 'oauth_token':
      return { ok: false, reason: 'oauth-token' };
    case 'third_party':
      return { ok: false, reason: 'third-party' };
    case 'claude.ai': {
      if (loggedIn === false) return { ok: false, reason: 'not-signed-in' };
      if (syncOff) return { ok: false, reason: 'sync-off' };
      const email = text(own(o, 'email'));
      if (!email) return { ok: false, reason: 'command-failed' };
      const orgName = text(own(o, 'orgName'));
      return orgName ? { ok: true, email, orgName } : { ok: true, email };
    }
    default:
      return { ok: false, reason: 'command-failed' };
  }
}

/** Runs `claude auth status --json` and returns the account line data or a reason. Never throws, never stores anything. */
export async function getSkillsAccount(opts: { claudePath: string; run?: Runner; configDir?: string }): Promise<SkillsAccount> {
  try {
    const r = await (opts.run ?? defaultRun)(opts.claudePath, ['auth', 'status', '--json'], { timeoutMs: 20000 });
    if (r.error && r.stdout.trim() === '') return { ok: false, reason: 'command-failed' };
    return parseAccountStatus(r.stdout, skillSyncOff(opts.configDir));
  } catch {
    return { ok: false, reason: 'command-failed' };
  }
}


export interface ClaudeAccount {
  signedOut: boolean;
  /** Of a claude.ai sign-in; null when not known. */
  email: string | null;
}

/** Who is signed in to Claude Code now, read live (`claude auth status --json`). Never throws, never stores anything. */
export async function getClaudeAccount(opts: { claudePath: string; run?: Runner }): Promise<ClaudeAccount> {
  try {
    const r = await (opts.run ?? defaultRun)(opts.claudePath, ['auth', 'status', '--json'], { timeoutMs: 20000 });
    const account = parseAccountStatus(r.stdout, false);
    if (account.ok) return { signedOut: false, email: account.email };
    return { signedOut: account.reason === 'not-signed-in', email: null };
  } catch {
    return { signedOut: false, email: null };
  }
}
