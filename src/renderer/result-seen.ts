// What the window remembers of results, per org, in localStorage:
// - the version last shown beside the chat: a card says when its file changed since. A version is the file's `changedAt`; a file is told
//   by the path its link names (`resultFileKey`).
// - for opening by itself: the versions a card or a tile has shown, with the answer that showed each first, and the files closed once.
//   A file is told by the main process's `fileId`, a version by change time and size.
import { resultKey } from '../shared/results';

type SeenStore = Pick<Storage, 'getItem' | 'setItem'>;

/** Files kept per org, the oldest dropped first. */
export const SEEN_KEPT = 100;

const storageKey = (orgId: string): string => `coa.resultSeen.${orgId}`;

/** The same file written in two ways (encoded, `./`, backslashes) is one. */
export const resultFileKey = (src: string): string => resultKey(src).replace(/\\/g, '/').replace(/^(\.\/)+/, '');

function read(orgId: string, store: SeenStore): Array<[string, string]> {
  try {
    const kept: unknown = JSON.parse(store.getItem(storageKey(orgId)) ?? '[]');
    return Array.isArray(kept) ? kept.filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') : [];
  } catch {
    return [];
  }
}

export function seenResult(orgId: string, src: string, store: SeenStore = localStorage): string | null {
  const key = resultFileKey(src);
  return read(orgId, store).find(([k]) => k === key)?.[1] ?? null;
}

export function markResultSeen(orgId: string, src: string, changedAt: string, store: SeenStore = localStorage): void {
  const key = resultFileKey(src);
  const kept = read(orgId, store).filter(([k]) => k !== key);
  kept.push([key, changedAt]);
  try {
    store.setItem(storageKey(orgId), JSON.stringify(kept.slice(-SEEN_KEPT)));
  } catch {
    // Full or blocked: the card just never says "changed".
  }
}

/** Files whose shown versions are kept per org, the one longest without a new version dropped first. */
export const SHOWN_KEPT = 1000;
/** Versions kept per file, the oldest dropped first. */
export const SHOWN_VERSIONS = 4;
/** Closed files kept per org, the one closed longest ago dropped first. */
export const CLOSED_KEPT = 1000;

const shownKey = (orgId: string): string => `coa.resultShown.${orgId}`;
const closedKey = (orgId: string): string => `coa.resultClosed.${orgId}`;

export interface FileVersion {
  fileId: string;
  version: string;
}

/** Null when the file or its version is not known. */
export function fileVersion(view: { fileId?: string; changedAt?: string | null; size?: number | null }): FileVersion | null {
  return view.fileId && view.changedAt && typeof view.size === 'number' ? { fileId: view.fileId, version: `${view.changedAt} ${view.size}` } : null;
}

/** By `fileId`: each version and the entry that showed it first. */
export type ShownRecord = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** A stored list; null when the storage cannot be read or holds something else. */
function list(key: string, store?: SeenStore): unknown[] | null {
  try {
    const kept: unknown = JSON.parse((store ?? localStorage).getItem(key) ?? '[]');
    return Array.isArray(kept) ? kept : null;
  } catch {
    return null;
  }
}

function keep(key: string, value: unknown[], store?: SeenStore): boolean {
  try {
    (store ?? localStorage).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

type ShownEntry = [string, Array<[string, string]>];

const pair = (e: unknown): e is [string, unknown] => Array.isArray(e) && typeof e[0] === 'string';
const shownEntries = (kept: unknown[]): ShownEntry[] =>
  kept.flatMap((e): ShownEntry[] => (pair(e) && Array.isArray(e[1]) ? [[e[0], e[1].filter((v): v is [string, string] => pair(v) && typeof v[1] === 'string')]] : []));

export function shownRecord(orgId: string, store?: SeenStore): ShownRecord | null {
  const kept = list(shownKey(orgId), store);
  return kept && new Map(shownEntries(kept).map(([id, versions]) => [id, new Map(versions)]));
}

/** A card or a tile of `entryId` shows this version; the first answer stays. False when that cannot be remembered. */
export function markShown(orgId: string, file: FileVersion, entryId: string, store?: SeenStore): boolean {
  const kept = list(shownKey(orgId), store);
  const all = shownEntries(kept ?? []);
  const versions = all.find(([id]) => id === file.fileId)?.[1] ?? [];
  if (kept && versions.some(([v]) => v === file.version)) return true;
  const next = all.filter(([id]) => id !== file.fileId);
  next.push([file.fileId, [...versions, [file.version, entryId] as [string, string]].slice(-SHOWN_VERSIONS)]);
  // A broken value is replaced, but what it held is unknown: false this once.
  return keep(shownKey(orgId), next.slice(-SHOWN_KEPT), store) && !!kept;
}

/** The files closed once; null when that cannot be read. */
export function closedResults(orgId: string, store?: SeenStore): ReadonlySet<string> | null {
  const kept = list(closedKey(orgId), store);
  return kept && new Set(kept.filter((e): e is string => typeof e === 'string'));
}

export function markResultClosed(orgId: string, fileId: string, store?: SeenStore): void {
  const kept = (list(closedKey(orgId), store) ?? []).filter((e) => typeof e === 'string' && e !== fileId);
  keep(closedKey(orgId), [...kept, fileId].slice(-CLOSED_KEPT), store);
}
