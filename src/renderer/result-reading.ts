// The reading position of a document that changes while it is read: the heading at or above the top of the view stays where it is.
const HEADINGS = 'h1, h2, h3, h4, h5, h6';

/** Notes where the reader is in `box`; the returned function puts another box, or the same one, there. */
function noteHeading(box: HTMLElement): (to: HTMLElement, keepOnTop: boolean) => void {
  const scrollTop = box.scrollTop;
  const same = (to: HTMLElement) => void (to.scrollTop = scrollTop);
  if (scrollTop <= 0) return same;
  const top = box.getBoundingClientRect().top;
  const all = [...box.querySelectorAll<HTMLElement>(HEADINGS)];
  let at = -1;
  all.forEach((h, i) => {
    if (h.getBoundingClientRect().top - top <= 1) at = i;
  });
  if (at < 0) return same;
  const text = all[at].textContent;
  const nth = all.slice(0, at).filter((h) => h.textContent === text).length;
  const offset = all[at].getBoundingClientRect().top - top;
  return (to, keepOnTop) => {
    const now = [...to.querySelectorAll<HTMLElement>(HEADINGS)];
    const twins = now.filter((h) => h.textContent === text);
    // Renamed: the heading now in its place.
    const heading = twins[Math.min(nth, twins.length - 1)] ?? now[Math.min(at, now.length - 1)];
    if (!heading) return same(to);
    to.scrollTop += heading.getBoundingClientRect().top - to.getBoundingClientRect().top - offset;
    // Lines wrap anew at another width: the next heading must not reach the top.
    const next = keepOnTop ? now[now.indexOf(heading) + 1] : undefined;
    const room = next ? next.getBoundingClientRect().top - to.getBoundingClientRect().top : Infinity;
    if (room <= 1) to.scrollTop += room - 2;
  };
}

/** Notes where the reader is in `box`; the returned function puts it back once the content has changed. */
export function holdHeading(box: HTMLElement): () => void {
  const put = noteHeading(box);
  return () => put(box, false);
}

/** The same place of a document shown in another box, of another width: the same heading stays at the top of the view. */
export function carryHeading(from: HTMLElement, to: HTMLElement): void {
  noteHeading(from)(to, true);
}
