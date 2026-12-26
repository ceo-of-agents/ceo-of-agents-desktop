// The reading position of a document that changes while it is read: the heading at or above the top of the view stays where it is.
const HEADINGS = 'h1, h2, h3, h4, h5, h6';

/** Notes where the reader is in `box`; the returned function puts it back once the content has changed. */
export function holdHeading(box: HTMLElement): () => void {
  const scrollTop = box.scrollTop;
  const same = () => void (box.scrollTop = scrollTop);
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
  return () => {
    const now = [...box.querySelectorAll<HTMLElement>(HEADINGS)];
    const twins = now.filter((h) => h.textContent === text);
    // Renamed: the heading now in its place.
    const heading = twins[Math.min(nth, twins.length - 1)] ?? now[Math.min(at, now.length - 1)];
    if (heading) box.scrollTop += heading.getBoundingClientRect().top - box.getBoundingClientRect().top - offset;
    else box.scrollTop = scrollTop;
  };
}
