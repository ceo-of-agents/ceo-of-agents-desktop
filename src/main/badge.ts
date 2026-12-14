/** A badge count the renderer sent: a whole number from 0 up to 99, anything else is 0. */
export function sanitizeBadgeCount(count: unknown): number {
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? Math.min(count, 99) : 0;
}

/** Sets the app badge (the dock on macOS, the launcher on some Linux desktops; Electron ignores it where there is none). */
export function applyBadgeCount(app: { setBadgeCount(count: number): boolean }, count: unknown): void {
  app.setBadgeCount(sanitizeBadgeCount(count));
}
