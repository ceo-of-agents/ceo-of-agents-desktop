// The file of the result shown beside the chat: its view and content as last read, kept in memory so it stays when the window shows
// another org or when its chat is closed (the main process then knows nothing of it, which is not "the file is gone"). The old content
// stays until the new one is ready; an answer to an earlier request is ignored.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { ResultContent, ResultView } from '../shared/types';
import { api } from './api';
import type { ResultAddress } from './result-panel';

export type ResultShownContent = Exclude<ResultContent, { kind: 'none' }>;

export interface ResultShown {
  view: ResultView | null;
  content: ResultShownContent | null;
  /** The file disappeared while it was shown: the content is the last one read. */
  gone: boolean;
  /** The reading failed with nothing read before: said as a file that cannot be read. */
  failed?: true;
}

/** Results kept besides the one on screen. */
export const RESULT_CONTENTS_KEPT = 12;

const NOTHING: ResultShown = { view: null, content: null, gone: false };

interface Entry {
  state: ResultShown;
  /** Grows with every reading: only the last one is applied. */
  seq: number;
}

const kept = new Map<string, Entry>();
const listeners = new Set<() => void>();
/** Called before what is shown changes, so the view can note where the reader is. */
let beforeChange: (() => void) | null = null;

export const resultKeyOf = (a: ResultAddress): string => `${a.orgId}|${a.threadId}|${a.entryId}|${a.n}`;

function entryOf(address: ResultAddress): Entry {
  const key = resultKeyOf(address);
  let entry = kept.get(key);
  if (entry) return entry;
  entry = { state: NOTHING, seq: 0 };
  kept.set(key, entry);
  while (kept.size > RESULT_CONTENTS_KEPT) kept.delete(kept.keys().next().value as string);
  return entry;
}

function publish(entry: Entry, state: ResultShown): void {
  if (JSON.stringify(entry.state) === JSON.stringify(state)) return;
  beforeChange?.();
  entry.state = state;
  for (const l of [...listeners]) l();
}

export async function loadResult(address: ResultAddress): Promise<void> {
  const entry = entryOf(address);
  const mine = ++entry.seq;
  const { orgId, threadId, entryId, n } = address;
  // A failed reading keeps what is shown; with nothing shown it is said, not left loading.
  const fail = (view: ResultView | null) => {
    if (!entry.state.content) publish(entry, { view, content: null, gone: false, failed: true });
  };
  const views = await api().getResults(orgId, threadId, entryId).catch(() => null);
  if (entry.seq !== mine) return;
  if (!views) {
    // A message already there (too large, not found) stays.
    if (!entry.state.view) fail(null);
    return;
  }
  const view = views.find((v) => v.n === n);
  if (!view) {
    // A closed chat: keep what was read. With nothing read there is nothing to show.
    if (!entry.state.content && !entry.state.view) publish(entry, { view: { n, title: '', fileName: '', kind: 'document', state: 'missing', size: null, changedAt: null, opens: 'none' }, content: null, gone: false });
    return;
  }
  const had = entry.state.content;
  if (view.state === 'missing' && had) return publish(entry, { ...entry.state, gone: true });
  if (view.state !== 'ok') return publish(entry, { view, content: null, gone: false });
  const content = await api().readResult(orgId, threadId, entryId, n).catch(() => null);
  if (entry.seq !== mine) return;
  if (!content) return fail(view);
  if (content.kind !== 'none') return publish(entry, { view, content, gone: false });
  // Gone between the two questions: the watcher says so again. Anything else is said as it is.
  if (content.state === 'missing' && had) return;
  publish(entry, { view: { ...view, state: content.state === 'ok' ? 'unreadable' : content.state }, content: null, gone: false });
}

/** The result shown, read and followed while the component is there; null shows nothing and watches nothing. */
export function useResultContent(address: ResultAddress | null, hold: () => void): ResultShown {
  const key = address ? resultKeyOf(address) : '';
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
  useEffect(() => {
    beforeChange = hold;
    return () => void (beforeChange = null);
  }, [hold]);
  useEffect(() => {
    if (!address) return;
    const read = () => void loadResult(address);
    const off = api().onEvent?.((e) => {
      if (e.type === 'result-changed' && e.orgId === address.orgId && e.threadId === address.threadId && e.entryId === address.entryId && e.n === address.n) read();
    });
    window.addEventListener('focus', read);
    // Watched before it is read, so a change between the two is not lost.
    void api().watchResult(address.orgId, address.threadId, address.entryId, address.n)?.catch(() => false);
    read();
    return () => {
      off?.();
      window.removeEventListener('focus', read);
      void api().unwatchResult()?.catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the address
  }, [key]);
  return useSyncExternalStore(subscribe, () => (address ? (kept.get(key)?.state ?? NOTHING) : NOTHING), () => NOTHING);
}

/** For tests. */
export function resetResultContents(): void {
  kept.clear();
  listeners.clear();
  beforeChange = null;
}
