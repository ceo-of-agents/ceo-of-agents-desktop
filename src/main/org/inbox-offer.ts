// Whether the chief of staff's chat offers to have the waiting inbox/ notes read (the banner above its composer). Decided here
// and nowhere else: the renderer shows the notes it is given, and none means no banner. Which notes wait at all (not on hold,
// not an open chat's) is the caller's `waiting`.
import fs from 'node:fs';
import type { InboxPendingNote } from '../../shared/types';

/**
 * How long the chief of staff must have been idle before notes are offered again (ms). A turn Claude Code starts on its own
 * right after another (a report, a finished background command) opens within a few hundred ms of the end of the last one,
 * so the banner does not flash in between; after that it still shows almost at once. The notes are read from disk again when
 * it is over, so a note deleted just before the turn ended (the hq watcher waits 200 ms) is never offered.
 */
export const INBOX_SETTLE_MS = 1500;

/** Equal while no note is added, edited or removed (path and file stamp). */
export function inboxFingerprint(notes: readonly { path: string; stamp: string }[]): string {
  return notes.map((n) => `${n.path}@${n.stamp}`).sort().join('|');
}

export interface InboxOfferOptions {
  /** Where the answered request is kept, so a restart does not offer the same notes again. */
  file: string;
  /** The chief of staff has work going: a turn, queued messages, or background work it will report on. */
  working(): boolean;
  /** The notes that wait; `fresh` reads inbox/ again instead of the last read. */
  waiting(fresh: boolean): InboxPendingNote[];
  /** The offer may have changed with no other event (the settle time is over). */
  changed(): void;
  settleMs?: number;
}

export class InboxOffer {
  /** The fingerprint of the notes of the last request the chief of staff answered. */
  private answered: string | null;
  /** The fingerprint of the notes of the request on its way. It counts only when that request's turn ends well. */
  private asking: string | null = null;
  private wasWorking = false;
  private settling: NodeJS.Timeout | null = null;

  constructor(private readonly o: InboxOfferOptions) {
    this.answered = readAnswered(o.file);
  }

  /**
   * The notes to offer now: none while the chief of staff works or has just stopped, and none when they are exactly the
   * ones it was asked about and left as they are (it keeps them on purpose).
   */
  notes(): InboxPendingNote[] {
    if (this.o.working()) {
      this.wasWorking = true;
      this.stopSettling();
      return [];
    }
    if (this.wasWorking) {
      this.wasWorking = false;
      this.settling = setTimeout(() => {
        this.settling = null;
        this.o.waiting(true);
        this.o.changed();
      }, this.o.settleMs ?? INBOX_SETTLE_MS);
      this.settling.unref?.();
    }
    if (this.settling) return [];
    const notes = this.o.waiting(false);
    return inboxFingerprint(notes) === this.answered ? [] : notes;
  }

  /** The request about these notes is going to Claude Code now. */
  sending(notes: readonly InboxPendingNote[]): void {
    this.asking = inboxFingerprint(notes);
  }

  /** The turn of the request ended. A failed or stopped one (`ok` false) keeps nothing: the notes are offered again. */
  turnEnded(ok: boolean): void {
    if (ok && this.asking !== null) {
      this.answered = this.asking;
      try {
        fs.writeFileSync(this.o.file, JSON.stringify({ answered: this.answered }) + '\n');
      } catch (e) {
        console.error('could not save the answered inbox request', e);
      }
    }
    this.asking = null;
  }

  dispose(): void {
    this.stopSettling();
  }

  private stopSettling(): void {
    if (this.settling) clearTimeout(this.settling);
    this.settling = null;
  }
}

function readAnswered(file: string): string | null {
  try {
    const v = (JSON.parse(fs.readFileSync(file, 'utf8')) as { answered?: unknown } | null)?.answered;
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}
