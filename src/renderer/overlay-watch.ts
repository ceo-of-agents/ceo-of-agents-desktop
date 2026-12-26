// The one answer to "does the app draw anything over this place?". The isolated page is a native view above everything the window
// draws, so whatever should be on top of it (a dialog, a menu, a tooltip, a toast, a drag) means the page is hidden. When in doubt
// it says covered. It sees what is in the document: not the system's own menus and dialogs, which already draw over the page.

/** Drawn over everything whatever its place: the whole window is not the reader's while one is there. */
const MODAL = '[aria-modal="true"], dialog[open], .modal-backdrop, .ds-resize-shield';

/** What floats and may let the pointer through, so a point test would miss it: judged by its box. */
const FLOATING = [
  '[popover]',
  '[role="tooltip"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '.tooltip',
  '.popover',
  '.ds-menu',
  '.ds-popover',
  '.ds-toast-stack > *',
].join(', ');

/** A portal with more elements than this is not looked into: it counts as covering. */
const PORTAL_LIMIT = 400;
/** Points tried across the place, in each direction. */
const COLUMNS = 5;
const ROWS = 9;
/** A change the events below do not tell is seen within this. */
export const OVERLAY_POLL_MS = 200;

/** Laid out and not hidden. Opacity is left alone: something fading in is already there. */
function drawn(el: Element): boolean {
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (at.hasAttribute('hidden')) return false;
    const style = getComputedStyle(at);
    if (style.display === 'none') return false;
    if (at === el && style.visibility === 'hidden') return false;
  }
  return true;
}

function overlaps(el: Element, place: DOMRect): boolean {
  const r = el.getBoundingClientRect();
  // A box of one pixel is the text read to screen readers.
  if (r.width <= 1 || r.height <= 1) return false;
  return r.left < place.right && r.right > place.left && r.top < place.bottom && r.bottom > place.top && drawn(el);
}

/** A dialog, a menu or a popover is open somewhere in the window, whatever its place. */
export function somethingOpen(): boolean {
  for (const el of document.querySelectorAll(`${MODAL}, ${FLOATING}`)) if (!el.matches('[role="tooltip"], .tooltip, .ds-toast-stack > *') && drawn(el)) return true;
  return false;
}

/** The highest stacking order on the way up to the body: an element of a `z-index` above another's is painted over it. */
function stackOf(el: Element): number {
  let top = 0;
  for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
    const z = Number(getComputedStyle(at).zIndex);
    if (z > top) top = z;
  }
  return top;
}

const bodyChildOf = (el: Element): Element => {
  let at = el;
  while (at.parentElement && at.parentElement !== document.body) at = at.parentElement;
  return at;
};

/**
 * What lies under the modal layer that holds the slot (a full screen view): inert, put in the body before the layer and not
 * stacked above it. Anything else may be over it, a dialog opened on top or one still fading out.
 */
function underneath(layer: Element | null): (el: Element) => boolean {
  if (!layer) return () => false;
  const own = bodyChildOf(layer);
  const height = stackOf(layer);
  return (el) => {
    const top = bodyChildOf(el);
    return top !== own && top.hasAttribute('inert') && !!(top.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING) && stackOf(el) <= height;
  };
}

/** `own`: what belongs to the place although it lies beside it in the tree (the side area's resize handle, over its edge). */
export function isCovered(slot: Element, dragging = false, own?: string): boolean {
  if (dragging || !slot.isConnected) return true;
  // The slot itself is not on show: the area hidden, the other tab, or still moving.
  if (slot.closest('[hidden], [inert], .ds-app-shell__side[data-glide]')) return true;
  for (let at: Element | null = slot; at; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
  }
  const place = slot.getBoundingClientRect();
  if (place.width <= 0 || place.height <= 0) return true;

  // A layer that holds the place (full screen) does not cover it, nor does what it covers itself.
  const layer = slot.closest(MODAL);
  const below = underneath(layer);
  for (const el of document.querySelectorAll(MODAL)) if (!el.contains(slot) && drawn(el) && !below(el)) return true;

  const beside = (el: Element): boolean => !el.contains(slot) && !slot.contains(el);
  for (const el of document.querySelectorAll(FLOATING)) if (beside(el) && overlaps(el, place) && !below(el)) return true;

  // Anything put in the body outside the app's own tree.
  for (const child of document.body.children) {
    // Under the layer: the app's own tree is larger than a portal and is not looked into.
    if (child.contains(slot) || child.tagName === 'SCRIPT' || below(child)) continue;
    const inside = child.getElementsByTagName('*');
    if (inside.length > PORTAL_LIMIT) return true;
    if (overlaps(child, place)) return true;
    for (const el of inside) if (overlaps(el, place)) return true;
  }

  // What is painted over it, wherever it sits in the tree.
  if (typeof document.elementsFromPoint === 'function') {
    for (let c = 0; c < COLUMNS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const x = place.left + 1 + ((place.width - 2) * c) / (COLUMNS - 1);
        const y = place.top + 1 + ((place.height - 2) * r) / (ROWS - 1);
        for (const el of document.elementsFromPoint(x, y)) {
          if (slot.contains(el)) break;
          if (!el.contains(slot) && !(own && (el.closest(own) || el.querySelector(own)))) return true;
        }
      }
    }
  }
  return false;
}

const EVENTS = ['toggle', 'animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel', 'scroll'] as const;

/**
 * Calls `report` with `isCovered(slot)` after every change of the document, in the same task as the change, and on a slow tick for
 * what no event tells. Returns the function that stops it.
 */
export function watchOverlays(slot: Element, report: (covered: boolean) => void): () => void {
  let dragging = false;
  const check = (): void => report(isCovered(slot, dragging));
  const observer = new MutationObserver(check);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  for (const name of EVENTS) document.addEventListener(name, check, true);
  const drag = (): void => {
    dragging = true;
    check();
  };
  const drop = (): void => {
    if (!dragging) return;
    dragging = false;
    check();
  };
  const leave = (e: Event): void => {
    // Out of the window.
    if (!(e as DragEvent).relatedTarget) drop();
  };
  window.addEventListener('dragenter', drag, true);
  window.addEventListener('dragstart', drag, true);
  window.addEventListener('dragleave', leave, true);
  window.addEventListener('drop', drop, true);
  window.addEventListener('dragend', drop, true);
  // No pointer events arrive during a drag: one means a drag that ended unseen.
  window.addEventListener('pointerdown', drop, true);
  window.addEventListener('pointermove', drop, true);
  const timer = window.setInterval(check, OVERLAY_POLL_MS);
  check();
  return () => {
    observer.disconnect();
    for (const name of EVENTS) document.removeEventListener(name, check, true);
    window.removeEventListener('dragenter', drag, true);
    window.removeEventListener('dragstart', drag, true);
    window.removeEventListener('dragleave', leave, true);
    window.removeEventListener('drop', drop, true);
    window.removeEventListener('dragend', drop, true);
    window.removeEventListener('pointerdown', drop, true);
    window.removeEventListener('pointermove', drop, true);
    window.clearInterval(timer);
  };
}
