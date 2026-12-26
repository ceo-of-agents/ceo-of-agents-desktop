// What has to wait until the full screen view of a result is gone: a command that opens something else, or writing in the
// composer. While it fades out it is still a modal over an inert app, and it gives focus back to where it was.

const LAYER = '.ds-result-full-view';

/** Runs `run` once no full screen view is in the document; at once when there is none. */
export function whenFullViewGone(run: () => void): void {
  if (!document.querySelector(LAYER)) return run();
  const observer = new MutationObserver(() => {
    if (document.querySelector(LAYER)) return;
    observer.disconnect();
    // After the effects of the commit that removed it.
    setTimeout(run, 0);
  });
  observer.observe(document.body, { childList: true });
}
