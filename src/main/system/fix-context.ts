// What one run of a fix (prereq-fix.ts) gives to the code that installs: state, cancel, its temp folder and its processes.
import { t } from '../../shared/strings';
import type { GitStatus, PrereqFixNext, PrereqFixState, PrereqStatus } from '../../shared/types';
import type { ClaudeUpdatePolicy } from './claude-update-policy';
import type { Runner } from './exec';
import type { GIT_FOR_WINDOWS } from './git-pin';
import { DownloadFailure, type Hop } from './verified-download';

/** A fix that ends in `failed`: a plain sentence, what can be done next and the raw reason. */
export class FixFailure extends Error {
  constructor(
    readonly text: string,
    readonly next?: PrereqFixNext,
    readonly detail?: string,
  ) {
    super(text);
  }
}

/** The failures that mean the same for every download. */
export function downloadFailed(e: unknown, other: (e: DownloadFailure) => FixFailure): unknown {
  if (!(e instanceof DownloadFailure)) return e;
  if (e.code === 'offline') return new FixFailure(t('prereqFix.offline'), 'retry', e.message);
  if (e.code === 'certificate') return new FixFailure(t('prereqFix.certificate'), 'retry', e.message);
  if (e.code === 'stall') return new FixFailure(t('prereqFix.stalled'), 'retry', e.message);
  if (e.code === 'diskFull') return new FixFailure(t('prereqFix.diskFull'), 'retry', e.message);
  if (e.code === 'write') return new FixFailure(t('prereqFix.writeFailed'), 'retry', e.message);
  if (e.code === 'mismatch' || e.code === 'blocked') return new FixFailure(t('prereqFix.mismatch'), 'retry', e.message);
  return other(e);
}

export interface ProcessResult {
  code: number | null;
  /** The end of what it said, when it was kept. */
  output: string;
  /** It could not start. */
  error: string | null;
}

export interface InstallerOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  windowsHide: boolean;
  /** Keep what it says, in a file of its folder. */
  output: boolean;
}

export interface FixContext {
  platform: NodeJS.Platform;
  /** The computer is ARM, also when the app runs translated. */
  arm: boolean;
  env: () => NodeJS.ProcessEnv;
  runner: Runner;
  hop: Hop;
  stallMs?: number;
  signal: AbortSignal;
  gitPin: typeof GIT_FOR_WINDOWS;
  timings: { pollMs: number; waitMs: number };
  now: () => number;
  /** Throws once the run was cancelled or the app is quitting: call after every wait, before the next step. */
  ensureAlive(): void;
  set(state: PrereqFixState): void;
  progress(received: number, total: number): void;
  /** The run's private folder, made on first use and removed when the run ends (or, once an installer runs in it, when that ends). */
  folder(): string;
  /** Starts this fix's installer, detached: the app never kills it. It takes the run's folder. */
  startInstaller(file: string, args: string[], opts: InstallerOptions): void;
  /** Waits for this fix's running installer; `slow` at the waiting limit (it goes on). Throws once the run is stopped. */
  waitInstaller(): Promise<ProcessResult | 'slow'>;
  sleep(ms: number): Promise<void>;
  /** Reads the requirements again and answers what is there now. */
  refresh(): Promise<PrereqStatus>;
  git(): Promise<GitStatus>;
  policy(): Promise<ClaudeUpdatePolicy>;
}
