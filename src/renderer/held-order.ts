import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** True when keyboard focus is inside (a mouse click's focus holds nothing), as the design system's `useCalmRemoval` does. */
function keyboardFocusIn(el: Element): boolean {
  try {
    return el.querySelector(':focus-visible') !== null;
  } catch {
    return el.contains(document.activeElement);
  }
}

/**
 * Keeps the order of a list while the pointer is over it or keyboard focus is inside it, so a row never moves under a click or a key
 * press. New items take their place; gone ones go. Attach `ref` to the element that holds the rows.
 */
export function useHeldOrder<T>(items: readonly T[], keyOf: (item: T) => string): { items: readonly T[]; ref(el: HTMLElement | null): void } {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [, redraw] = useState(0);
  const over = useRef(false);
  const shown = useRef<string[]>([]);
  const ref = useCallback((el: HTMLElement | null) => setElement(el), []);

  const engaged = !!element && (over.current || keyboardFocusIn(element));
  let out = items;
  if (engaged) {
    const at = new Map(shown.current.map((k, i) => [k, i]));
    const kept = items.filter((x) => at.has(keyOf(x))).sort((a, b) => at.get(keyOf(a))! - at.get(keyOf(b))!);
    items.forEach((item, i) => {
      if (!at.has(keyOf(item))) kept.splice(i, 0, item);
    });
    out = kept;
  }
  useLayoutEffect(() => {
    shown.current = out.map(keyOf);
  });
  useLayoutEffect(() => {
    if (!element) return undefined;
    const again = () => redraw((n) => n + 1);
    const enter = () => {
      over.current = true;
    };
    const leave = () => {
      over.current = false;
      again();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const blur = () => {
      clearTimeout(timer);
      timer = setTimeout(again);
    };
    over.current = false;
    element.addEventListener('pointerenter', enter);
    element.addEventListener('pointerleave', leave);
    element.addEventListener('focusout', blur);
    return () => {
      clearTimeout(timer);
      over.current = false;
      element.removeEventListener('pointerenter', enter);
      element.removeEventListener('pointerleave', leave);
      element.removeEventListener('focusout', blur);
    };
  }, [element]);
  return { items: out, ref };
}
