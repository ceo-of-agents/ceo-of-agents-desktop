// The reading position of the chat while its width changes (side panel handle, window resize, the compact gutter).
// At the end of the chat, stick-to-bottom.ts keeps following it. Anywhere else the design system's reading anchor keeps the
// line where reading starts (under the sticky topic line when there is one). A long chat is virtual: its rows sit where the virtualizer last put them, so before anything
// is corrected every rendered row is measured and placed again, in the same frame.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { defaultRangeExtractor, type Range, type Virtualizer } from '@tanstack/react-virtual';
import { createReadingAnchor, type ReadingAnchor } from '@ceo-of-agents/design-system';

/** The virtual list of a scroll box, when it has one. */
const lists = new WeakMap<HTMLElement, () => void>();

/** The anchors of the boxes away from their end. */
const holds = new Set<{ capture(): void; restore(): void }>();

/**
 * For content that changes height above the reader (a picture arriving, #272): call `captureReading` before the change and `restoreReading`
 * in the layout effect that follows it. Left to itself the anchor meets the change one frame later and takes the new place as the reader's.
 */
export function captureReading(): void {
  for (const h of holds) h.capture();
}
export function restoreReading(): void {
  for (const h of holds) h.restore();
}

/**
 * The window y where reading starts: the bottom of the sticky topic line over the box (the chief of staff chat), else the
 * box's own top (department chats have no topic line).
 */
export function readingEdge(box: HTMLElement): number {
  const line = box.parentElement?.querySelector(':scope > .thread-topic');
  return Math.max(box.getBoundingClientRect().top, line?.getBoundingClientRect().bottom ?? -Infinity);
}

/** What the lines wrap at: the box's width and its rows'. It changes exactly when text may rewrap. */
export function wrapWidth(box: HTMLElement): string {
  const rows = box.querySelector<HTMLElement>('.vlist') ?? (box.firstElementChild as HTMLElement | null);
  return `${box.clientWidth}:${rows?.clientWidth ?? 0}`;
}

/**
 * Call it above the view's own ResizeObserver: observers run in the order they were made, and the position has to be
 * corrected before anything asks how far from the end the reader is. `follow` is the stick-to-bottom content change.
 */
export function useReadingPosition(boxRef: RefObject<HTMLElement | null>, pinned: boolean, follow: () => void): void {
  const anchor = useRef<ReadingAnchor | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    let width = wrapWidth(box);
    const observer = new ResizeObserver(() => {
      const now = wrapWidth(box);
      const rewrapped = now !== width;
      width = now;
      if (rewrapped) lists.get(box)?.();
      const corrected = anchor.current?.restore() ?? 0;
      // Also tells stick-to-bottom where the box is now, so the correction is not read as the reader scrolling.
      if (rewrapped || corrected) follow();
    });
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, [boxRef, follow]);
  // Only away from the end: while pinned there is no line to hold, and nothing to pay while an answer streams.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || pinned) return;
    const made = createReadingAnchor(box, { top: () => readingEdge(box) });
    anchor.current = made;
    // `follow` tells stick-to-bottom where the box is now, so a correction is not read as the reader scrolling.
    const hold = { capture: () => made.capture(), restore: () => void (made.restore() && follow()) };
    holds.add(hold);
    return () => {
      holds.delete(hold);
      made.dispose();
      anchor.current = null;
    };
  }, [boxRef, pinned, follow]);
}

/**
 * The virtual list's part. Give `rangeExtractor` to the virtualizer and the virtualizer to `bind`.
 * While the width changes the virtualizer must not move the scroll box itself (the anchor does); a row measured at an
 * earlier width and met again above the view is compensated in both scroll directions.
 */
export function useVirtualReading(box: HTMLElement | null) {
  const [, setPass] = useState(0);
  const settled = useRef('');
  if (!settled.current && box) settled.current = wrapWidth(box);
  const measuredAt = useRef(new Map<unknown, string>());
  /** The row where reading starts stays rendered until the box scrolls, whatever the new heights say. */
  const held = useRef<{ index: number; offset: number | null } | null>(null);
  const virtual = useRef<Virtualizer<HTMLElement, Element> | null>(null);

  useEffect(() => {
    if (!box) return;
    const relayout = () => {
      const virt = virtual.current;
      if (!virt) return;
      const nodes = () => Array.from(box.querySelectorAll<HTMLElement>('.vlist > .vrow'));
      const edge = readingEdge(box);
      const top = nodes().find((n) => n.getBoundingClientRect().bottom > edge);
      held.current = top ? { index: Number(top.dataset.index), offset: virt.scrollOffset } : null;
      const done = new Set<Element>();
      // A second pass measures the rows the first one brought into the range.
      for (let pass = 0; pass < 2; pass++) {
        flushSync(() => {
          for (const node of nodes()) {
            if (done.has(node)) continue;
            done.add(node);
            const index = Number(node.dataset.index);
            virt.resizeItem(index, node.offsetHeight);
            measuredAt.current.set(virt.options.getItemKey(index), wrapWidth(box));
          }
          setPass((n) => n + 1);
        });
      }
      settled.current = wrapWidth(box);
    };
    lists.set(box, relayout);
    return () => {
      lists.delete(box);
    };
  }, [box]);

  return {
    rangeExtractor(range: Range): number[] {
      const indexes = defaultRangeExtractor(range);
      const keep = held.current;
      if (!keep || keep.offset !== virtual.current?.scrollOffset || keep.index >= range.count || indexes.includes(keep.index)) return indexes;
      return [...indexes, keep.index].sort((a, b) => a - b);
    },
    bind<S extends HTMLElement, I extends Element>(virt: Virtualizer<S, I>): void {
      virtual.current = virt as unknown as Virtualizer<HTMLElement, Element>;
      virt.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
        const width = box ? wrapWidth(box) : '';
        if (width !== settled.current) return false;
        const before = measuredAt.current.get(item.key);
        measuredAt.current.set(item.key, width);
        const offset = instance.scrollOffset ?? 0;
        // The library's own rule, except that a stale height is compensated while scrolling up too.
        if (!instance.itemSizeCache.has(item.key)) return item.start < offset;
        return item.end <= offset && (instance.scrollDirection !== 'backward' || (before !== undefined && before !== width));
      };
    },
  };
}
