// The version of each result last shown beside the chat, per org, in localStorage: a card says when its file changed since.
// A version is the file's `changedAt`; a file is told by the path its link names (`resultFileKey`).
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
