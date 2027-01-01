// App-wide state of "install what is missing": one run each for Claude Code and Git, started only by the person's click.
// The rules are in CLAUDE.md, "Installing what is missing". Everything outside is injected.
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { t } from '../../shared/strings';
import type { GitStatus, PrereqFixId, PrereqFixState, PrereqFixStates, PrereqHelpTarget, PrereqStatus } from '../../shared/types';
import { installClaude } from './claude-install';
import type { ClaudeUpdatePolicy } from './claude-update-policy';
import { childEnv, run, spawnProcess, type Runner, type Spawner } from './exec';
import { FixFailure, type FixContext, type ProcessOptions, type ProcessResult } from './fix-context';
import { installGit } from './git-install';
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
};

/** The one address of a fixed target, null for anything else (Software Update exists on macOS only). */
export function prereqHelpUrl(target: unknown, platform: NodeJS.Platform = process.platform): string | null {
  if (typeof target !== 'string' || !Object.hasOwn(HELP_URLS, target)) return null;
  if (target === 'softwareUpdate' && platform !== 'darwin') return null;
  return HELP_URLS[target as PrereqHelpTarget];
}

const PROGRESS_MS = 200;
const DETAIL_MAX = 600;
const OUTPUT_KEPT = 4000;
const TIMINGS = { pollMs: 5000, waitMs: { claude: 0, git: 60 * 60 * 1000 }, installerMs: { claude: 10 * 60 * 1000, git: 20 * 60 * 1000 } };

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
  installerMs?: number;
  stallMs?: number;
}

interface Run {
  id: PrereqFixId;
  abort: AbortController;
  folder: string | null;
  keepFolder: boolean;
  /** The app's own running child. */
  child: ChildProcess | null;
  progressAt: number;
  done: Promise<void>;
}

/** Thrown past a cancelled run: nobody reads it. */
class Cancelled extends Error {}

const idle = (): PrereqFixState => ({ phase: 'idle', canCancel: false });

export class PrereqFixer {
  private state: PrereqFixStates = { claude: idle(), git: idle() };
  private runs: Partial<Record<PrereqFixId, Run>> = {};
  private disposed = false;

  constructor(private readonly d: PrereqFixDeps) {}

  states(): PrereqFixStates {
    return { claude: { ...this.state.claude }, git: { ...this.state.git } };
  }

  /** Does nothing while the same fix runs. Resolves when the run ends; never rejects. */
  start(id: PrereqFixId): Promise<void> {
    const running = this.runs[id];
    if (running) return running.done;
    if (this.disposed || (id === 'claude' && this.d.claudeUpdating())) return Promise.resolve();
    const r: Run = { id, abort: new AbortController(), folder: null, keepFolder: false, child: null, progressAt: 0, done: Promise.resolve() };
    this.runs[id] = r;
    this.set(id, { phase: 'checking', canCancel: true });
    r.done = this.flow(r);
    return r.done;
  }

  /** Only while the state says it can be cancelled. */
  cancel(id: PrereqFixId): void {
    const r = this.runs[id];
    if (!r || !this.state[id].canCancel) return;
    delete this.runs[id];
    r.abort.abort();
    r.child?.kill();
    this.set(id, idle());
    void this.d.refresh().catch(() => undefined);
  }

  /** At quit: stops the app's own children and deletes the temp folders. An installer the system or Windows runs is left alone. */
  dispose(): void {
    this.disposed = true;
    for (const r of Object.values(this.runs)) {
      r.abort.abort();
      r.child?.kill();
      if (r.folder && !r.keepFolder && !(r.id === 'git' && this.state.git.phase === 'waiting')) {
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
      await (r.id === 'claude' ? installClaude(context) : installGit(context));
    } catch (e) {
      if (e instanceof FixFailure) {
        failed = { phase: 'failed', canCancel: false, error: e.text, ...(e.next ? { next: e.next } : {}), ...(e.detail ? { detail: e.detail.slice(0, DETAIL_MAX) } : {}) };
      } else if (this.alive(r)) {
        console.warn(`prerequisite fix failed (${r.id})`, e);
        failed = { phase: 'failed', canCancel: false, error: t('prereqFix.unexpected'), next: 'retry', detail: String((e as Error)?.message ?? e).slice(0, DETAIL_MAX) };
      }
    }
    if (r.folder && !r.keepFolder) await removeTempFolder(r.folder);
    if (!this.alive(r)) return;
    // Git, and a Claude Code run that failed before reading: what the window shows is read once more.
    if (r.id === 'git' || failed || !refreshed) await this.d.refresh().catch(() => undefined);
    if (!this.alive(r)) return;
    delete this.runs[r.id];
    this.set(r.id, failed ?? idle());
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
      timings: { pollMs: this.d.pollMs ?? TIMINGS.pollMs, waitMs: this.d.waitMs ?? TIMINGS.waitMs[r.id], installerMs: this.d.installerMs ?? TIMINGS.installerMs[r.id] },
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
      keepFolder: () => {
        r.keepFolder = true;
      },
      spawn: (file, args, opts) => this.spawn(r, file, args, opts),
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

  private spawn(r: Run, file: string, args: string[], { timeoutMs, owned, ...opts }: ProcessOptions): Promise<ProcessResult> {
    return new Promise((resolve) => {
      let output = '';
      const timers: { limit?: NodeJS.Timeout; grace?: NodeJS.Timeout } = {};
      let settled = false;
      const finish = (code: number | null, error: string | null, timedOut = false): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timers.limit);
        clearTimeout(timers.grace);
        r.child = null;
        resolve({ code, output, error, timedOut });
      };
      let child: ChildProcess;
      try {
        child = (this.d.spawner ?? spawnProcess)(file, args, opts);
      } catch (e) {
        finish(null, String((e as Error)?.message ?? e));
        return;
      }
      if (owned) r.child = child;
      const take = (chunk: Buffer | string): void => {
        output = (output + String(chunk)).slice(-OUTPUT_KEPT);
      };
      child.stdout?.on('data', take);
      child.stderr?.on('data', take);
      child.on('error', (e) => finish(null, e.message));
      child.on('close', (code) => finish(code, null));
      // Something it started may hold its output open after it ended.
      child.on('exit', (code) => {
        timers.grace = setTimeout(() => finish(code, null), 5000);
      });
      timers.limit = setTimeout(() => {
        if (owned) child.kill();
        else child.unref?.();
        finish(null, null, true);
      }, timeoutMs);
    });
  }
}
