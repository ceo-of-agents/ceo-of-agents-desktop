import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import type { SignInState } from '../../shared/types';
import { childEnv, run, spawnProcess, type Runner, type Spawner } from './exec';
import { checkSignedIn } from './prereqs';
import { signInErrorVars } from '../../shared/button-labels';
import { t } from '../../shared/strings';

export interface SignInOptions {
  runner?: Runner;
  spawner?: Spawner;
  env?: NodeJS.ProcessEnv;
  pollMs?: number;
  timeoutMs?: number;
  exitGraceMs?: number;
}

const URL_RE = /https:\/\/[^\s"'<>]+/;
/** What `claude auth login` writes on stdout (with no newline) before it reads a pasted code. */
const CODE_PROMPT = 'Paste code here if prompted';
/** What it writes on stderr when the line it read is not shaped like a code: it then waits for another one. */
const BAD_SHAPE_RE = /doesn.t look like the full code|web address|verification code/i;
const CODE_MAX = 2048;
/** How much output is kept to find a sentence split over two chunks. */
const TAIL = 512;

/** The pasted text as the line to write, or null when it is not shaped like `<part>#<part>`: printable ASCII, no spaces. */
function asCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.trim();
  if (code.length > CODE_MAX || !/^[\x21-\x7e]+$/.test(code)) return null;
  const parts = code.split('#');
  return parts.length === 2 && parts[0] && parts[1] ? code : null;
}

/**
 * Runs `claude auth login` and polls `auth status` until signed in. Only the first https URL is kept.
 * The only thing written to the login process is the code the person pasted, as one line, through `submitCode`: after
 * Claude Code has asked for it, and only if it is shaped like a code. stdin is never ended. The code is not kept,
 * logged or emitted.
 */
export class SignInFlow extends EventEmitter {
  private state: SignInState = { running: false, url: null, error: null };
  private child: ChildProcess | null = null;
  private poll: NodeJS.Timeout | null = null;
  private deadline: NodeJS.Timeout | null = null;
  private grace: NodeJS.Timeout | null = null;
  private checking = false;
  private runId = 0;
  /** A code was written to this run's process: a failed exit now means it was refused. */
  private codeWritten = false;
  private errTail = '';
  private checkNow: (() => Promise<void>) | null = null;

  constructor(private readonly opts: SignInOptions = {}) {
    super();
  }

  getState(): SignInState {
    return { ...this.state };
  }

  start(claudePath: string): void {
    if (this.state.running) return;
    this.cleanup();
    const id = ++this.runId;
    this.codeWritten = false;
    this.errTail = '';
    const runner = this.opts.runner ?? run;
    const spawner = this.opts.spawner ?? spawnProcess;
    this.setState({ running: true, url: null, error: null });

    let child: ChildProcess;
    try {
      child = spawner(claudePath, ['auth', 'login'], { stdio: ['pipe', 'pipe', 'pipe'], env: this.opts.env ?? childEnv() });
    } catch {
      this.finish(id, t('signin.err.start', signInErrorVars()));
      return;
    }
    this.child = child;
    // A write to a process that is gone fails here: the exit says what happened.
    child.stdin?.on('error', () => undefined);
    const onData = (buf: Buffer | string): void => {
      if (id !== this.runId || this.state.url) return;
      const m = URL_RE.exec(String(buf));
      if (m) this.setState({ ...this.state, url: m[0] });
    };
    let outTail = '';
    child.stdout?.on('data', (buf: Buffer | string) => {
      onData(buf);
      if (id !== this.runId || !this.state.running || this.state.codeReady) return;
      const seen = outTail + String(buf);
      outTail = seen.slice(-TAIL);
      if (seen.includes(CODE_PROMPT)) this.setState({ ...this.state, codeReady: true });
    });
    child.stderr?.on('data', (buf: Buffer | string) => {
      onData(buf);
      if (id !== this.runId || !this.state.running || this.state.codeStatus !== 'sent') return;
      this.errTail = (this.errTail + String(buf)).slice(-TAIL);
      if (BAD_SHAPE_RE.test(this.errTail)) this.setState({ ...this.state, codeStatus: 'badFormat' });
    });
    child.on('error', () => {
      if (id === this.runId && this.state.running) this.finish(id, t('signin.err.start', signInErrorVars()));
    });
    child.on('exit', (code: number | null) => {
      if (id !== this.runId || !this.state.running) return;
      if (this.codeWritten && code !== 0) {
        this.finish(id, t('signin.err.codeRefused', signInErrorVars()));
        return;
      }
      if (this.codeWritten) void this.checkNow?.();
      // Nothing reads a code any more.
      else if (this.state.codeReady) this.setState({ ...this.state, codeReady: false });
      this.grace = setTimeout(() => this.finish(id, t('signin.err.notFinished', signInErrorVars())), this.opts.exitGraceMs ?? 30000);
    });

    const check = async (): Promise<void> => {
      if (this.checking || id !== this.runId || !this.state.running) return;
      this.checking = true;
      try {
        const ok = await checkSignedIn(claudePath, runner);
        if (ok && id === this.runId && this.state.running) this.finish(id, null);
      } finally {
        this.checking = false;
      }
    };
    this.checkNow = check;
    this.poll = setInterval(() => void check(), this.opts.pollMs ?? 3000);
    this.deadline = setTimeout(() => this.finish(id, t('signin.err.timeout', signInErrorVars())), this.opts.timeoutMs ?? 600000);
  }

  /** Writes the pasted code to the login process. Anything not shaped like a code writes nothing. */
  submitCode(input: unknown): void {
    if (!this.state.running || !this.state.codeReady || this.state.codeStatus === 'sent') return;
    const stdin = this.child?.stdin;
    if (!stdin) return;
    const code = asCode(input);
    if (code === null) {
      this.setState({ ...this.state, codeStatus: 'badFormat' });
      return;
    }
    this.codeWritten = true;
    this.errTail = '';
    this.setState({ ...this.state, codeStatus: 'sent' });
    stdin.write(`${code}\n`);
  }

  cancel(): void {
    if (!this.state.running) return;
    this.runId++;
    this.cleanup();
    this.setState({ running: false, url: null, error: null });
    this.emit('done');
  }

  private finish(id: number, error: string | null): void {
    if (id !== this.runId) return;
    this.cleanup();
    this.setState({ running: false, url: error ? this.state.url : null, error });
    this.emit('done');
  }

  private cleanup(): void {
    if (this.poll) clearInterval(this.poll);
    if (this.deadline) clearTimeout(this.deadline);
    if (this.grace) clearTimeout(this.grace);
    this.poll = this.deadline = this.grace = null;
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        /* already gone */
      }
      this.child = null;
    }
  }

  private setState(s: SignInState): void {
    this.state = s;
    this.emit('state', { ...s });
  }
}
