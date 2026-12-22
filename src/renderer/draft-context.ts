// What the message being written replies to, per chat (`orgId|threadId`): a quote, or a topic being continued with or without
// one. Kept outside React state like the draft text, so it survives a change of tab or org. A chat holds one; the newest wins.
// (The "Replying to" chip of a waiting item is App state: setting one drops this, and setting this drops it.)
import { useSyncExternalStore } from 'react';
import type { ResumeQuoteInput } from '../shared/types';

/** A quote waiting in the composer. `own`: it is the user's own message. */
export type DraftQuote = ResumeQuoteInput & { own: boolean };

export type DraftContext = { kind: 'quote'; quote: DraftQuote } | { kind: 'resume'; slug: string; title: string; quote?: DraftQuote };

const kept = new Map<string, DraftContext>();
const listeners = new Set<() => void>();
const notify = (): void => {
  for (const l of [...listeners]) l();
};

export const draftContext = {
  get: (key: string): DraftContext | null => kept.get(key) ?? null,
  set: (key: string, context: DraftContext): void => {
    kept.set(key, context);
    notify();
  },
  delete: (key: string): void => {
    if (kept.delete(key)) notify();
  },
  deleteOrg: (orgId: string): void => {
    for (const key of [...kept.keys()]) if (key.startsWith(`${orgId}|`)) draftContext.delete(key);
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useDraftContext(key: string): DraftContext | null {
  return useSyncExternalStore(draftContext.subscribe, () => draftContext.get(key));
}

/** What is sent with a message: the quote without the composer's own field. */
export function quoteInput({ own: _own, ...quote }: DraftQuote): ResumeQuoteInput {
  return quote;
}
