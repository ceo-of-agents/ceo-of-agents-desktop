// The one lightbox for attached images, opened from the composer thumbnails and from the images of a sent message: the package's Lightbox.
import { useMemo } from 'react';
import { Lightbox } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';

export interface LightboxItem {
  src: string;
  label: string;
}

/**
 * A full-window gallery over the app: Escape, the close button or a click on the scrim close it. With several items there are previous and next
 * buttons, Left and Right keys and an "n of total" counter. Focus moves in, is trapped, and goes back to the thumbnail that opened it.
 */
export function ImageLightbox({ items, index, open, onIndex, onClose }: { items: LightboxItem[]; index: number; open: boolean; onIndex(i: number): void; onClose(): void }) {
  const images = useMemo(() => items.map((i) => ({ src: i.src, alt: i.label })), [items]);
  if (items.length === 0) return null;
  const at = Math.min(Math.max(index, 0), items.length - 1);
  return (
    <Lightbox
      open={open}
      onClose={onClose}
      images={images}
      index={at}
      onIndexChange={onIndex}
      getLabel={(n) => items[n - 1]?.label ?? ''}
      getCounter={(n, total) => t('images.lightbox.counter', { n, total })}
      previousLabel={t('images.lightbox.previous')}
      nextLabel={t('images.lightbox.next')}
      closeLabel={t('images.lightbox.close')}
    />
  );
}
