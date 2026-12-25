// How the app's content-addressed stores keep a file (images, answer pictures): written atomically, and a file that is already there gets
// a fresh time, because a clean-up's grace period counts from it. No modes of their own: the process's defaults.
import fs from 'node:fs';
import path from 'node:path';

/** How long `RecentUse` remembers an id (ms); older entries are dropped. Longer than any clean-up grace period in use. */
const RECENT_KEEP_MS = 60 * 60 * 1000;

/** Writes (or replaces) `file` through a temporary file of this process (`<file>.<pid>.tmp`). */
export function writeAtomic(file: string, data: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/** Keeps a file named by its content: not written again when it is there, only its time refreshed; written when it is gone. */
export function keepFile(file: string, bytes: Uint8Array, nowMs: number = Date.now()): void {
  try {
    const now = new Date(nowMs);
    fs.utimesSync(file, now, now);
  } catch (e) {
    // Missing: write it. Any other failure: the file is there, only its time is not refreshed (`RecentUse` covers it).
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') writeAtomic(file, bytes);
  }
}

/** The ids this process stored (or stored again) and when (ms): a clean-up skips them even if the file's time could not be refreshed. */
export class RecentUse {
  private readonly at = new Map<string, number>();

  mark(id: string, now: number = Date.now()): void {
    for (const [other, at] of this.at) if (now - at >= RECENT_KEEP_MS) this.at.delete(other);
    this.at.set(id, now);
  }

  /** True when the id was stored less than `withinMs` before `now`. */
  within(id: string, withinMs: number, now: number = Date.now()): boolean {
    const at = this.at.get(id);
    return at !== undefined && now - at < withinMs;
  }
}
