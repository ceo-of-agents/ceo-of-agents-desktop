// The notes set aside whose line was closed, per org, in localStorage: a note is told by its id and the version of its
// content, so a changed one shows again. With a broken or blocked store it is remembered until the app closes.
import type { HeldNoteInfo } from '../shared/types';

type HiddenStore = Pick<Storage, 'getItem' | 'setItem'>;

/** Versions kept per org, the oldest dropped first. */
export const HIDDEN_KEPT = 500;

const storageKey = (orgId: string): string => `coa.heldHidden.${orgId}`;
/** What was closed in this run: it holds when the store cannot. */
const run = new Map<string, string[]>();

export const hiddenKey = (note: HeldNoteInfo): string => `${note.id} ${note.version}`;

function stored(orgId: string, store?: HiddenStore): string[] {
  try {
    const kept: unknown = JSON.parse((store ?? localStorage).getItem(storageKey(orgId)) ?? '[]');
    return Array.isArray(kept) ? kept.filter((e): e is string => typeof e === 'string') : [];
  } catch {
    return [];
  }
}

export function hiddenHeld(orgId: string, store?: HiddenStore): ReadonlySet<string> {
  return new Set([...stored(orgId, store), ...(run.get(orgId) ?? [])]);
}

export function hideHeld(orgId: string, notes: readonly HeldNoteInfo[], store?: HiddenStore): ReadonlySet<string> {
  const closed = notes.map(hiddenKey);
  const kept = [...[...hiddenHeld(orgId, store)].filter((e) => !closed.includes(e)), ...closed].slice(-HIDDEN_KEPT);
  run.set(orgId, kept);
  try {
    (store ?? localStorage).setItem(storageKey(orgId), JSON.stringify(kept));
  } catch {
    // Full or blocked: `run` holds it.
  }
  return new Set(kept);
}
