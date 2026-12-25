// Records the results of finished scheduled runs in the org. A reading asks (`trigger`); once the chief of staff's chat is
// idle the runs go to the locked recording (the chat can be used meanwhile), and what it words is written once the chat is
// idle again, for the runs that can still go then. Nothing is sent to the chat's session. Nothing of a run is logged.
import { SCHEDULED_RESULTS_PLUGIN_VERSION } from '../config';
import { draftBatch, writeDraft } from '../scheduled/recorder';
import type { RecorderResult } from '../scheduled/recorder-run';
import type { ResultRun, ResultsBatch } from '../scheduled/results';
import type { ScheduledTasks } from '../scheduled/service';
import { compareVersions, parseVersion } from '../system/version';
import type { PluginStatus } from '../../shared/types';
import { INBOX_SETTLE_MS } from './inbox-offer';

/** Only an installed plugin known to be new enough accepts what the app records; unknown is no. */
export const recordsResults = (plugin: PluginStatus | null | undefined): boolean =>
  plugin?.state === 'ok' && !!plugin.installed && !!parseVersion(plugin.installed) && compareVersions(plugin.installed, SCHEDULED_RESULTS_PLUGIN_VERSION) >= 0;

/**
 * Writes, for the runs that can still go, and gives the ones now in the org; `stop` when the process or its answer failed,
 * so that no other is started in this attempt. Synchronous.
 */
export type Commit = (still: ResultsBatch) => { done: ResultRun[]; stop: boolean };

const keyOf = (run: ResultRun): string => `${run.task_id}\n${run.run_id}`;

export interface ResultsSource {
  /** Ends what is being read and looks the account up. */
  prepare(): Promise<void>;
  /** What can go now, leaving out the tasks in `skip`; null when nothing is new or this org takes none. No process. */
  next(skip?: ReadonlySet<string>): ResultsBatch | null;
  /** How many runs can go now. */
  waiting(): number;
  /** Whether it can be kept that they were recorded. */
  writable(): boolean;
  draft(batch: ResultsBatch, signal: AbortSignal): Promise<Commit>;
}

export interface SourceOptions {
  orgId: string;
  scheduled: Pick<ScheduledTasks, 'idle' | 'confirmAccount' | 'newResults' | 'waitingResults' | 'canRecordResults' | 'resultsRecorded'>;
  /** The org's plugin accepts what the app records. */
  gated(): boolean;
  hq(): string | null;
  /** The locked process (`recorder-run.ts`). */
  run(hq: string, prompt: string, signal: AbortSignal): Promise<RecorderResult>;
  now?(): Date;
}

export function resultsSource({ orgId, scheduled, gated, hq, run, now = () => new Date() }: SourceOptions): ResultsSource {
  return {
    prepare: async () => {
      await scheduled.idle();
      await scheduled.confirmAccount();
    },
    next: (skip) => (gated() ? scheduled.newResults(orgId, skip) : null),
    waiting: () => (gated() ? scheduled.waitingResults(orgId) : 0),
    writable: () => scheduled.canRecordResults(orgId),
    draft: async (batch, signal) => {
      const folder = hq();
      if (folder === null) return () => ({ done: [], stop: true });
      const draft = await draftBatch(folder, batch.runs, (prompt) => run(folder, prompt, signal));
      return (still) => {
        const done = writeDraft(folder, draft, still.runs, now());
        if (done.length) scheduled.resultsRecorded(orgId, done, still.since);
        return { done, stop: draft.blocked.size > 0 };
      };
    },
  };
}

export interface ResultsRecorderOptions {
  source: ResultsSource;
  canStart(): string | null;
  /** The chat has work going, a "!" command included. */
  working(): boolean;
  /** Runs were recorded: the chat's line. */
  recorded(runs: ResultRun[]): void;
  /** What `state` gives is not what it was. */
  changed?(): void;
  settleMs?: number;
}

export class ResultsRecorder {
  private wanted = false;
  private wasWorking = false;
  private disposed = false;
  /** The last attempt left something unrecorded. */
  private failed = false;
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private idleWaiter: (() => void) | null = null;
  private readonly abort = new AbortController();

  constructor(private readonly o: ResultsRecorderOptions) {}

  trigger(): void {
    this.wanted = true;
    this.start();
  }

  /** "Try again": false at once when it cannot start now; else true when the attempt ended with nothing left. */
  async now(): Promise<boolean> {
    if (this.disposed || this.o.working() || this.o.canStart() !== null) return false;
    this.wasWorking = false;
    this.trigger();
    await this.running;
    return !this.disposed && this.o.source.waiting() === 0;
  }

  /** `count` is above 0 only after an attempt that failed. */
  state(): { count: number; busy: boolean } {
    return { count: this.failed && !this.disposed ? this.o.source.waiting() : 0, busy: this.running !== null };
  }

  /** The chat's state may have changed. Never goes on from the caller's own stack. */
  check(): void {
    if (this.o.working()) {
      this.wasWorking = true;
      this.stopTimer();
      return;
    }
    if (!this.idleWaiter || this.timer) return;
    // A turn Claude Code starts on its own right after another opens within a moment (see `INBOX_SETTLE_MS`).
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.wasWorking = false;
        this.wake();
      },
      this.wasWorking ? (this.o.settleMs ?? INBOX_SETTLE_MS) : 0,
    );
    this.timer.unref?.();
  }

  /** Stops a process under way; nothing is written after. */
  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.stopTimer();
    this.wake();
  }

  private wake(): void {
    const waiter = this.idleWaiter;
    this.idleWaiter = null;
    waiter?.();
  }

  /** Once the chat is idle and settled; false when disposed meanwhile. */
  private async idle(): Promise<boolean> {
    while (!this.disposed && (this.o.working() || this.wasWorking)) {
      await new Promise<void>((resolve) => {
        this.idleWaiter = resolve;
        this.check();
      });
    }
    return !this.disposed;
  }

  private start(): void {
    if (this.disposed || this.running) return;
    this.running = this.loop()
      .catch(() => {
        this.failed = true;
        this.wanted = false;
      })
      .finally(() => {
        this.running = null;
        if (this.disposed) return;
        this.o.changed?.();
        if (this.wanted) this.start();
      });
  }

  private async loop(): Promise<void> {
    const { source } = this.o;
    // Tasks with a run that was not recorded in this attempt: left out of its later batches, so that they hold no other back.
    const skip = new Set<string>();
    let started = false;
    while (this.wanted) {
      if (!(await this.idle()) || this.o.canStart() !== null) break;
      await source.prepare();
      if (!(await this.idle())) return;
      this.wanted = false;
      if (!started) this.failed = false;
      started = true;
      if (!source.writable()) {
        if (source.waiting() > 0) this.failed = true;
        return;
      }
      const batch = source.next(skip);
      if (!batch) return;
      this.o.changed?.();
      const commit = await source.draft(batch, this.abort.signal);
      if (this.disposed) return;
      await source.prepare();
      if (!(await this.idle())) return;
      // Asked again right before the writing: the account, the org and the tasks may not be what they were.
      const still = source.next(skip);
      if (!still) return;
      const asked = new Set(batch.runs.map(keyOf));
      const runs = still.runs.filter((r) => asked.has(keyOf(r)));
      if (runs.length === 0) return;
      const { done, stop } = commit({ runs, since: still.since });
      const written = new Set(done.map(keyOf));
      for (const run of runs) {
        if (written.has(keyOf(run))) continue;
        this.failed = true;
        skip.add(run.task_id);
      }
      if (done.length) this.o.recorded(done);
      if (stop) break;
      // Each round recorded something or left a task out, so this ends.
      if (source.next(skip)) this.wanted = true;
    }
    this.wanted = false;
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
