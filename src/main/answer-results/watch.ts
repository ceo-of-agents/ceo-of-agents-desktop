// Watches one result file: tells when it has changed and then stayed the same for a moment, so a half-written file is not reported.
// The folder is watched, not the file, so a replacement by rename and a delete followed by a new file are seen. A slow look at the file
// stays on beside the watcher (a folder that is itself replaced goes silent); without a watcher that look is the only way, and is faster.
import fs from 'node:fs';
import path from 'node:path';

export interface WatchTimes {
  /** Unchanged for this long, the file is taken as written. */
  stableMs: number;
  /** How often it is looked at while it changes. */
  settleMs: number;
  /** The look beside a working watcher. */
  backupMs: number;
  /** The look when there is no watcher. */
  pollMs: number;
}

export const WATCH_TIMES: WatchTimes = { stableMs: 300, settleMs: 100, backupMs: 1000, pollMs: 250 };

export type WatchFolder = (folder: string, listener: (event: string, name: string | Buffer | null) => void) => Pick<fs.FSWatcher, 'close' | 'on'>;

const watchFolder: WatchFolder = (folder, listener) => fs.watch(folder, { persistent: false }, listener);

/** What tells two states of a file apart; `gone` when there is no file there. */
function signature(file: string): string {
  try {
    const s = fs.statSync(file, { bigint: true });
    return s.isFile() ? `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}` : 'gone';
  } catch {
    return 'gone';
  }
}

/** Starts watching `file`; `changed` is called after each change. Returns what stops it. */
export function watchFile(file: string, changed: () => void, { watch = watchFolder, times = WATCH_TIMES }: { watch?: WatchFolder; times?: WatchTimes } = {}): () => void {
  let last = signature(file);
  let pending: string | null = null;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let watcher: ReturnType<WatchFolder> | null = null;
  let stopped = false;

  const check = () => {
    if (stopped) return;
    clearTimeout(timer);
    const now = signature(file);
    if (pending === null && now === last) return;
    if (now !== pending) {
      pending = now;
      since = Date.now();
    } else if (Date.now() - since >= times.stableMs) {
      pending = null;
      if (now === last) return;
      last = now;
      try {
        changed();
      } catch (e) {
        console.error('could not report a changed file', e);
      }
      return;
    }
    timer = setTimeout(check, times.settleMs);
    timer.unref?.();
  };

  const pollEvery = (ms: number) => {
    clearInterval(poll);
    // While a change settles, its own timer does the looking.
    poll = setInterval(() => pending === null && check(), ms);
    poll.unref?.();
  };

  const closeWatcher = () => {
    try {
      watcher?.close();
    } catch {
      // already closed
    }
    watcher = null;
  };

  try {
    const name = path.basename(file);
    watcher = watch(path.dirname(file), (_event, seen) => {
      if (seen === null || String(seen) === name) check();
    });
    watcher.on('error', () => {
      closeWatcher();
      if (!stopped) pollEvery(times.pollMs);
    });
    pollEvery(times.backupMs);
  } catch {
    pollEvery(times.pollMs);
  }

  return () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(poll);
    closeWatcher();
  };
}
