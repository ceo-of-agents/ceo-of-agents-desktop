import { execFile } from 'node:child_process';

export interface KillTreeOptions {
  platform?: NodeJS.Platform;
  /** `process.kill` (tests). */
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  /** Windows: ends the process tree of `pid` (tests; default `taskkill /pid <pid> /T /F`). */
  taskkill?: (pid: number) => void;
}

function defaultTaskkill(pid: number): void {
  // "Not found" (the process is already gone) and any other failure are ignored: this is best effort.
  execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined).on('error', () => undefined);
}

/**
 * Signals the process group a detached child leads (macOS), or ends its whole tree (Windows: `taskkill /T /F`, which has no
 * graceful signal). Returns false when the group could not be signalled, so the caller can fall back to the child alone.
 */
export function killTree(pid: number, signal: NodeJS.Signals, o: KillTreeOptions = {}): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  if ((o.platform ?? process.platform) === 'win32') {
    (o.taskkill ?? defaultTaskkill)(pid);
    return true;
  }
  try {
    (o.kill ?? ((p, s) => void process.kill(p, s)))(-pid, signal);
    return true;
  } catch {
    return false;
  }
}
