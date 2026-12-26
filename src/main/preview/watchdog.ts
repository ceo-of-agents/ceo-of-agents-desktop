// Ends a page that stops answering or grows too big. No Electron.

export interface WatchdogPage {
  /** Settles when the page's main thread runs it. */
  ping(): Promise<unknown>;
  /** null while unknown. */
  memoryBytes(): number | null;
  /** The first load has ended. */
  loaded(): boolean;
  end(reason: 'frozen' | 'memory'): void;
}

export interface WatchdogLimits {
  memoryCapBytes: number;
  pingMs: number;
  /** A ping unanswered this long ends the page. Not shorter: on a busy computer a page that is only slow is silent for seconds. */
  freezeMs: number;
  /** The same while the page loads: laying out a large page keeps its thread busy for seconds. */
  loadFreezeMs: number;
}

export const WATCHDOG_DEFAULTS: WatchdogLimits = { memoryCapBytes: 1.2 * 1024 ** 3, pingMs: 1000, freezeMs: 5000, loadFreezeMs: 15_000 };

const TICK_MS = 250;

/** Returns the function that stops it. */
export function startWatchdog(page: WatchdogPage, limits: WatchdogLimits): () => void {
  let pingedAt: number | null = null;
  let lastPing = 0;
  let lastTick = Date.now();
  let wasLoaded = false;
  const stop = (): void => clearInterval(timer);
  const end = (reason: 'frozen' | 'memory'): void => {
    stop();
    page.end(reason);
  };
  const timer: NodeJS.Timeout = setInterval(() => {
    const now = Date.now();
    const late = now - lastTick > 4 * TICK_MS;
    lastTick = now;
    const memory = page.memoryBytes();
    if (memory !== null && memory > limits.memoryCapBytes) return end('memory');
    const loaded = page.loaded();
    // The clock of a ping starts again when the load ends, and when this process itself was held (sleep, a long task): the
    // answer may be waiting in our own queue.
    if (pingedAt !== null && (late || loaded !== wasLoaded)) pingedAt = now;
    wasLoaded = loaded;
    if (pingedAt !== null) {
      if (now - pingedAt >= (loaded ? limits.freezeMs : limits.loadFreezeMs)) end('frozen');
      return;
    }
    if (now - lastPing < limits.pingMs) return;
    pingedAt = lastPing = now;
    const answered = (): void => {
      pingedAt = null;
    };
    page.ping().then(answered, answered);
  }, TICK_MS);
  timer.unref?.();
  return stop;
}
