// The one lightbox of the app, for attached images (the composer thumbnails, a sent message) and the pictures of answers: the package's Lightbox.
import { useMemo, type RefObject } from 'react';
import { Lightbox, type LightboxImage, type LightboxProps } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';

export interface LightboxItem extends Omit<LightboxImage, 'alt'> {
  label: string;
}

/**
 * A full-window gallery over the app: Escape, the close button or a click on the scrim close it. With several items there are previous and next
 * buttons, Left and Right keys and an "n of total" counter. Focus moves in, is trapped, and goes back to the thumbnail that opened it.
 */
export function ImageLightbox({ items, index, open, onIndex, onClose, getLabel, ...extra }: { items: LightboxItem[]; index: number; open: boolean; onIndex(i: number): void; onClose(): void; /** The dialog's name; default the item's label. */ getLabel?(n: number): string; fallbackFocus?: RefObject<HTMLElement | null> } & Pick<LightboxProps, 'zoom' | 'backing' | 'actions'>) {
  const images = useMemo(() => items.map(({ label, ...image }) => ({ ...image, alt: label })), [items]);
  if (items.length === 0) return null;
  const at = Math.min(Math.max(index, 0), items.length - 1);
  return (
    <Lightbox
      open={open}
      onClose={onClose}
      images={images}
      index={at}
      onIndexChange={onIndex}
      getLabel={getLabel ?? ((n) => items[n - 1]?.label ?? '')}
      getCounter={(n, total) => t('images.lightbox.counter', { n, total })}
      previousLabel={t('images.lightbox.previous')}
      nextLabel={t('images.lightbox.next')}
      closeLabel={t('images.lightbox.close')}
      {...extra}
    />
  );
}
