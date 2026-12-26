// The results of agents' answers as the window holds them: one helper feeds the cards and the links. It asks by org, chat and entry,
// never by path, keeps what it got so a row that comes back does not load again, and asks again on mount, when a turn ends
// (`refreshChatResults`), when the window gets focus and on `result-changed`. It never polls.
import { useCallback, useSyncExternalStore } from 'react';
import type { ResultView, ThreadId } from '../shared/types';
import { api } from './api';
import { captureReading } from './reading-position';

export interface ResultAnswerAt {
  orgId: string;
  threadId: ThreadId;
  entryId: string;
}

export interface ResultAnswerState {
  /** Null until the main process has answered. */
  views: readonly ResultView[] | null;
  /** "Show {n} more" was pressed. */
  expanded: boolean;
}

/** Answers kept beyond those on screen. */
export const RESULT_ANSWERS_KEPT = 60;

const EMPTY: ResultAnswerState = { views: null, expanded: false };

interface Entry {
  at: ResultAnswerAt;
  state: ResultAnswerState;
  subscribers: number;
  reading: boolean;
  again: boolean;
}

const answers = new Map<string, Entry>();
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

const keyOf = (at: ResultAnswerAt): string => `${at.orgId}|${at.threadId}|${at.entryId}`;

function changed(): void {
  for (const l of [...listeners]) l();
}

function entryOf(at: ResultAnswerAt): Entry {
  const key = keyOf(at);
  let entry = answers.get(key);
  if (entry) return entry;
  entry = { at, state: EMPTY, subscribers: 0, reading: false, again: false };
  answers.set(key, entry);
  if (answers.size > RESULT_ANSWERS_KEPT) {
    for (const [k, old] of answers) {
      if (old.subscribers === 0 && old !== entry) answers.delete(k);
      if (answers.size <= RESULT_ANSWERS_KEPT) break;
    }
  }
  return entry;
}

function publish(entry: Entry, state: ResultAnswerState): void {
  if (JSON.stringify(entry.state) === JSON.stringify(state)) return;
  // The cards may change height: note where the reader is (restored by the answer that redraws).
  captureReading();
  entry.state = state;
  changed();
}

export async function refreshResults(at: ResultAnswerAt): Promise<void> {
  const entry = entryOf(at);
  if (entry.reading) {
    entry.again = true;
    return;
  }
  entry.reading = true;
  try {
    const views = await api().getResults(at.orgId, at.threadId, at.entryId).catch(() => null);
    if (views) publish(entry, { ...entry.state, views });
  } finally {
    entry.reading = false;
    const again = entry.again;
    entry.again = false;
    if (again) void refreshResults(at);
  }
}

/** The answers on screen, of one chat or of all. */
function refreshShown(match: (at: ResultAnswerAt) => boolean): void {
  for (const entry of [...answers.values()]) if (entry.subscribers > 0 && match(entry.at)) void refreshResults(entry.at);
}

/** A turn of the chat ended: its files may have changed. */
export const refreshChatResults = (orgId: string, threadId: ThreadId): void => refreshShown((at) => at.orgId === orgId && at.threadId === threadId);

export function expandResults(at: ResultAnswerAt): void {
  const entry = entryOf(at);
  publish(entry, { ...entry.state, expanded: true });
}

function listen(): void {
  if (stop) return;
  const off = api().onEvent?.((e) => {
    if (e.type === 'result-changed') refreshShown((at) => at.orgId === e.orgId && at.threadId === e.threadId && at.entryId === e.entryId);
  });
  const focus = () => refreshShown(() => true);
  window.addEventListener('focus', focus);
  stop = () => {
    off?.();
    window.removeEventListener('focus', focus);
  };
}

/** The results of an answer, asked for while the component is there. Not `wanted`: nothing is asked. */
export function useResultAnswer(at: ResultAnswerAt, wanted: boolean): ResultAnswerState {
  const { orgId, threadId, entryId } = at;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!wanted) return () => undefined;
      const mine = { orgId, threadId, entryId };
      listen();
      const entry = entryOf(mine);
      entry.subscribers++;
      listeners.add(listener);
      void refreshResults(mine);
      return () => {
        listeners.delete(listener);
        entry.subscribers--;
      };
    },
    [orgId, threadId, entryId, wanted],
  );
  // The third is for a render with no window (a static one in tests): nothing has been asked there.
  return useSyncExternalStore(subscribe, () => (wanted ? entryOf(at).state : EMPTY), () => EMPTY);
}

/** For tests. */
export function resetResults(): void {
  stop?.();
  stop = null;
  answers.clear();
  listeners.clear();
}
