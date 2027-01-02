// The lines a scheduled card leaves in its chat ("Created: ...", "Not created: ...", "Added: ..."). Held in memory only, per chat: a
// restart drops them, and main never hears of them. Each is placed after the entry that was the last one when it happened.
import { useReducer, useRef } from 'react';
import type { OrgId, ThreadId } from '../shared/types';
import { threadKey } from './logic';

export interface ChatLine {
  id: string;
  text: string;
  /** The id of the last entry of the chat at that moment; null with none. */
  after: string | null;
  time: string;
  /** The task "Open in Scheduled" opens. */
  open?: string;
}

export const NO_LINES: ChatLine[] = [];

const read = new WeakSet<ChatLine>();

/** The text of the lines not read out yet, each given once: a chat mounted again says nothing. */
export function takeUnread(lines: readonly ChatLine[]): string {
  const unread = lines.filter((l) => !read.has(l));
  for (const l of unread) read.add(l);
  return unread.map((l) => l.text).join(' ');
}

export function useChatLines(lastEntry: (orgId: OrgId, thread: ThreadId) => string | null, focusBox: () => void) {
  const all = useRef(new Map<string, ChatLine[]>());
  const [, render] = useReducer((n: number) => n + 1, 0);
  const ids = useRef(0);
  return {
    /** The same array until a line is added. */
    of: (orgId: OrgId, thread: ThreadId): ChatLine[] => all.current.get(threadKey(orgId, thread)) ?? NO_LINES,
    /** `card`: selects the card that leaves for this line, still on the page. The focus it held goes to the message box. */
    add: (orgId: OrgId, thread: ThreadId, { text, open, card }: { text: string; open?: string; card: string }) => {
      const held = !!document.activeElement?.closest(card);
      const key = threadKey(orgId, thread);
      const line: ChatLine = { id: `line-${++ids.current}`, text, after: lastEntry(orgId, thread), time: new Date().toISOString(), open };
      all.current.set(key, [...(all.current.get(key) ?? []), line]);
      render();
      if (held) focusBox();
    },
  };
}

export type ChatLines = ReturnType<typeof useChatLines>;
