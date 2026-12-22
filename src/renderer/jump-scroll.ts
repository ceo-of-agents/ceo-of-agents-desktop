// Scrolls the chat to a message for a jump (a timeline topic, a quote, "Resumed from"): the message lands under the sticky topic line, the row takes
// focus, and a late layout change (rows measured after the scroll) is corrected once the scroll has settled. DOM side of timeline-logic.ts.
import { jumpTop, planJump } from './timeline-logic';

/** How long to wait for the scroll to end when the browser sends no `scrollend`. */
const SETTLE_FALLBACK_MS = 1500;
/** How many times the final position is corrected. */
const MAX_FIXES = 2;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The top of `el` in the scroll content of `box` (what `scrollTop` is measured against). */
export function offsetIn(box: HTMLElement, el: HTMLElement): number {
  return el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
}

export function findRow(box: HTMLElement, id: string): HTMLElement | null {
  return Array.from(box.querySelectorAll<HTMLElement>('[data-entry-id]')).find((e) => e.dataset.entryId === id) ?? null;
}

export interface JumpOptions {
  box: HTMLElement;
  id: string;
  /** A topic that starts inside the message: its divider is what comes into view. */
  slug?: string;
  /** The sticky topic line is showing. */
  lineShown: boolean;
  /** The top of the row in scroll-content coordinates when it is not in the DOM (a virtual list knows it from its estimates), else null. */
  estimate?: () => number | null;
}

/** Starts the jump and returns a function that cancels what is still pending. */
export function jumpToRow(o: JumpOptions): () => void {
  const { box, id, slug, lineShown } = o;
  const reducedMotion = prefersReducedMotion();
  const target = (): HTMLElement | null => {
    const row = findRow(box, id);
    return (slug && row?.querySelector<HTMLElement>(`.ch-marker.inline[data-slug="${slug}"]`)) || row;
  };
  const offsetNow = (): number | null => {
    const el = target();
    return el ? offsetIn(box, el) : (o.estimate?.() ?? null);
  };
  const start = offsetNow();
  if (start === null) return () => undefined;

  let frame = 0;
  let stopSettle: (() => void) | null = null;
  let cancelled = false;
  const interrupts = ['wheel', 'touchstart', 'keydown'] as const;
  const cancel = () => {
    cancelled = true;
    cancelAnimationFrame(frame);
    stopSettle?.();
    for (const e of interrupts) box.removeEventListener(e, cancel);
  };
  // The reader takes over: nothing more is moved.
  for (const e of interrupts) box.addEventListener(e, cancel, { passive: true });

  const focusRow = () => findRow(box, id)?.focus({ preventScroll: true });

  const settle = (attempt: number) => {
    if (cancelled) return;
    const el = target();
    if (!el) {
      cancel();
      return;
    }
    focusRow();
    const max = Math.max(0, box.scrollHeight - box.clientHeight);
    const want = Math.min(jumpTop(offsetIn(box, el), lineShown), max);
    if (Math.abs(want - box.scrollTop) > 1 && attempt < MAX_FIXES) {
      box.scrollTo({ top: want, behavior: 'auto' });
      fix(attempt + 1);
    } else cancel();
  };
  const fix = (attempt: number) => {
    stopSettle = onceSettled(box, () => settle(attempt));
  };
  const glide = (behavior: 'auto' | 'smooth', top: number) => {
    const max = Math.max(0, box.scrollHeight - box.clientHeight);
    const moves = Math.abs(Math.min(Math.max(top, 0), max) - box.scrollTop) > 1;
    box.scrollTo({ top, behavior });
    focusRow();
    // Nothing to scroll: no `scrollend` will come, so check the position now instead of after the fallback time.
    if (moves) fix(0);
    else settle(0);
  };

  const plan = planJump({ current: box.scrollTop, targetOffset: start, lineShown, reducedMotion });
  if (plan.first === null) {
    glide(plan.behavior, plan.top);
  } else {
    box.scrollTo({ top: plan.first, behavior: 'auto' });
    const rest = () => glide(plan.behavior, jumpTop(offsetNow() ?? start, lineShown));
    // A virtual list needs a frame to render and measure the rows near the target; a full list is exact already.
    if (o.estimate) frame = requestAnimationFrame(rest);
    else rest();
  }
  return cancel;
}

/** Runs `fn` once when the box stops scrolling (`scrollend`), or after a fallback time. Returns a cancel. */
function onceSettled(box: HTMLElement, fn: () => void): () => void {
  let done = false;
  const stop = () => {
    done = true;
    clearTimeout(timer);
    box.removeEventListener('scrollend', run);
  };
  function run() {
    if (done) return;
    stop();
    fn();
  }
  box.addEventListener('scrollend', run);
  const timer = setTimeout(run, SETTLE_FALLBACK_MS);
  return stop;
}
