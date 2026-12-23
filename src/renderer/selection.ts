// The text selected in chat messages, for "Reply" on a passage. Only the bodies of user and assistant messages count: not
// the composer, the side panel, dialogs, system lines or the reply still streaming (it has no entry id).
import { useCallback, useEffect, useRef, useState } from 'react';

export interface Box {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface MessageSelection {
  /** The one message the selected text is in; null when it spans more than one. */
  entryId: string | null;
  /** The selected text of that message ('' across messages). */
  text: string;
  /** The boxes of the first and last selected line, in window pixels (null where there is no layout). */
  first: Box | null;
  last: Box | null;
}

const BODIES = ['user', 'assistant'].map((k) => `[data-entry-id][data-kind="${k}"] .ds-chat-message__body`).join(', ');
const BLOCKS = new Set(['P', 'LI', 'PRE', 'DIV', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'TABLE', 'UL', 'OL']);

/** The text of a piece of a message, with a line break between blocks and a tab between table cells. */
function fragmentText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? '';
  const el = node as Element;
  if (el.nodeName === 'BR') return '\n';
  // Controls and hidden notes (a topic link's details button and reason) are not part of what was written.
  if (el.nodeName === 'BUTTON' || el.hasAttribute?.('hidden')) return '';
  // A topic divider inside a reply is not part of what was written.
  if (el.classList?.contains('ch-marker')) return '\n';
  const inner = Array.from(node.childNodes, fragmentText).join('');
  if (el.nodeName === 'TD' || el.nodeName === 'TH') return `${inner}\t`;
  return BLOCKS.has(el.nodeName) ? `\n${inner}\n` : inner;
}

const boxes = (r: Range): Box[] => (typeof r.getClientRects === 'function' ? Array.from(r.getClientRects()).filter((b) => b.right > b.left) : []);

/** What is selected in the messages under `root`: null when nothing but white space is. */
export function readMessageSelection(root: HTMLElement): MessageSelection | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  // A selection that neither starts nor ends in the chat is someone else's (a dialog, the side panel).
  if (!root.contains(range.startContainer) && !root.contains(range.endContainer)) return null;
  const found: Array<{ body: Element; part: Range; text: string }> = [];
  for (const body of Array.from(root.querySelectorAll(BODIES))) {
    if (!range.intersectsNode(body)) continue;
    const part = root.ownerDocument.createRange();
    part.selectNodeContents(body);
    const startsInside = body.contains(range.startContainer);
    const endsInside = body.contains(range.endContainer);
    if (startsInside) part.setStart(range.startContainer, range.startOffset);
    if (endsInside) part.setEnd(range.endContainer, range.endOffset);
    // Wholly inside, the browser's own text of the selection has the line breaks as they are drawn.
    const cloned = part.cloneContents();
    const raw = (startsInside && endsInside && !cloned.querySelector('.ch-marker') && selection.toString()) || fragmentText(cloned);
    const text = raw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text) found.push({ body, part, text });
  }
  if (found.length === 0) return null;
  const lines = [...boxes(found[0].part)];
  const tail = found.length > 1 ? boxes(found[found.length - 1].part) : lines;
  const one = found.length === 1;
  return {
    entryId: one ? (found[0].body.closest<HTMLElement>('[data-entry-id]')?.dataset.entryId ?? null) : null,
    text: one ? found[0].text : '',
    first: lines[0] ?? null,
    last: tail[tail.length - 1] ?? null,
  };
}

/** Some of the selection is inside the chat's box. */
const inView = (s: MessageSelection, root: HTMLElement): boolean => {
  if (!s.first || !s.last) return true;
  const box = root.getBoundingClientRect();
  return s.last.bottom > box.top && s.first.top < box.bottom;
};

export interface SelectionReply {
  /** The selection as it is now (null: none that counts). */
  selection: MessageSelection | null;
  /** The bar is shown: a selection in view, the pointer released, not dismissed. */
  open: boolean;
  dismiss(): void;
}

/**
 * Follows the selection in the chat under `root`: it is read when the pointer is released (never while dragging) and on
 * changes made without the pointer, and read again on scroll and resize (a row of the virtual list may be gone by then).
 */
export function useMessageSelection(root: HTMLElement | null, content: unknown): SelectionReply {
  const [state, setState] = useState<{ selection: MessageSelection; visible: boolean } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const pressed = useRef(false);
  const held = useRef(false);
  const read = useCallback(() => {
    if (!root || pressed.current) return;
    const selection = readMessageSelection(root);
    held.current = !!selection;
    if (!selection) setDismissed(false);
    setState(selection ? { selection, visible: inView(selection, root) } : null);
  }, [root]);
  useEffect(() => {
    if (!root) return;
    const doc = root.ownerDocument;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = (e: Event) => {
      const at = e.target as Element | null;
      if ((e as MouseEvent).button !== 0 || at?.closest?.('.ds-selection-action')) return;
      pressed.current = true;
      setDismissed(false);
      setState(null);
    };
    const up = () => {
      if (!pressed.current) return;
      pressed.current = false;
      // The browser settles the selection after the release.
      clearTimeout(timer);
      timer = setTimeout(read, 0);
    };
    doc.addEventListener('pointerdown', down, true);
    doc.addEventListener('pointerup', up, true);
    doc.addEventListener('pointercancel', up, true);
    doc.addEventListener('selectionchange', read);
    // Removing the selected nodes (a row of the virtual list going away) moves the selection without a `selectionchange`.
    const removed = new MutationObserver(() => {
      if (held.current) read();
    });
    removed.observe(root, { childList: true, subtree: true });
    root.addEventListener('scroll', read, true);
    window.addEventListener('resize', read);
    return () => {
      clearTimeout(timer);
      removed.disconnect();
      pressed.current = false;
      doc.removeEventListener('pointerdown', down, true);
      doc.removeEventListener('pointerup', up, true);
      doc.removeEventListener('pointercancel', up, true);
      doc.removeEventListener('selectionchange', read);
      root.removeEventListener('scroll', read, true);
      window.removeEventListener('resize', read);
    };
  }, [root, read]);
  // New or removed messages move the selected lines.
  useEffect(read, [read, content]);
  return { selection: state?.selection ?? null, open: !!state?.visible && !dismissed, dismiss: useCallback(() => setDismissed(true), []) };
}
