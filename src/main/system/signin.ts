import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { SignInState } from '../../shared/types';
import { childEnv, run, spawnProcess, type Runner, type Spawner } from './exec';
import { checkSignedIn } from './prereqs';
import { canRunInWindow, openSignInWindow, signInCommand, SIGNED_IN_MARK, type SignInWindowOptions } from './signin-terminal';
import { removeTempFolder } from './temp-folders';
import { signInErrorVars } from '../../shared/button-labels';
import { t } from '../../shared/strings';

export interface SignInOptions {
  runner?: Runner;
  spawner?: Spawner;
  env?: NodeJS.ProcessEnv;
  pollMs?: number;
  timeoutMs?: number;
  exitGraceMs?: number;
  /** How long a sign-in that was stopped may take to end before it is forced. */
  killWaitMs?: number;
  /** The sign-in in a window: how long it is watched. */
  windowTimeoutMs?: number;
  platform?: NodeJS.Platform;
  windowSpawn?: SignInWindowOptions['spawn'];
  tmpDir?: string;
}

/** The script's folder stays at least this long after the window was opened: Terminal must have read it. */
const FOLDER_KEPT_MS = 60000;

interface Login {
  proc: ChildProcess;
  ended: Promise<void>;
  over: boolean;
}

/**
 * Signs in with `claude auth login` and polls `auth status` until signed in. Either the app runs that command itself and it
 * finishes in the browser, or the person runs it in a window of the system and the app only watches.
 * Never writes to the login process: stdin is ignored. Its output is drained and not kept: the address it prints always
 * leads to a page with a code, unlike the page the command opens by itself.
 *
 * When `auth status` says signed in as a sign-in starts, Claude Code refused a turn all the same (an expired sign-in): the
 * status then proves nothing, so only the login's own good end does (in a window, the file its script leaves).
 *
 * Events: `state`, `done` (the requirements are worth reading again) and `notice` (a short line about the window).
 */
export class SignInFlow extends EventEmitter {
  private state: SignInState = { running: false, error: null };
  private login: Login | null = null;
  /** Settles when every sign-in that was stopped has ended. */
  private leaving: Promise<void> | null = null;
  private folder: { dir: string; openedAt: number } | null = null;
  private poll: NodeJS.Timeout | null = null;
  private deadline: NodeJS.Timeout | null = null;
  private grace: NodeJS.Timeout | null = null;
  private checking = false;
  private runId = 0;

  constructor(private readonly opts: SignInOptions = {}) {
    super();
  }

  getState(): SignInState {
    return { ...this.state };
  }

  /** "Sign in". After one that failed, or while a window is watched, it counts as a further try. */
  start(claudePath: string): void {
    if (this.state.running && this.state.mode !== 'terminal') return;
    this.begin(claudePath, this.state.running || !!this.state.error);
  }

  /** "Try again": a new sign-in in place of the one that runs. */
  retry(claudePath: string): void {
    this.begin(claudePath, true);
  }

  /** Ends the app's own sign-in, waits for it to end, then opens a window that runs one and watches for its end. */
  async startInTerminal(claudePath: string): Promise<void> {
    if (this.state.running && this.state.mode === 'terminal') return;
    const id = ++this.runId;
    this.stop();
    const env = this.env();
    const platform = this.platform();
    if (!canRunInWindow(claudePath, env, platform)) {
      this.finish(id, t('signin.window.path', signInErrorVars()));
      return;
    }
    this.setState({ running: true, error: null, mode: 'terminal', command: signInCommand(claudePath, env, platform) });
    const refused = await this.signedInAlready(claudePath);
    if (this.leaving) await this.leaving;
    if (id !== this.runId) return;
    let dir: string | null;
    try {
      dir = await openSignInWindow(claudePath, { platform, env, runner: this.opts.runner, spawn: this.opts.windowSpawn, tmpDir: this.opts.tmpDir, mark: refused });
    } catch {
      if (id !== this.runId) return;
      // After a refused turn nothing run by hand can be seen to work: end now, with "Try again" for the browser.
      if (refused) {
        this.setState({ ...this.state, command: undefined });
        this.finish(id, t('signin.window.failedRetry', signInErrorVars()));
        return;
      }
      // The command is there to run by hand: the sign-in goes on and is watched like one in a window.
      dir = null;
      this.setState({ ...this.state, error: t('signin.window.failed') });
    }
    if (dir) {
      // Cancelled while the window was opening: it may still be reading its script.
      if (id !== this.runId) return this.release({ dir, openedAt: Date.now() });
      this.folder = { dir, openedAt: Date.now() };
    }
    if (id !== this.runId) return;
    const mark = this.folder ? path.join(this.folder.dir, SIGNED_IN_MARK) : null;
    this.watch(id, claudePath, this.opts.windowTimeoutMs ?? 1200000, () => t(this.noticeKey('timeout'), signInErrorVars()), Promise.resolve(refused), mark);
  }

  cancel(): void {
    if (!this.state.running) return;
    const inWindow = this.state.mode === 'terminal';
    const stopped = this.noticeKey('stopped');
    this.runId++;
    this.stop();
    this.setState({ running: false, error: null, cancelled: true });
    if (inWindow) this.emit('notice', t(stopped));
    this.emit('done');
  }

  private begin(claudePath: string, again: boolean): void {
    const inWindow = this.state.running && this.state.mode === 'terminal';
    const replaced = this.noticeKey('replaced');
    const id = ++this.runId;
    this.stop();
    const env = this.env();
    const platform = this.platform();
    const command = canRunInWindow(claudePath, env, platform) ? signInCommand(claudePath, env, platform) : undefined;
    this.setState({ running: true, error: null, ...(again ? { again } : {}), ...(command ? { command } : {}) });
    if (inWindow) this.emit('notice', t(replaced));
    // Asked before the new login can have signed anyone in.
    const refused = this.signedInAlready(claudePath);
    const go = (): void => {
      if (id === this.runId) this.spawnLogin(id, claudePath, refused);
    };
    // Two sign-ins never run at once.
    if (this.leaving) void this.leaving.then(go);
    else go();
  }

  private spawnLogin(id: number, claudePath: string, refused: Promise<boolean>): void {
    const spawner = this.opts.spawner ?? spawnProcess;
    let child: ChildProcess;
    try {
      child = spawner(claudePath, ['auth', 'login'], { stdio: ['ignore', 'pipe', 'pipe'], env: this.env() });
    } catch {
      this.finish(id, t('signin.err.start', signInErrorVars()));
      return;
    }
    const login: Login = { proc: child, over: false, ended: Promise.resolve() };
    login.ended = new Promise<void>((resolve) => {
      const end = (): void => {
        login.over = true;
        resolve();
      };
      child.once('exit', end);
      child.once('error', end);
    });
    this.login = login;
    // Read so that a full pipe never stops the process. Nothing of it is kept.
    child.stdout?.resume();
    child.stderr?.resume();
    child.on('error', () => {
      if (id === this.runId && this.state.running) this.finish(id, t('signin.err.start', signInErrorVars()));
    });
    child.on('exit', (code) => {
      void refused.then((was) => {
        if (id !== this.runId || !this.state.running) return;
        const notFinished = (): string => t('signin.err.notFinished', signInErrorVars());
        if (was) this.finish(id, code === 0 ? null : notFinished());
        else this.grace = setTimeout(() => this.finish(id, notFinished()), this.opts.exitGraceMs ?? 30000);
      });
    });
    this.watch(id, claudePath, this.opts.timeoutMs ?? 600000, () => t('signin.err.timeout', signInErrorVars()), refused, null);
  }

  private signedInAlready(claudePath: string): Promise<boolean> {
    return checkSignedIn(claudePath, this.opts.runner ?? run);
  }

  /** `mark`: after a refused turn, the file a sign-in in a window leaves when it ends well (none: the app cannot tell). */
  private watch(id: number, claudePath: string, timeoutMs: number, late: () => string, refused: Promise<boolean>, mark: string | null): void {
    const check = async (): Promise<void> => {
      if (this.checking || id !== this.runId || !this.state.running) return;
      this.checking = true;
      try {
        const ok = (await refused) ? !!mark && fs.existsSync(mark) : await this.signedInAlready(claudePath);
        if (ok && id === this.runId && this.state.running) this.finish(id, null);
      } finally {
        this.checking = false;
      }
    };
    this.poll = setInterval(() => void check(), this.opts.pollMs ?? 3000);
    this.deadline = setTimeout(() => this.finish(id, late()), timeoutMs);
  }

  private finish(id: number, error: string | null): void {
    if (id !== this.runId) return;
    const inWindow = this.state.mode === 'terminal';
    // After a window that failed, the command stays: it is the way out.
    const command = inWindow && error ? this.state.command : undefined;
    const done = this.noticeKey('done');
    this.stop();
    this.setState({ running: false, error, ...(command ? { command } : {}) });
    if (inWindow && !error) this.emit('notice', t(done));
    this.emit('done');
  }

  private stop(): void {
    if (this.poll) clearInterval(this.poll);
    if (this.deadline) clearTimeout(this.deadline);
    if (this.grace) clearTimeout(this.grace);
    this.poll = this.deadline = this.grace = null;
    if (this.folder) this.release(this.folder);
    this.folder = null;
    this.stopLogin();
  }

  private stopLogin(): void {
    const login = this.login;
    this.login = null;
    if (!login) return;
    const signal = (name?: NodeJS.Signals): void => {
      try {
        login.proc.kill(name);
      } catch {
        /* already gone */
      }
    };
    if (login.over) return;
    signal();
    const gone = new Promise<void>((resolve) => {
      const force = setTimeout(() => {
        signal('SIGKILL');
        resolve();
      }, this.opts.killWaitMs ?? 5000);
      void login.ended.then(() => {
        clearTimeout(force);
        resolve();
      });
    });
    const all = Promise.all([this.leaving, gone]).then(() => {
      if (this.leaving === all) this.leaving = null;
    });
    this.leaving = all;
  }

  private release({ dir, openedAt }: { dir: string; openedAt: number }): void {
    const wait = openedAt + FOLDER_KEPT_MS - Date.now();
    if (wait <= 0) void removeTempFolder(dir);
    else setTimeout(() => void removeTempFolder(dir), wait).unref?.();
  }

  private env(): NodeJS.ProcessEnv {
    return this.opts.env ?? childEnv();
  }

  private platform(): NodeJS.Platform {
    return this.opts.platform ?? process.platform;
  }

  /**
   * The text about the window, read from the state before it changes. A window that did not open has its own words (the
   * person may or may not have opened one), and so has Windows.
   */
  private noticeKey(what: 'done' | 'stopped' | 'replaced' | 'timeout'): string {
    const key = `signin.${this.state.error ? 'byHand' : 'window'}.${what}`;
    return this.platform() === 'win32' ? `${key}Windows` : key;
  }

  private setState(s: SignInState): void {
    this.state = s;
    this.emit('state', { ...s });
  }
}
