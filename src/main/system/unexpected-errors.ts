// The last safety net for errors nothing else handles in the main process: a small local log, and what the user sees
// in place of Electron's raw dialog. Pure of Electron (install-safety-net.ts wires it), so it can be tested.
import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../shared/strings';

export const LOG_MAX_BYTES = 256 * 1024;
export const LOG_MAX_PER_MINUTE = 20;
export const REPEATED_COUNT = 5;
const MINUTE_MS = 60_000;
const MAX_FRAMES = 15;

// What may be written. An error message can quote chat text, a path or an account name, so it is never written, and
// neither is anything else that is not shaped like an identifier.
const WORD = /^[A-Za-z0-9_]{1,40}$/;
const LABEL = /^[A-Za-z0-9_-]{1,40}$/;
const FUNCTION_NAME = /^(async )?(new )?[A-Za-z0-9_$<>#.]{1,80}( \[as [A-Za-z0-9_$]{1,40}\])?$/;
const FILE_NAME = /^(node:)?[A-Za-z0-9_.-]{1,80}$/;
/** What V8 puts before the message: `Name: `, `Name [ERR_CODE]: ` (or nothing). */
const HEADER = /^[A-Za-z0-9_$]{0,80}( \[[A-Z0-9_]{1,60}\])?(: )?$/;
const FRAME = /^\s+at (?:(.*?) \()?([^()]*):(\d{1,9}):(\d{1,9})\)?$/;

export interface LogEntry {
  time: string;
  version: string;
  platform: string;
  source: string;
  name: string;
  code?: string;
  syscall?: string;
  stack: string[];
}

/** Reads a property of a thrown value: a getter may throw, and then there is nothing to read. */
function read(value: unknown, key: string): unknown {
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function isError(value: unknown): boolean {
  try {
    return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]';
  } catch {
    return false;
  }
}

/** The frames of a stack, without the message in front of them. Empty when the message cannot be told apart from them. */
function frames(stack: unknown, message: unknown): string[] {
  if (typeof stack !== 'string' || typeof message !== 'string') return [];
  let rest: string;
  if (message === '') {
    const end = stack.indexOf('\n');
    if (end < 0 || !HEADER.test(stack.slice(0, end))) return [];
    rest = stack.slice(end);
  } else {
    const at = stack.indexOf(message);
    if (at < 0 || !HEADER.test(stack.slice(0, at))) return [];
    rest = stack.slice(at + message.length);
  }
  // Anything but frame lines after the message means the stack is not what it looks like (a message changed later).
  if (!rest.startsWith('\n')) return [];
  const lines = rest.split('\n').filter((l) => l.trim() !== '');
  if (!lines.every((l) => /^\s+at /.test(l))) return [];
  const out: string[] = [];
  for (const line of lines) {
    const m = FRAME.exec(line.replace(/\r$/, ''));
    if (!m) continue;
    const [, fn, location, row, column] = m;
    const file = location.split(/[\\/]/).pop() ?? '';
    const where = `${FILE_NAME.test(file) ? file : '?'}:${row}:${column}`;
    out.push(fn === undefined ? where : `${FUNCTION_NAME.test(fn) ? fn : '?'} ${where}`);
    if (out.length === MAX_FRAMES) break;
  }
  return out;
}

export function describeError(source: string, error: unknown, meta: { time: Date; version: string; platform: string }): LogEntry {
  const entry: LogEntry = { time: meta.time.toISOString(), version: meta.version, platform: meta.platform, source: LABEL.test(source) ? source : 'unknown', name: 'NonError', stack: [] };
  if (!isError(error)) return entry;
  const name = read(read(error, 'constructor'), 'name');
  entry.name = typeof name === 'string' && WORD.test(name) ? name : 'Error';
  const code = read(error, 'code');
  if (typeof code === 'string' && WORD.test(code)) entry.code = code;
  const syscall = read(error, 'syscall');
  if (typeof syscall === 'string' && WORD.test(syscall)) entry.syscall = syscall;
  entry.stack = frames(read(error, 'stack'), read(error, 'message'));
  return entry;
}

export interface ErrorLogOptions {
  /** Asked at every write: the data folder is only known once the app has set it. */
  file: () => string;
  version: () => string;
  platform?: string;
  now?: () => number;
}

/**
 * One JSON line per error, at most LOG_MAX_PER_MINUTE a minute, in a file of at most LOG_MAX_BYTES (when a line would
 * go over, the oldest half is dropped). `write` never throws.
 */
export function createErrorLog(o: ErrorLogOptions): (source: string, error: unknown) => void {
  const now = o.now ?? Date.now;
  let recent: number[] = [];
  return (source, error) => {
    try {
      const time = now();
      recent = recent.filter((at) => time - at < MINUTE_MS);
      if (recent.length >= LOG_MAX_PER_MINUTE) return;
      recent.push(time);
      const entry = describeError(source, error, { time: new Date(time), version: o.version(), platform: o.platform ?? process.platform });
      const line = Buffer.from(JSON.stringify(entry) + '\n');
      const file = o.file();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      let size = 0;
      try {
        size = fs.statSync(file).size;
      } catch {
        // no file yet
      }
      if (size + line.length <= LOG_MAX_BYTES) {
        fs.appendFileSync(file, line, { mode: 0o600 });
        return;
      }
      const old = fs.readFileSync(file);
      // Cut at a line boundary: at least the oldest half goes, more if the file is still too big for the new line.
      const from = Math.max(Math.floor(old.length / 2), old.length - (LOG_MAX_BYTES - line.length));
      const next = old.indexOf('\n', from);
      fs.writeFileSync(file, Buffer.concat([next < 0 ? Buffer.alloc(0) : old.subarray(next + 1), line]), { mode: 0o600 });
    } catch {
      // logging is best effort
    }
  };
}

export interface QuitQuestion {
  message: string;
  detail: string;
  quit: string;
  keepGoing: string;
}

export interface SafetyNetDeps {
  log: (source: string, error: unknown) => void;
  /** A native error box with one plain sentence. */
  showStartupError: (text: string) => void;
  /** Stops the child processes. */
  stopChildren: () => void;
  exit: (code: number) => void;
  /** An in-app notice. */
  notice: (text: string) => void;
  /** Asks whether to quit; true for yes. */
  askQuit: (question: QuitQuestion) => Promise<boolean>;
  /** The usual quit, which asks before ending running work. */
  quit: () => void;
  now?: () => number;
}

/**
 * What happens on an unexpected error, by phase. Before the window is up the app cannot go on: one plain box, then
 * exit. After that it goes on, with one question per run when errors keep coming. An error the app goes on from
 * (after the window is up, or a reported one) owes one notice per run, given once the interface listens. While it
 * quits, errors are only logged. No handler here throws or runs inside itself.
 */
export class SafetyNet {
  private phase: 'startup' | 'running' | 'quitting' = 'startup';
  private failed = false;
  private owed = false;
  private noticed = false;
  private listening = false;
  private asked = false;
  private busy = false;
  private recent: number[] = [];

  constructor(private readonly d: SafetyNetDeps) {}

  /** Fills in what only exists later (the ledger, the window, the quit path). */
  connect(deps: Partial<SafetyNetDeps>): void {
    Object.assign(this.d, deps);
  }

  windowUp(): void {
    if (this.phase === 'startup') this.phase = 'running';
  }

  quitting(): void {
    this.phase = 'quitting';
  }

  /** The interface listens for events now: an owed notice can be given. */
  interfaceReady(): void {
    this.listening = true;
    this.deliver();
  }

  /** The interface no longer listens: a notice waits for the next `interfaceReady`. */
  interfaceGone(): void {
    this.listening = false;
  }

  uncaught(error: unknown): void {
    this.once(() => {
      this.d.log('uncaught', error);
      if (this.phase === 'startup') this.fail();
      else if (this.phase === 'running' && !this.failed) {
        this.tell();
        this.countRepeated();
      }
    });
  }

  rejection(error: unknown): void {
    this.once(() => this.d.log('rejection', error));
  }

  /** An error handled where it happened that the user should still know about. `source` is a fixed label. */
  report(source: string, error: unknown): void {
    this.once(() => {
      this.d.log(source, error);
      if (this.phase !== 'quitting' && !this.failed) this.tell();
    });
  }

  /** The start failed: the app ends. `text` replaces the general sentence when the reason can be shown. */
  startFailed(error: unknown, text?: string): void {
    this.once(() => {
      if (this.failed) return;
      this.d.log('startup', error);
      this.fail(text);
    });
  }

  private once(fn: () => void): void {
    if (this.busy) return;
    this.busy = true;
    try {
      fn();
    } catch {
      // the safety net itself must not fail
    } finally {
      this.busy = false;
    }
  }

  private fail(text?: string): void {
    if (this.failed) return;
    this.failed = true;
    const quitting = this.phase === 'quitting';
    attempt(() => this.d.stopChildren());
    if (!quitting) attempt(() => this.d.showStartupError(text ?? t('unexpected.startFailed')));
    attempt(() => this.d.exit(1));
  }

  private tell(): void {
    this.owed = true;
    this.deliver();
  }

  private deliver(): void {
    if (!this.owed || this.noticed || !this.listening || this.failed || this.phase === 'quitting') return;
    this.noticed = true;
    attempt(() => this.d.notice(t('unexpected.notice')));
  }

  private countRepeated(): void {
    if (this.asked) return;
    const time = (this.d.now ?? Date.now)();
    this.recent = [...this.recent.filter((at) => time - at < MINUTE_MS), time];
    if (this.recent.length < REPEATED_COUNT) return;
    this.asked = true;
    const question = { message: t('unexpected.repeated'), detail: t('unexpected.repeatedDetail'), quit: t('unexpected.quit'), keepGoing: t('unexpected.keepGoing') };
    void this.d
      .askQuit(question)
      .then((quit) => {
        if (quit && this.phase === 'running') this.d.quit();
      })
      .catch((e: unknown) => this.d.log('dialog', e));
  }
}

function attempt(fn: () => void): void {
  try {
    fn();
  } catch {
    // each step of the way out is tried on its own
  }
}

/** A console write after the terminal or pipe that started the app is gone fails on the stream: that error is nothing to act on. */
export function ignoreStreamErrors(streams: ReadonlyArray<NodeJS.EventEmitter | null | undefined>): void {
  for (const stream of streams) stream?.on('error', () => undefined);
}

let reporter: (source: string, error: unknown) => void = () => undefined;

export function setReporter(fn: (source: string, error: unknown) => void): void {
  reporter = fn;
}

/** Reports an error that was caught where it happened (see `SafetyNet.report`). Never throws. */
export function reportError(source: string, error: unknown): void {
  attempt(() => reporter(source, error));
}
