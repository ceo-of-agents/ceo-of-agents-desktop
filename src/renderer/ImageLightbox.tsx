// The one lightbox for attached images, opened from the composer thumbnails and from the images of a sent message.
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../shared/strings';
import { ChevronLeft, ChevronRight, X } from './icons';
import { Presence } from './ui/Presence';
import { useDismiss, useFocusTrap } from './ui/hooks';

export interface LightboxItem {
  src: string;
  label: string;
}

/**
 * A full-window gallery over the app: Escape, the close button or a click on the backdrop close it (a click on the image does not).
 * With several items there are previous/next buttons (dimmed at the ends, no wrap-around), Left and Right keys and an "n of total" counter.
 * Focus moves in, is trapped, and goes back to the element that opened it.
 */
export function ImageLightbox({ items, index, open, onIndex, onClose }: { items: LightboxItem[]; index: number; open: boolean; onIndex(i: number): void; onClose(): void }) {
  if (items.length === 0) return null;
  const at = Math.min(Math.max(index, 0), items.length - 1);
  return (
    <Presence present={open} exitMs={120}>
      {(state) => createPortal(<LightboxBody state={state} items={items} index={at} onIndex={onIndex} onClose={onClose} />, document.body)}
    </Presence>
  );
}

function LightboxBody({ state, items, index, onIndex, onClose }: { state: 'open' | 'closed'; items: LightboxItem[]; index: number; onIndex(i: number): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const open = state === 'open';
  const many = items.length > 1;
  const go = (i: number) => {
    if (i >= 0 && i < items.length) onIndex(i);
  };
  const goRef = useRef(go);
  goRef.current = go;
  useFocusTrap(ref, open);
  useDismiss(open, onClose);
  // The chat behind does not scroll while the lightbox is up.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  useEffect(() => {
    if (!open || !many) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') goRef.current(index - 1);
      else if (e.key === 'ArrowRight') goRef.current(index + 1);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, many, index]);
  const item = items[index];
  return (
    <div className="lightbox" data-state={state} onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div ref={ref} className="lightbox-box" role="dialog" aria-modal="true" aria-label={item.label} tabIndex={-1}>
        <button type="button" className="lightbox-btn lightbox-x" aria-label={t('images.lightbox.close')} onClick={onClose}>
          <X size={18} />
        </button>
        {many && (
          <button
            type="button"
            className="lightbox-btn lightbox-nav lightbox-prev"
            aria-label={t('images.lightbox.previous')}
            aria-disabled={index === 0}
            onClick={(e) => {
              e.stopPropagation();
              go(index - 1);
            }}
          >
            <ChevronLeft size={20} />
          </button>
        )}
        <img className="lightbox-img" src={item.src} alt={item.label} draggable={false} onClick={(e) => e.stopPropagation()} />
        {many && (
          <button
            type="button"
            className="lightbox-btn lightbox-nav lightbox-next"
            aria-label={t('images.lightbox.next')}
            aria-disabled={index === items.length - 1}
            onClick={(e) => {
              e.stopPropagation();
              go(index + 1);
            }}
          >
            <ChevronRight size={20} />
          </button>
        )}
        {many && (
          <p className="lightbox-count" aria-live="polite" onClick={(e) => e.stopPropagation()}>
            {t('images.lightbox.counter', { n: index + 1, total: items.length })}
          </p>
        )}
      </div>
    </div>
  );
}
