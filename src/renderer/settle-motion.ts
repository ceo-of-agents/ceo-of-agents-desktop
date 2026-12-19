// The package's lists (org rail, department rows) measure their rows on every render to slide them to a new place, and a row that is
// still playing its enter animation is measured 4 px low. The next render then slides the whole list back by that gap: tiles and rows
// that jump a moment after they appeared. This settles a list once, when it first appears: the enter animations are snapped to their end
// and one more render measures the rows where they really are, so nothing is left to slide.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Ends every running animation under `root` except CSS transitions (a fold or a marker that is moving keeps moving). */
export function settleMotion(root: Element | null): void {
  if (!root || typeof root.getAnimations !== 'function') return;
  for (const a of root.getAnimations({ subtree: true })) {
    if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) continue;
    a.cancel();
  }
}

/**
 * Settles the list under `ref` when `active` first becomes true (on mount for a list that is always there). Returns a number that goes
 * from 0 to 1 once: put it in the dependencies of what renders the list, so the list renders one more time and measures again.
 */
export function useSettleOnMount(ref: RefObject<Element | null>, active = true): number {
  const [tick, setTick] = useState(0);
  const phase = useRef<'idle' | 'asked' | 'done'>('idle');
  // A layout effect of this component runs after the package's own (they are its children), in the same commit, before the paint.
  useLayoutEffect(() => {
    if (!active) {
      phase.current = 'idle';
      return;
    }
    if (phase.current === 'idle') {
      phase.current = 'asked';
      settleMotion(ref.current);
      setTick(1);
    } else if (phase.current === 'asked') {
      phase.current = 'done';
      settleMotion(ref.current);
    }
  }, [active, tick, ref]);
  return tick;
}
