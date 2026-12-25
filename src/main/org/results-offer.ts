// Hands the results of finished scheduled runs to the chief of staff's chat, so that it records them in the org. A reading
// asks (`trigger`); the message goes once the chat is idle, and counts only when its turn ended well. What goes is chosen by
// `scheduled/results.ts`, again right before it is written. Nothing of a run is logged.
import { SCHEDULED_RESULTS_PLUGIN_VERSION } from '../config';
import { resultsText, type ResultsBatch } from '../scheduled/results';
import { compareVersions, parseVersion } from '../system/version';
import type { PluginStatus } from '../../shared/types';
import { t } from '../../shared/strings';
import { INBOX_SETTLE_MS } from './inbox-offer';
import type { CheckedMessage } from './thread';

export const RESULTS_TAG = 'scheduled-results';

/** Only an installed plugin known to be new enough records what is handed to it; unknown is no. */
export const recordsResults = (plugin: PluginStatus | null | undefined): boolean =>
  plugin?.state === 'ok' && !!plugin.installed && !!parseVersion(plugin.installed) && compareVersions(plugin.installed, SCHEDULED_RESULTS_PLUGIN_VERSION) >= 0;

export interface ResultsSource {
  /** Ends what is being read and looks the account up. */
  prepare(): Promise<void>;
  /** What can go now; null when nothing is new or this org takes none. No process. */
  next(): ResultsBatch | null;
  /** Whether it can be kept that they were handed over. */
  writable(): boolean;
  handed(batch: ResultsBatch): void;
}

export interface ResultsOfferOptions {
  source: ResultsSource;
  canStart(): string | null;
  /** The chat has work going, a "!" command included. */
  working(): boolean;
  /** Something runs or waits beside the message about to be written. */
  busyBeside(): boolean;
  continuedDue(): boolean;
  inFlight(): boolean;
  send(prepare: () => CheckedMessage | null): void;
  cosName(): string;
  settleMs?: number;
}

export class ResultsOffer {
  /** Asked for and not sent or given up yet. */
  private wanted = false;
  private wasWorking = false;
  private attempting = false;
  private disposed = false;
  private timer: NodeJS.Timeout | null = null;
  /** The runs of the message on its way. */
  private sending: ResultsBatch | null = null;

  constructor(private readonly o: ResultsOfferOptions) {}

  trigger(): void {
    this.wanted = true;
    this.check();
  }

  /** The chat's state may have changed. Never sends from the caller's own stack. */
  check(): void {
    if (this.disposed) return;
    if (this.o.working()) {
      this.wasWorking = true;
      this.stopTimer();
      return;
    }
    if (!this.wanted || this.timer || this.attempting || this.o.inFlight()) return;
    // A turn Claude Code starts on its own right after another opens within a moment (see `INBOX_SETTLE_MS`).
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.wasWorking = false;
        this.attempt().catch(() => {
          this.attempting = false;
          this.wanted = false;
        });
      },
      this.wasWorking ? (this.o.settleMs ?? INBOX_SETTLE_MS) : 0,
    );
    this.timer.unref?.();
  }

  /** The turn of the message ended. A failed, stopped or never started one counts nothing: the next trigger tries again. */
  turnEnded(ok: boolean): void {
    const sent = this.sending;
    this.sending = null;
    if (ok && sent) this.o.source.handed(sent);
  }

  dispose(): void {
    this.disposed = true;
    this.stopTimer();
  }

  /** Whether to go on: else it waits for the chat (kept wanted) or is given up. */
  private may(): boolean {
    if (this.disposed || this.o.inFlight()) return false;
    if (this.o.working()) {
      this.check();
      return false;
    }
    if (this.o.canStart() !== null) return (this.wanted = false);
    // Its text must be first: wait until a later turn has ended.
    if (this.o.continuedDue()) return false;
    if (this.o.source.next()) return true;
    return (this.wanted = false);
  }

  private async attempt(): Promise<void> {
    if (!this.wanted || !this.may()) return;
    this.attempting = true;
    await this.o.source.prepare();
    this.attempting = false;
    if (!this.may()) return;
    this.wanted = false;
    if (!this.o.source.writable()) return;
    this.sending = null;
    this.o.send(() => this.message());
  }

  private message(): CheckedMessage | null {
    if (this.o.busyBeside()) {
      this.wanted = true;
      this.wasWorking = true;
      return null;
    }
    const batch = this.o.source.next();
    if (!batch || !this.o.source.writable()) return null;
    this.sending = batch;
    const count = batch.runs.length;
    const text = t(count === 1 ? 'scheduled.handed.one' : 'scheduled.handed.many', { cosName: this.o.cosName(), count });
    return { display: { kind: 'system', author: '', text }, wire: resultsText(batch.runs) };
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
