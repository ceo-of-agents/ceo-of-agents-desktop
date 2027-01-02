// Signs this computer in to GitHub with the person's own `gh` tool, and links one org to it. `gh auth login` run with no
// terminal opens no browser and does not set git up: it prints a one-time code and waits (cli/cli v2.95.0,
// pkg/cmd/auth/shared/login_flow.go and internal/authflow/flow.go). The app reads that code and nothing else: gh keeps the
// token, and none of its output is stored or logged.
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SyncProblem } from '../../shared/types';
import { childEnv, run, spawnProcess, type Runner, type Spawner } from '../system/exec';
import * as g from './git';
import { classifyGitFailure } from './sync-problem';

export const DEVICE_PAGE = 'https://github.com/login/device';
export const CONFIG_COPY = 'config.before-github-sign-in';
const HELPER_KEY = 'credential.https://github.com.helper';
const LOGIN_ARGS = ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'];
/** GitHub's own code lasts 15 minutes. */
const TIMEOUT_MS = 15 * 60_000;

function isExecutable(p: string): boolean {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The full path of `gh`, looked for on the PATH child processes get (the usual folders included). */
export function findGh(env: NodeJS.ProcessEnv = childEnv(), platform: NodeJS.Platform = process.platform): string | null {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const key = Object.keys(env).find((k) => (platform === 'win32' ? k.toLowerCase() === 'path' : k === 'PATH'));
  for (const dir of (key ? (env[key] ?? '') : '').split(p.delimiter)) {
    // Never a folder relative to wherever the app runs.
    if (!p.isAbsolute(dir)) continue;
    const file = p.join(dir, platform === 'win32' ? 'gh.exe' : 'gh');
    if (isExecutable(file)) return file;
  }
  return null;
}

/** Whether the address git sends this hq to is https on github.com. */
export async function sendsToGithubOverHttps(hq: string, runner: Runner = run): Promise<boolean> {
  const name = (await g.upstream(hq, runner))?.split('/')[0] ?? (await g.remotes(hq, runner))[0];
  if (!name) return false;
  const r = await runner('git', ['-C', hq, 'remote', 'get-url', '--push', name], { timeoutMs: 15_000 });
  return r.code === 0 && /^https:\/\/([^/@]*@)?github\.com(:443)?\//i.test(r.stdout.trim());
}

export type LoginOutcome = 'signedIn' | 'cancelled' | 'timeout' | 'failed';

export interface GithubLoginOptions {
  runner?: Runner;
  spawner?: Spawner;
  timeoutMs?: number;
}

/** One sign-in. Nothing is started when `gh` is signed in already: a second account is never added or switched to. */
export class GithubLogin {
  private child: ChildProcess | null = null;
  private stopped: ((outcome: LoginOutcome) => void) | null = null;
  private cancelled = false;

  constructor(private readonly opts: GithubLoginOptions = {}) {}

  async run(gh: string, onCode: (code: string) => void): Promise<LoginOutcome> {
    const runner = this.opts.runner ?? run;
    // Only the exit code is read.
    const status = await runner(gh, ['auth', 'status', '--hostname', 'github.com'], { timeoutMs: 20_000 });
    if (this.cancelled) return 'cancelled';
    if (status.code === 0 && !status.error) return 'signedIn';
    return new Promise<LoginOutcome>((resolve) => {
      let timer: NodeJS.Timeout | null = null;
      const end = (outcome: LoginOutcome): void => {
        if (!this.stopped) return;
        this.stopped = null;
        if (timer) clearTimeout(timer);
        if (outcome === 'cancelled' || outcome === 'timeout') this.child?.kill();
        this.child = null;
        resolve(outcome);
      };
      this.stopped = end;
      let child: ChildProcess;
      try {
        child = (this.opts.spawner ?? spawnProcess)(gh, LOGIN_ARGS, {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: childEnv({ NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_PROMPT_DISABLED: '1' }),
        });
      } catch {
        end('failed');
        return;
      }
      this.child = child;
      timer = setTimeout(() => end('timeout'), this.opts.timeoutMs ?? TIMEOUT_MS);
      let seen = '';
      let found = false;
      const read = (chunk: Buffer): void => {
        if (found) return;
        seen = (seen + chunk.toString('utf8')).slice(-2000);
        const code = /one-time code\W+([A-Z0-9]{4}-[A-Z0-9]{4})\b/i.exec(seen)?.[1];
        if (!code) return;
        found = true;
        seen = '';
        onCode(code);
      };
      child.stdout?.on('data', read);
      child.stderr?.on('data', read);
      child.once('error', () => end('failed'));
      child.once('close', (exit) => end(exit === 0 ? 'signedIn' : 'failed'));
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.stopped?.('cancelled');
  }
}

/** The shell line git runs as the helper; git hands it to `sh` on every system. */
export const helperValue = (gh: string): string => `!'${gh.replace(/'/g, `'\\''`)}' auth git-credential`;

/**
 * Makes `gh` the sign-in for github.com in this org's own `.git/config`, never the person's global one. The empty value
 * first drops the helpers set elsewhere. A copy of the file is kept beside it. False when nothing was changed.
 */
async function linkOrg(hq: string, gh: string, runner: Runner): Promise<boolean> {
  const git = (...args: string[]) => runner('git', ['-C', hq, ...args], { timeoutMs: 15_000 });
  const top = await git('rev-parse', '--show-toplevel');
  // Only a history of the org's own: a folder inside a bigger one is left alone.
  if (top.code !== 0 || fs.realpathSync.native(top.stdout.trim()) !== fs.realpathSync.native(hq)) return false;
  const value = helperValue(gh);
  const now = await git('config', '--local', '--get-all', HELPER_KEY);
  if (now.code === 0 && now.stdout.split('\n').includes(value)) return false;
  const config = await g.gitPath(hq, 'config', runner);
  if (!config) return false;
  const copy = path.join(path.dirname(config), CONFIG_COPY);
  // The first copy is the untouched one.
  if (!fs.existsSync(copy)) fs.copyFileSync(config, copy);
  for (const v of ['', value]) {
    if ((await git('config', '--local', '--add', HELPER_KEY, v)).code !== 0) return false;
  }
  return true;
}

export interface ConnectResult {
  ok: boolean;
  /** Why sending still fails. */
  problem: SyncProblem | null;
  /** `.git/config` was changed (and its copy kept). */
  linked: boolean;
}

/** After a sign-in: sends. Only when git still cannot, links the org to `gh` and sends again. */
export async function sendAfterSignIn(hq: string, gh: string, runner: Runner = run): Promise<ConnectResult> {
  let sent = await g.push(hq, runner);
  if (sent.ok) return { ok: true, problem: null, linked: false };
  let problem = classifyGitFailure(sent.detail ?? sent.error);
  let linked = false;
  if ((problem === 'signIn' || problem === 'permission') && (await linkOrg(hq, gh, runner))) {
    linked = true;
    sent = await g.push(hq, runner);
    if (sent.ok) return { ok: true, problem: null, linked };
    problem = classifyGitFailure(sent.detail ?? sent.error);
  }
  return { ok: false, problem, linked };
}
