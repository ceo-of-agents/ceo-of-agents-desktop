// Pure logic of the org rail's bottom fade: the list shows a fade only while more tiles wait below the visible part.
// No DOM (jsdom cannot lay out): the caller passes the scroll container's numbers.

/** Sub-pixel rounding of scrollTop, scrollHeight and clientHeight can leave up to this many px at the end. */
export const RAIL_SCROLL_TOLERANCE_PX = 1;

/** True when the list overflows and its end is not yet reached (more than the tolerance below the visible part). */
export function hasMoreBelow(scrollTop: number, clientHeight: number, scrollHeight: number, tolerance: number = RAIL_SCROLL_TOLERANCE_PX): boolean {
  return scrollHeight - clientHeight - scrollTop > tolerance;
}
