// A place inside a design-system dialog or editor that the package has no slot for yet (open issues in the design-system repo): the
// app keeps its previous piece of UI there. The content is React as usual (a portal), put next to a landmark of the open component.
// It is not a fork: the package component stays untouched, and the piece goes away when the package gets its slot.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Place = 'before' | 'after' | 'start' | 'end';

interface Props {
  /** The root of the package component that is open (the last one in the document when several are), as a selector or a finder. */
  root: string | (() => HTMLElement | null);
  /** A landmark inside the root, for `before` and `after`. */
  anchor?: string;
  /** `start` and `end` are the first and the last child of the root (or of the landmark, when there is one). */
  place: Place;
  children: ReactNode;
}

function mount(host: HTMLElement, root: Props['root'], anchor: string | undefined, place: Place): boolean {
  const roots = typeof root === 'string' ? document.querySelectorAll<HTMLElement>(root) : [];
  const r = typeof root === 'string' ? roots[roots.length - 1] : root();
  if (!r) return false;
  const ref = anchor ? r.querySelector<HTMLElement>(anchor) : null;
  if (anchor && !ref) return false;
  if (place === 'before' && ref) ref.before(host);
  else if (place === 'after' && ref) ref.after(host);
  else if (place === 'start') (ref ?? r).prepend(host);
  else (ref ?? r).append(host);
  return true;
}

export function PackageSlot({ root, anchor, place, children }: Props) {
  const hostRef = useRef<HTMLElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);

  // After every commit: the package may have redrawn its parts, so the host is put back when it is no longer in the document.
  // It sets state only when it has just put the host somewhere new, so it does not loop.
  /* eslint-disable react-hooks/exhaustive-deps */
  useLayoutEffect(() => {
    const current = hostRef.current;
    if (current?.isConnected) return;
    const el = current ?? document.createElement('div');
    el.className = 'skills-slot';
    if (mount(el, root, anchor, place)) {
      hostRef.current = el;
      setHost(el);
    }
  });
  /* eslint-enable react-hooks/exhaustive-deps */
  useLayoutEffect(
    () => () => {
      hostRef.current?.remove();
      hostRef.current = null;
    },
    [],
  );

  return host ? createPortal(children, host) : null;
}
