// The pictures of agents' answers (#272) as the window holds them: one helper feeds the tiles and the full screen. It asks by org, chat,
// entry and number, never by path, keeps what it got so a row that comes back does not load again, and asks again on `pictures-changed`.
import { useCallback, useSyncExternalStore } from 'react';
import { pictureKey } from '../shared/pictures';
import type { PictureView, ThreadId } from '../shared/types';
import { api } from './api';
import { captureReading } from './reading-position';

/** One answer: an entry of a chat, or `live`, the text being streamed. */
export interface PictureAnswer {
  orgId: string;
  threadId: ThreadId;
  entryId: string;
}

export interface PictureSlot {
  view: PictureView;
  /** The tile's `data:` URL: undefined while loading, null when it could not be read. */
  tile?: string | null;
}

export interface PictureAnswerState {
  /** By `pictureKey`. */
  slots: ReadonlyMap<string, PictureSlot>;
  /** The main process has answered for this entry: a reference with no slot has no copy. */
  loaded: boolean;
}

/** Answers kept, and full-size pictures kept, beyond those on screen. */
export const ANSWERS_KEPT = 60;
export const FULL_KEPT = 6;

const EMPTY: PictureAnswerState = { slots: new Map(), loaded: false };

interface Entry {
  at: PictureAnswer;
  state: PictureAnswerState;
  subscribers: number;
  /** A reading is in flight; `again` asks for one more after it. */
  reading: boolean;
  again: { tiles: boolean } | null;
  /** The live text it stood for is gone: the next live text starts empty. */
  ended: boolean;
}

const answers = new Map<string, Entry>();
/** Full-size pictures, by answer and number; least recently used first. */
const fulls = new Map<string, string | null>();
/** The entry that took over the last live text of each chat. */
const taken = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
let listening = false;

const chatKey = (at: PictureAnswer): string => `${at.orgId}|${at.threadId}`;
const keyOf = (at: PictureAnswer): string => `${chatKey(at)}|${at.entryId}`;

function changed(): void {
  version++;
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function listen(): void {
  if (listening) return;
  const off = api().onEvent?.((e) => {
    if (e.type !== 'pictures-changed') return;
    const at: PictureAnswer = { orgId: e.orgId, threadId: e.threadId, entryId: e.entryId };
    const entry = answers.get(keyOf(at));
    // A live text's copies do not change within its turn; an entry's last reading may replace one.
    if (entry) void refreshPictures(at, at.entryId !== 'live');
  });
  listening = !!off;
}

function entryOf(at: PictureAnswer, fresh = false): Entry {
  const key = keyOf(at);
  let entry = answers.get(key);
  if (entry && !(at.entryId === 'live' && entry.ended)) return entry;
  let state = EMPTY;
  // An answer just written takes what its live text had loaded, so its pictures do not load twice.
  const live = fresh && at.entryId !== 'live' ? answers.get(keyOf({ ...at, entryId: 'live' })) : undefined;
  if (live && live.state.slots.size > 0) {
    state = { slots: live.state.slots, loaded: false };
    live.ended = true;
    taken.set(chatKey(at), at.entryId);
    queueMicrotask(changed);
  }
  entry = { at, state, subscribers: 0, reading: false, again: null, ended: false };
  answers.set(key, entry);
  if (at.entryId === 'live') taken.delete(chatKey(at));
  if (answers.size > ANSWERS_KEPT) {
    for (const [k, old] of answers) {
      if (old.subscribers === 0 && old !== entry) answers.delete(k);
      if (answers.size <= ANSWERS_KEPT) break;
    }
  }
  return entry;
}

/** The answer a press went to, followed from its live text to the entry that took it over. */
export function currentAnswer(at: PictureAnswer): PictureAnswer {
  const entryId = at.entryId === 'live' ? taken.get(chatKey(at)) : undefined;
  return entryId ? { ...at, entryId } : at;
}

const sameSlot = (a: PictureSlot | undefined, b: PictureSlot): boolean => !!a && a.tile === b.tile && JSON.stringify(a.view) === JSON.stringify(b.view);

function publish(entry: Entry, slots: ReadonlyMap<string, PictureSlot>, loaded: boolean): void {
  const before = entry.state;
  if (before.loaded === loaded && before.slots.size === slots.size && [...slots].every(([k, s]) => sameSlot(before.slots.get(k), s))) return;
  // The tiles are about to change height: note where the reader is (restored by the answer that redraws).
  captureReading();
  entry.state = { slots, loaded };
  changed();
}

/** Reads the list of an answer again, then the tiles it misses (all of them with `tiles`). */
export async function refreshPictures(at: PictureAnswer, tiles = false): Promise<void> {
  const entry = entryOf(at);
  if (tiles) for (const k of [...fulls.keys()]) if (k.startsWith(`${keyOf(at)}|`)) fulls.delete(k);
  if (entry.reading) {
    entry.again = { tiles: tiles || !!entry.again?.tiles };
    return;
  }
  entry.reading = true;
  try {
    const views = await api().getPictures(at.orgId, at.threadId, at.entryId).catch(() => null);
    if (views) {
      const slots = new Map<string, PictureSlot>();
      for (const view of views) {
        const key = pictureKey(view);
        // The tile shown stays while a new one is read.
        const tile = view.status === 'ready' ? entry.state.slots.get(key)?.tile : undefined;
        slots.set(key, tile === undefined ? { view } : { view, tile });
      }
      publish(entry, slots, true);
    } else publish(entry, entry.state.slots, true);
    for (const [key, slot] of entry.state.slots) {
      if (slot.view.status !== 'ready' || (!tiles && typeof slot.tile === 'string')) continue;
      const tile = await api().getPicture(at.orgId, at.threadId, at.entryId, slot.view.n, 'tile').catch(() => null);
      const now = entry.state.slots.get(key);
      if (now?.view.status === 'ready') publish(entry, new Map(entry.state.slots).set(key, { view: now.view, tile }), true);
    }
  } finally {
    entry.reading = false;
    const again = entry.again;
    entry.again = null;
    if (again) void refreshPictures(at, again.tiles);
  }
}

/** The pictures of an answer, loaded while the component is there. `fresh`: the answer was written while the chat was open. */
export function usePictureAnswer(at: PictureAnswer, fresh: boolean, wanted: boolean): PictureAnswerState {
  const { orgId, threadId, entryId } = at;
  const sub = useCallback(
    (listener: () => void) => {
      if (!wanted) return () => undefined;
      const mine = { orgId, threadId, entryId };
      listen();
      const entry = entryOf(mine);
      entry.subscribers++;
      const off = subscribe(listener);
      void refreshPictures(mine);
      return () => {
        off();
        entry.subscribers--;
        if (entryId === 'live' && entry.subscribers === 0) entry.ended = true;
      };
    },
    [orgId, threadId, entryId, wanted],
  );
  return useSyncExternalStore(sub, () => (wanted ? entryOf(at, fresh).state : EMPTY));
}

/** Re-renders on any change; for the full screen, which may outlive the row it was opened from. */
export function usePicturesVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

export function pictureState(at: PictureAnswer): PictureAnswerState {
  return answers.get(keyOf(at))?.state ?? EMPTY;
}

/** The full-size copy, when it was read: undefined while not, null when there is none. */
export function fullPicture(at: PictureAnswer, n: number): string | null | undefined {
  return fulls.get(`${keyOf(at)}|${n}`);
}

export async function loadFullPicture(at: PictureAnswer, n: number): Promise<void> {
  const key = `${keyOf(at)}|${n}`;
  const hit = fulls.get(key);
  if (hit !== undefined) {
    fulls.delete(key);
    fulls.set(key, hit);
    return;
  }
  const url = await api().getPicture(at.orgId, at.threadId, at.entryId, n, 'full').catch(() => null);
  fulls.delete(key);
  fulls.set(key, url);
  while (fulls.size > FULL_KEPT) fulls.delete(fulls.keys().next().value as string);
  changed();
}

/** For tests. */
export function resetPictures(): void {
  answers.clear();
  fulls.clear();
  taken.clear();
  listeners.clear();
  listening = false;
  version = 0;
}
