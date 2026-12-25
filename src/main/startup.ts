// The first window: it is created hidden and shown once its first frame is drawn. These helpers make sure it is shown also when that
// never comes (the page fails to load) and that a failed start says so instead of leaving a window that never appears.

/** The part of a window these helpers use. */
export interface ShowableWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  show(): void;
}

/** True when the window exists and has the focus. A destroyed window has none (and asking it throws). */
export function hasFocus(win: { isDestroyed(): boolean; isFocused(): boolean } | null): boolean {
  return !!win && !win.isDestroyed() && win.isFocused();
}

/** How long the window may stay hidden waiting for its first frame. */
export const SHOW_FALLBACK_MS = 8000;

/** Shows the window now unless it is gone or already visible. */
export function showIfHidden(win: ShowableWindow | null): void {
  if (win && !win.isDestroyed() && !win.isVisible()) win.show();
}

/** A timer that shows the window if its first frame has not shown it by then. Returns the function that stops the timer. */
export function armShowFallback(win: ShowableWindow, ms = SHOW_FALLBACK_MS, timers: { set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void } = { set: (fn, delay) => setTimeout(fn, delay), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) }): () => void {
  const id = timers.set(() => showIfHidden(win), ms);
  return () => timers.clear(id);
}

/**
 * Waits for the orgs and the page. When either fails, the window is shown first (a hidden window would leave the app running with
 * nothing on screen), `report` tells the user, and the first failure is thrown for the caller's own exit path.
 */
export async function settleStartup(win: ShowableWindow | null, orgsReady: Promise<unknown>, loaded: Promise<unknown>, report: (reason: unknown) => void | Promise<void>): Promise<void> {
  const results = await Promise.allSettled([orgsReady, loaded]);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (!failed) return;
  showIfHidden(win);
  try {
    await report(failed.reason);
  } catch {
    // reporting is best effort
  }
  throw failed.reason;
}
