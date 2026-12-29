/** What is read again when the user comes back: on window focus, and when the computer wakes (file events may be lost). */
export function refreshOnReturn(
  win: { on(event: 'focus', listener: () => void): unknown },
  power: { on(event: 'resume', listener: () => void): unknown },
  orgs: { refreshStalePlugin(): void; refreshActiveView(): void },
): void {
  win.on('focus', () => {
    orgs.refreshStalePlugin();
    orgs.refreshActiveView();
  });
  power.on('resume', () => orgs.refreshActiveView());
}
