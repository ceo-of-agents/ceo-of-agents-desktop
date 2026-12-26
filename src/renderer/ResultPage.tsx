// The place of an isolated page in the side area. It draws nothing but the background: it tells the main process where the native
// view goes, and to hide it whenever the app draws anything there (`overlay-watch.ts`).
import { useLayoutEffect, useRef } from 'react';
import type { PagePlace } from '../shared/types';
import { api } from './api';
import { isCovered, watchOverlays } from './overlay-watch';
import type { ResultAddress } from './result-panel';

export interface ResultPagePlace {
  address: ResultAddress;
  /** The page has loaded: it can be placed. */
  ready: boolean;
  /** The centre shows something else (org chart, Scheduled). */
  covered: boolean;
}

/** The slot's rectangle, never over the handle that resizes the side area. */
function placeOf(slot: Element): PagePlace {
  const r = slot.getBoundingClientRect();
  const handle = document.querySelector('.ds-resize-handle')?.getBoundingClientRect();
  const left = handle && handle.right > r.left && handle.left <= r.left ? handle.right : r.left;
  return { x: left, y: r.top, width: r.right - left, height: r.height };
}

export function ResultPage({ address, ready, covered }: ResultPagePlace) {
  const slot = useRef<HTMLDivElement>(null);
  const { orgId, threadId, entryId, n } = address;

  useLayoutEffect(() => {
    const el = slot.current;
    if (!el || !ready) return;
    let sent = '';
    let frame = 0;
    const send = (place: PagePlace | null): void => {
      // The zoom changes what the same CSS pixels mean.
      const next = place ? `${place.x},${place.y},${place.width},${place.height},${window.devicePixelRatio}` : 'hidden';
      if (next === sent) return;
      sent = next;
      void api().placePage(orgId, threadId, entryId, n, place, !!place)?.catch(() => undefined);
    };
    const show = (): void => {
      frame = 0;
      send(covered || isCovered(el) ? null : placeOf(el));
    };
    let hidden = false;
    const report = (hide: boolean): void => {
      hidden = hide;
      // Hidden at once; shown or moved once a frame.
      if (hide || covered) send(null);
      else if (!frame) frame = requestAnimationFrame(() => (hidden ? (frame = 0) : show()));
    };
    // A resize says nothing of a drag: only the watcher lifts what it saw.
    const measure = (): void => report(hidden || isCovered(el));
    const stop = watchOverlays(el, report);
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sizes?.observe(el);
    window.addEventListener('resize', measure);
    const off = api().onEvent?.((e) => {
      if (e.type !== 'page-place-again') return;
      sent = '';
      measure();
    });
    return () => {
      stop();
      sizes?.disconnect();
      window.removeEventListener('resize', measure);
      off?.();
      if (frame) cancelAnimationFrame(frame);
      send(null);
    };
  }, [ready, covered, orgId, threadId, entryId, n]);

  return <div ref={slot} className="result-page" />;
}
