// Opening a result by itself (only with the preview of results on): called once when a turn ends in the chat on screen. It reads what
// the turn's answer holds, asks `result-auto.ts` and opens it as a press does, never taking the focus. If the person does anything
// while it reads, it is dropped for good.
import { resultRefs } from '../shared/results';
import type { PictureView, ResultView, ThreadEntry, ThreadId } from '../shared/types';
import { cardRefs } from './AnswerResults';
import { api } from './api';
import { resultAction } from './result-logic';
import { autoOpenBlock, placeBlock, type AutoOpenPlace } from './result-auto';
import { closedResults, fileVersion, markShown, shownRecord, type FileVersion } from './result-seen';

/** Pictures still being read after this are not waited for. */
export const AUTO_OPEN_WAIT_MS = 20_000;

export type AutoOpenPick =
  | { kind: 'result'; entry: ThreadEntry; view: ResultView; src: string }
  | { kind: 'picture'; entry: ThreadEntry; view: PictureView };

export interface AutoOpenHost {
  orgId: string;
  threadId: ThreadId;
  /** The side area shows pages. */
  pages: boolean;
  /** The assistant entries of the turn that ended. */
  entries: readonly ThreadEntry[];
  failed: boolean;
  /** The window as it is now. */
  place(): AutoOpenPlace;
  open(pick: AutoOpenPick): void;
}

interface Found {
  fileId?: string;
  openable: boolean;
  versions: FileVersion[];
  pick?: AutoOpenPick;
}

/** Cards and tiles of the turn as the chat draws them, one for each file. */
function collect(host: AutoOpenHost, read: Array<{ entry: ThreadEntry; results: ResultView[]; pictures: PictureView[] }>): Found[] {
  const found: Found[] = [];
  const add = (one: Found) => {
    const had = one.fileId ? found.find((f) => f.fileId === one.fileId) : undefined;
    if (!had) return found.push(one);
    had.versions.push(...one.versions);
    if (!had.openable && one.openable) Object.assign(had, { openable: true, pick: one.pick });
  };
  for (const { entry, results, pictures } of read) {
    for (const ref of cardRefs(entry.text, !!entry.pictures)) {
      const view = results.find((v) => v.n === ref.n);
      const version = view && fileVersion(view);
      const openable = !!view && view.state === 'ok' && resultAction(view, host.pages) === 'panel';
      add({ fileId: view?.fileId, openable, versions: version ? [version] : [], ...(view ? { pick: { kind: 'result', entry, view, src: ref.src } } : {}) });
    }
    for (const view of pictures) {
      // A picture with a problem does not open and does not count.
      if (view.status === 'problem') continue;
      const version = fileVersion(view);
      add({ fileId: view.fileId, openable: view.status === 'ready', versions: version ? [version] : [], pick: { kind: 'picture', entry, view } });
    }
  }
  return found;
}

/** Returns the function that drops it (a new turn, another chat). */
export function autoOpenResult(host: AutoOpenHost): () => void {
  const { orgId, threadId, entries } = host;
  const named = entries.filter((e) => e.pictures || resultRefs(e.text).length > 0);
  if (named.length === 0 || host.failed || placeBlock(host.place())) return () => undefined;
  // As it is now: what older cards draw from here on is not "before".
  const shown = shownRecord(orgId);

  let done = false;
  let wake: (() => void) | null = null;
  let told = 0;
  const acts = ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input', 'compositionstart', 'paste', 'drop'];
  const off = api().onEvent?.((e) => {
    if (e.type !== 'pictures-changed' || e.orgId !== orgId || e.threadId !== threadId) return;
    told++;
    wake?.();
  });
  const stop = () => {
    if (done) return;
    done = true;
    off?.();
    clearTimeout(timer);
    for (const name of acts) window.removeEventListener(name, stop, true);
    window.removeEventListener('blur', stop);
    wake?.();
  };
  const timer = setTimeout(stop, AUTO_OPEN_WAIT_MS);
  for (const name of acts) window.addEventListener(name, stop, true);
  window.addEventListener('blur', stop);

  const pictures = async (entry: ThreadEntry): Promise<PictureView[]> => {
    if (!entry.pictures) return [];
    for (;;) {
      const before = told;
      const views = await api().getPictures(orgId, threadId, entry.id);
      if (done || !views.some((v) => v.status === 'making')) return views;
      if (told === before) await new Promise<void>((resolve) => (wake = resolve));
      wake = null;
      if (done) return views;
    }
  };

  void (async () => {
    const read = await Promise.all(
      named.map(async (entry) => ({
        entry,
        results: resultRefs(entry.text).length > 0 ? await api().getResults(orgId, threadId, entry.id) : [],
        pictures: await pictures(entry),
      })),
    );
    if (done) return;
    const results = collect(host, read);
    const block = autoOpenBlock(host.place(), {
      turnFailed: host.failed,
      entries: new Set(entries.map((e) => e.id)),
      results,
      shown,
      closed: closedResults(orgId),
    });
    const one = results[0];
    // Remembered before it opens: what cannot be remembered never opens.
    if (!block && one.pick && one.versions.every((v) => markShown(orgId, v, one.pick!.entry.id))) host.open(one.pick);
  })()
    .catch((e: unknown) => console.error('could not open a result', e))
    .finally(stop);
  return stop;
}

let composing = false;

export const isComposing = (): boolean => composing;

/** Follows the input method while a chat that may open results is on screen. */
export function watchComposing(): () => void {
  const start = () => (composing = true);
  const end = () => (composing = false);
  window.addEventListener('compositionstart', start, true);
  window.addEventListener('compositionend', end, true);
  return () => {
    window.removeEventListener('compositionstart', start, true);
    window.removeEventListener('compositionend', end, true);
    composing = false;
  };
}
