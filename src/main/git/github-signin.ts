// Signs this computer in to GitHub with the person's own `gh` tool, and links one org to it. `gh auth login` run with no
// terminal opens no browser and does not set git up: it prints a one-time code and waits (cli/cli v2.95.0,
// pkg/cmd/auth/shared/login_flow.go and internal/authflow/flow.go). The app reads that code and nothing else: gh keeps the
// token, and none of its output is stored or logged.
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SyncProblem } from '../../shared/types';
import { childEnv, run, spawnProcess, type Runner, type Spawner } from '../system/exec';
import { isNonFastForward } from './autopush';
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
    const already = await ghSignedIn(gh, runner);
    if (this.cancelled) return 'cancelled';
    if (already) return 'signedIn';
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

/** The helper and section lines `after` has on top of `before`. */
function addedLines(before: string, after: string): string[] {
  const left = before.split('\n');
  return after.split('\n').filter((line) => {
    const i = left.indexOf(line);
    if (i < 0) return /^\s*helper\s*=/.test(line) || line.startsWith('[credential ');
    left.splice(i, 1);
    return false;
  });
}

/**
 * Takes the added lines out of the config as it is now, under git's own lock; every other line stays. The last of equal
 * lines goes (git adds after what is there), and an added section header only when nothing is left under it.
 */
async function takeOut(config: string, added: string[]): Promise<boolean> {
  if (added.length === 0) return true;
  let lock = '';
  let fd: number | null = null;
  try {
    const file = fs.realpathSync(config);
    lock = `${file}.lock`;
    // Another git may hold the lock for a moment. One that stays is not ours to remove.
    for (let tries = 0; fd === null; tries++) {
      try {
        fd = fs.openSync(lock, 'wx');
      } catch (err) {
        if (tries >= 20) throw err;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const isHeader = (line: string) => line.startsWith('[');
    for (const line of [...added].sort((a, b) => Number(isHeader(a)) - Number(isHeader(b)))) {
      const i = lines.lastIndexOf(line);
      if (i < 0) continue;
      const next = lines.slice(i + 1).find((l) => l.trim() !== '');
      if (!isHeader(line) || next === undefined || isHeader(next)) lines.splice(i, 1);
    }
    fs.fchmodSync(fd, fs.statSync(file).mode & 0o777);
    fs.writeFileSync(fd, lines.join('\n'));
    fs.closeSync(fd);
    fs.renameSync(lock, file);
    return true;
  } catch (err) {
    console.error('could not undo the GitHub link', err);
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Closed already.
      }
      fs.rmSync(lock, { force: true });
    }
    return false;
  }
}

interface Link {
  /** `gh` was the sign-in of this org already. */
  present?: boolean;
  /** Both values went in. */
  complete: boolean;
  /** Takes out what this run added. False when it could not, so the change stays. */
  undo: () => Promise<boolean>;
}

/**
 * Makes `gh` the sign-in for github.com in this org's own `.git/config`, never the person's global one. The empty value
 * first drops the helpers set elsewhere. A copy of the file is kept beside it. Null when nothing was touched.
 */
async function linkOrg(hq: string, gh: string, runner: Runner): Promise<Link | null> {
  const git = (...args: string[]) => runner('git', ['-C', hq, ...args], { timeoutMs: 15_000 });
  const top = await git('rev-parse', '--show-toplevel');
  // Only a history of the org's own: a folder inside a bigger one is left alone.
  if (top.code !== 0 || fs.realpathSync.native(top.stdout.trim()) !== fs.realpathSync.native(hq)) return null;
  const value = helperValue(gh);
  const now = await git('config', '--local', '--get-all', HELPER_KEY);
  if (now.code === 0 && now.stdout.split('\n').includes(value)) return { present: true, complete: true, undo: () => Promise.resolve(true) };
  const config = await g.gitPath(hq, 'config', runner);
  if (!config) return null;
  const copy = path.join(path.dirname(config), CONFIG_COPY);
  // The first copy is the untouched one.
  if (!fs.existsSync(copy)) fs.copyFileSync(config, copy);
  const added: string[] = [];
  const undo = () => takeOut(config, added);
  for (const v of ['', value]) {
    const before = fs.readFileSync(config, 'utf8');
    if ((await git('config', '--local', '--add', HELPER_KEY, v)).code !== 0) return { complete: false, undo };
    added.push(...addedLines(before, fs.readFileSync(config, 'utf8')));
  }
  return { complete: true, undo };
}

export interface ConnectResult {
  ok: boolean;
  /** Why sending still fails. `permission` when GitHub refused with `gh` as the sign-in. */
  problem: SyncProblem | null;
  /** `.git/config` was changed and stays so (a copy is beside it). */
  linked: boolean;
  /** The sign-in works and the link stays: only GitHub's newer commits are in the way, so a pull and a push are due. */
  behind?: boolean;
}

const refused = (problem: SyncProblem): boolean => problem === 'signIn' || problem === 'permission';

/**
 * With `gh` signed in: sends. Only when git still cannot, links the org to `gh` and sends again; the link stays if
 * that works, or if the push is rejected only for GitHub's newer commits (the sign-in was accepted).
 */
export async function sendAfterSignIn(hq: string, gh: string, runner: Runner = run): Promise<ConnectResult> {
  let sent = await g.push(hq, runner);
  if (sent.ok) return { ok: true, problem: null, linked: false };
  let problem = classifyGitFailure(sent.detail ?? sent.error);
  const link = refused(problem) ? await linkOrg(hq, gh, runner) : null;
  if (!link) return { ok: false, problem, linked: false };
  // Refused while `gh` was the sign-in already: this account cannot send there.
  if (link.present) return { ok: false, problem: 'permission', linked: false };
  if (link.complete) {
    sent = await g.push(hq, runner);
    if (sent.ok) return { ok: true, problem: null, linked: true };
    problem = classifyGitFailure(sent.detail ?? sent.error);
    if (refused(problem)) problem = 'permission';
    else if (problem === 'other' && isNonFastForward(sent.detail ?? '')) return { ok: false, problem, linked: true, behind: true };
  }
  return { ok: false, problem, linked: !(await link.undo()) };
}

/** Whether `gh` holds a sign-in for github.com. Only the exit code is read. */
export async function ghSignedIn(gh: string, runner: Runner = run): Promise<boolean> {
  const status = await runner(gh, ['auth', 'status', '--hostname', 'github.com'], { timeoutMs: 20_000 });
  return status.code === 0 && !status.error;
}
