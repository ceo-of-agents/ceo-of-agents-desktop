// App-wide state of "install what is missing": one run each for Claude Code and Git, started only by the person's click.
// An installer, once started, is never killed and never doubled: the service keeps it until it ends.
// The rules are in CLAUDE.md, "Installing what is missing". Everything outside is injected.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { t } from '../../shared/strings';
import type { GitStatus, PrereqFixId, PrereqFixState, PrereqFixStates, PrereqHelpTarget, PrereqStatus } from '../../shared/types';
import { finishClaude, installClaude } from './claude-install';
import type { ClaudeUpdatePolicy } from './claude-update-policy';
import { childEnv, run, spawnProcess, type Runner, type Spawner } from './exec';
import { FixFailure, type FixContext, type InstallerOptions, type ProcessResult } from './fix-context';
import { finishGit, installGit } from './git-install';
import { GIT_FOR_WINDOWS } from './git-pin';
import { checkGit } from './prereqs';
import { makeTempFolder, removeTempFolder } from './temp-folders';
import { httpsHop, STALL_MS, type Hop } from './verified-download';

export const PREREQ_FIX_IDS: readonly PrereqFixId[] = ['claude', 'git'];
export const isPrereqFixId = (v: unknown): v is PrereqFixId => PREREQ_FIX_IDS.includes(v as PrereqFixId);

const HELP_URLS: Record<PrereqHelpTarget, string> = {
  // The address Claude Code's own installer gives when the country is not served.
  claudeCountries: 'https://www.anthropic.com/supported-countries',
  gitDownloadPage: 'https://git-scm.com/download/win',
  softwareUpdate: 'x-apple.systempreferences:com.apple.Software-Update-Settings.extension',
  filesAndFolders: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
};

/** The one address of a fixed target, null for anything else (the system settings ones exist on macOS only). */
export function prereqHelpUrl(target: unknown, platform: NodeJS.Platform = process.platform): string | null {
  if (typeof target !== 'string' || !Object.hasOwn(HELP_URLS, target)) return null;
  if ((target === 'softwareUpdate' || target === 'filesAndFolders') && platform !== 'darwin') return null;
  return HELP_URLS[target as PrereqHelpTarget];
}

const PROGRESS_MS = 200;
const DETAIL_MAX = 600;
const OUTPUT_KEPT = 4000;
const TIMINGS = { pollMs: 5000, waitMs: { claude: 0, git: 60 * 60 * 1000 }, installerMs: { claude: 45 * 60 * 1000, git: 20 * 60 * 1000 } };

export interface PrereqFixDeps {
  emit: (states: PrereqFixStates) => void;
  /** Reads the requirements again (and tells the window), answering what is there now. */
  refresh: () => Promise<PrereqStatus>;
  policy: () => Promise<ClaudeUpdatePolicy>;
  /** `claude update` is running: Claude Code is left alone. */
  claudeUpdating: () => boolean;
  /** The app runs translated on an ARM computer (`app.runningUnderARM64Translation`). */
  translated?: boolean;
  git?: () => Promise<GitStatus>;
  runner?: Runner;
  spawner?: Spawner;
  hop?: Hop;
  /** Tests: another installer than the pinned one. */
  gitPin?: typeof GIT_FOR_WINDOWS;
  env?: () => NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  tmpDir?: string;
  now?: () => number;
  pollMs?: number;
  waitMs?: number;
  /** How long a running installer is waited for. */
  installerMs?: number;
  stallMs?: number;
}

interface Run {
  id: PrereqFixId;
  abort: AbortController;
  /** Removed when the run ends; null once an installer took it. */
  folder: string | null;
  /** It stopped waiting at the limit for an installer that goes on. */
  gaveUp: boolean;
  progressAt: number;
  done: Promise<void>;
}

/** An installer that is still running. */
interface Installer {
  /** Resolves when it ends, its folder already removed. */
  ended: Promise<ProcessResult>;
}

/** The end of the installer's output file. */
function readTail(file: string): string {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(Math.min(size, OUTPUT_KEPT));
    const read = fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    return tail.subarray(0, read).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** Thrown past a cancelled run: nobody reads it. */
class Cancelled extends Error {}

const idle = (): PrereqFixState => ({ phase: 'idle', canCancel: false });

export class PrereqFixer {
  private state: PrereqFixStates = { claude: idle(), git: idle() };
  private runs: Partial<Record<PrereqFixId, Run>> = {};
  private installers: Partial<Record<PrereqFixId, Installer>> = {};
  /** Installers that ended after nobody was waiting, counted so that the window sees each one. */
  private endedAlone = 0;
  private disposed = false;

  constructor(private readonly d: PrereqFixDeps) {}

  states(): PrereqFixStates {
    return { claude: { ...this.state.claude }, git: { ...this.state.git } };
  }

  /** The fix runs, or an installer it started is still running. */
  busy(id: PrereqFixId): boolean {
    return !!this.runs[id] || !!this.installers[id];
  }

  /**
   * Does nothing while the same fix runs. While its installer is still running, nothing is downloaded or started: the run
   * waits for that one. Resolves when the run ends; never rejects.
   */
  start(id: PrereqFixId): Promise<void> {
    const running = this.runs[id];
    if (running) return running.done;
    if (this.disposed || (id === 'claude' && this.d.claudeUpdating())) return Promise.resolve();
    const r: Run = { id, abort: new AbortController(), folder: null, gaveUp: false, progressAt: 0, done: Promise.resolve() };
    this.runs[id] = r;
    this.set(id, { phase: 'checking', canCancel: true });
    r.done = this.flow(r);
    return r.done;
  }

  /** Only while the state says it can be cancelled. With an installer running it only stops waiting. */
  cancel(id: PrereqFixId): void {
    const r = this.runs[id];
    if (!r || !this.state[id].canCancel) return;
    delete this.runs[id];
    r.abort.abort();
    this.set(id, idle());
    void this.d.refresh().catch(() => undefined);
  }

  /** At quit: stops the runs and deletes their folders. A running installer and its folder stay (swept at a later start). */
  dispose(): void {
    this.disposed = true;
    for (const r of Object.values(this.runs)) {
      r.abort.abort();
      if (r.folder) {
        try {
          fs.rmSync(r.folder, { recursive: true, force: true });
        } catch {
          // swept at a later start
        }
      }
    }
    this.runs = {};
  }

  private set(id: PrereqFixId, state: PrereqFixState): void {
    if (this.disposed) return;
    this.state = { ...this.state, [id]: state };
    this.d.emit(this.states());
  }

  private alive(r: Run): boolean {
    return !this.disposed && this.runs[r.id] === r;
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private async flow(r: Run): Promise<void> {
    let failed: PrereqFixState | null = null;
    let refreshed = false;
    const context = this.context(r, () => {
      refreshed = true;
    });
    try {
      const resume = !!this.installers[r.id];
      const steps = r.id === 'claude' ? (resume ? finishClaude : installClaude) : resume ? finishGit : installGit;
      await steps(context);
    } catch (e) {
      if (e instanceof FixFailure) {
        failed = { phase: 'failed', canCancel: false, error: e.text, ...(e.next ? { next: e.next } : {}), ...(e.detail ? { detail: e.detail.slice(0, DETAIL_MAX) } : {}) };
      } else if (this.alive(r)) {
        console.warn(`prerequisite fix failed (${r.id})`, e);
        failed = { phase: 'failed', canCancel: false, error: t('prereqFix.unexpected'), next: 'retry', detail: String((e as Error)?.message ?? e).slice(0, DETAIL_MAX) };
      }
    }
    if (r.folder) await removeTempFolder(r.folder);
    if (!this.alive(r)) return;
    // Git, and a Claude Code run that failed before reading: what the window shows is read once more.
    if (r.id === 'git' || failed || !refreshed) await this.d.refresh().catch(() => undefined);
    if (!this.alive(r)) return;
    delete this.runs[r.id];
    // The installer that was too slow ended meanwhile: saying it still runs would be wrong.
    if (r.gaveUp && !this.installers[r.id]) this.set(r.id, this.afterInstaller());
    else this.set(r.id, failed ?? { ...idle(), done: true });
  }

  private afterInstaller(): PrereqFixState {
    return { ...idle(), ended: ++this.endedAlone };
  }

  /** Detached, its output to a file and not a pipe, so that quitting the app neither ends it nor breaks it. */
  private startInstaller(r: Run, file: string, args: string[], { output, ...opts }: InstallerOptions): void {
    const folder = r.folder!;
    r.folder = null;
    const log = output ? path.join(folder, 'installer.log') : null;
    const ran = new Promise<{ code: number | null; error: string | null }>((resolve) => {
      let fd: number | null = null;
      try {
        if (log) fd = fs.openSync(log, 'wx', 0o600);
        const child = (this.d.spawner ?? spawnProcess)(file, args, { ...opts, detached: true, stdio: fd === null ? 'ignore' : ['ignore', fd, fd] });
        child.on('error', (e) => resolve({ code: null, error: e.message }));
        child.on('exit', (code) => resolve({ code, error: null }));
      } catch (e) {
        resolve({ code: null, error: String((e as Error)?.message ?? e) });
      } finally {
        if (fd !== null) fs.closeSync(fd);
      }
    });
    const installer: Installer = {
      ended: ran.then(async (result) => {
        const said = log ? readTail(log) : '';
        if (!this.disposed) await removeTempFolder(folder);
        this.installerEnded(r.id, installer);
        return { ...result, output: said };
      }),
    };
    this.installers[r.id] = installer;
  }

  /** A run that waits for it does the rest; with none, what is there now is read and shown. */
  private installerEnded(id: PrereqFixId, installer: Installer): void {
    if (this.disposed || this.installers[id] !== installer) return;
    delete this.installers[id];
    if (this.runs[id]) return;
    void this.d
      .refresh()
      .catch(() => undefined)
      .then(() => {
        if (!this.runs[id] && !this.installers[id]) this.set(id, this.afterInstaller());
      });
  }

  private waitInstaller(r: Run, ms: number): Promise<ProcessResult | 'slow'> {
    const installer = this.installers[r.id]!;
    return new Promise((resolve, reject) => {
      const over = (): void => {
        clearTimeout(timer);
        r.abort.signal.removeEventListener('abort', stopped);
      };
      const stopped = (): void => {
        over();
        reject(new Cancelled());
      };
      const timer = setTimeout(() => {
        over();
        r.gaveUp = true;
        resolve('slow');
      }, ms);
      r.abort.signal.addEventListener('abort', stopped, { once: true });
      void installer.ended.then((result) => {
        over();
        resolve(result);
      });
    });
  }

  private context(r: Run, onRefresh: () => void): FixContext {
    const platform = this.d.platform ?? process.platform;
    const env = this.d.env ?? (() => childEnv());
    const runner = this.d.runner ?? run;
    const ensureAlive = (): void => {
      if (!this.alive(r)) throw new Cancelled();
    };
    const archEnv = platform === 'win32' ? (this.d.env ? this.d.env() : process.env).PROCESSOR_ARCHITEW6432 : undefined;
    return {
      platform,
      arm: (this.d.arch ?? os.arch()) === 'arm64' || this.d.translated === true || archEnv?.toUpperCase() === 'ARM64',
      env,
      runner,
      hop: this.d.hop ?? httpsHop,
      stallMs: this.d.stallMs ?? STALL_MS,
      signal: r.abort.signal,
      gitPin: this.d.gitPin ?? GIT_FOR_WINDOWS,
      timings: { pollMs: this.d.pollMs ?? TIMINGS.pollMs, waitMs: this.d.waitMs ?? TIMINGS.waitMs[r.id] },
      now: () => this.now(),
      ensureAlive,
      set: (state) => {
        if (this.alive(r)) this.set(r.id, state);
      },
      progress: (received, total) => {
        const now = this.now();
        if (!this.alive(r) || (received < total && now - r.progressAt < PROGRESS_MS)) return;
        r.progressAt = now;
        this.set(r.id, { phase: 'downloading', received, total, canCancel: true });
      },
      folder: () => {
        ensureAlive();
        r.folder ??= makeTempFolder(this.d.tmpDir ?? os.tmpdir(), 'install');
        return r.folder;
      },
      startInstaller: (file, args, opts) => {
        ensureAlive();
        this.startInstaller(r, file, args, opts);
      },
      waitInstaller: () => this.waitInstaller(r, this.d.installerMs ?? TIMINGS.installerMs[r.id]),
      sleep: (ms) =>
        new Promise<void>((resolve) => {
          const done = (): void => {
            clearTimeout(timer);
            r.abort.signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, ms);
          if (r.abort.signal.aborted) done();
          else r.abort.signal.addEventListener('abort', done, { once: true });
        }),
      refresh: async () => {
        const status = await this.d.refresh();
        onRefresh();
        return status;
      },
      git: this.d.git ?? (() => checkGit(runner, platform)),
      policy: this.d.policy,
    };
  }
}
