// What one run of a fix (prereq-fix.ts) gives to the code that installs: state, cancel, its temp folder and its processes.
import type { SpawnOptions } from 'node:child_process';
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
  if (e.code === 'stall') return new FixFailure(t('prereqFix.stalled'), 'retry', e.message);
  if (e.code === 'diskFull') return new FixFailure(t('prereqFix.diskFull'), 'retry', e.message);
  if (e.code === 'write') return new FixFailure(t('prereqFix.writeFailed'), 'retry', e.message);
  if (e.code === 'mismatch' || e.code === 'blocked') return new FixFailure(t('prereqFix.mismatch'), 'retry', e.message);
  return other(e);
}

export interface ProcessResult {
  code: number | null;
  output: string;
  /** It could not start. */
  error: string | null;
  timedOut: boolean;
}

export interface ProcessOptions extends SpawnOptions {
  timeoutMs: number;
  /** True: the app's own child, stopped on timeout and quit. False: never killed by the app. */
  owned: boolean;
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
  timings: { pollMs: number; waitMs: number; installerMs: number };
  now: () => number;
  /** Throws once the run was cancelled or the app is quitting: call after every wait, before the next step. */
  ensureAlive(): void;
  set(state: PrereqFixState): void;
  progress(received: number, total: number): void;
  /** The run's private folder, made on first use and removed when the run ends. */
  folder(): string;
  /** The folder is still in use by a process the app leaves running. */
  keepFolder(): void;
  spawn(file: string, args: string[], opts: ProcessOptions): Promise<ProcessResult>;
  sleep(ms: number): Promise<void>;
  /** Reads the requirements again and answers what is there now. */
  refresh(): Promise<PrereqStatus>;
  git(): Promise<GitStatus>;
  policy(): Promise<ClaudeUpdatePolicy>;
}
