// Images around the composer: the thumbnails waiting in the box, and the ones shown with a user message in the thread.
import { useEffect, useRef, useState } from 'react';
import { t } from '../shared/strings';
import type { ThreadImageRef } from '../shared/types';
import type { DraftImage } from './composer-images';
import { X } from './icons';
import { loadImage } from './image-cache';
import { Tooltip } from './ui/Tooltip';
import { Presence } from './ui/Presence';
import { useDismiss, useFocusTrap } from './ui/hooks';

/** The row of thumbnails inside the composer box, each with a remove button. */
export function ComposerThumbs({ images, onRemove }: { images: DraftImage[]; onRemove(key: string): void }) {
  if (images.length === 0) return null;
  return (
    <ul className="thumbs">
      {images.map((img, i) => (
        <li key={img.key} className="thumb">
          <img src={`data:${img.attachment.mediaType};base64,${img.attachment.data}`} alt={t('images.attached', { n: i + 1 })} draggable={false} />
          <Tooltip label={t('composer.removeImage')} placement="top">
            <button type="button" className="thumb-x" aria-label={t('composer.removeImage')} onClick={() => onRemove(img.key)}>
              <X size={12} />
            </button>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

/** One image of a message: `src` undefined while it loads, null when it is gone. With `onOpen`, a loaded image is a button that opens it full screen. */
export function MessageImage({ src, n, onOpen }: { src: string | null | undefined; n: number; onOpen?: (opener: HTMLButtonElement) => void }) {
  if (src === null) return <span className="msg-image missing">{t('images.notAvailable')}</span>;
  if (src === undefined) return <span className="msg-image loading" aria-hidden="true" />;
  const img = <img className="msg-image" src={src} alt={onOpen ? '' : t('images.attached', { n })} draggable={false} />;
  if (!onOpen) return img;
  return (
    <button type="button" className="msg-image-btn" aria-label={t('images.open', { name: t('images.attached', { n }) })} onClick={(e) => onOpen(e.currentTarget)}>
      {img}
    </button>
  );
}

/** The full-screen viewer of one image: Escape, the close button or a click outside the image close it; focus is trapped inside and goes back to the thumbnail. */
export function ImageViewer({ src, label, open, onClose }: { src: string; label: string; open: boolean; onClose(): void }) {
  return (
    <Presence present={open} exitMs={120}>
      {(state) => <ImageViewerBody state={state} src={src} label={label} onClose={onClose} />}
    </Presence>
  );
}

function ImageViewerBody({ state, src, label, onClose }: { state: 'open' | 'closed'; src: string; label: string; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const open = state === 'open';
  useFocusTrap(ref, open);
  useDismiss(open, onClose);
  return (
    <div className="image-viewer" data-state={state} onClick={onClose}>
      <div ref={ref} className="image-viewer-box" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <button type="button" className="image-viewer-x" aria-label={t('images.viewer.close')} onClick={onClose}>
          <X size={18} />
        </button>
        <img className="image-viewer-img" src={src} alt={label} draggable={false} onClick={(e) => e.stopPropagation()} />
      </div>
    </div>
  );
}

/** The images of a user message, above its text. */
export function MessageImages({ orgId, images }: { orgId: string; images: ThreadImageRef[] }) {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const ids = images.map((i) => i.id).join(',');
  useEffect(() => {
    let alive = true;
    for (const img of images) {
      void loadImage(orgId, img.id).then((url) => alive && setUrls((u) => (img.id in u && u[img.id] === url ? u : { ...u, [img.id]: url })));
    }
    return () => {
      alive = false;
    };
    // `ids` stands for the list: a new array with the same ids must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, ids]);
  // The image shown full screen (its index), and the thumbnail to give focus back to: the viewer does it when it closes.
  const [viewing, setViewing] = useState<number | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const open = (i: number) => {
    setViewing(i);
    setShown(i);
  };
  const url = shown === null ? null : urls[images[shown]?.id];
  return (
    <div className="msg-images">
      {images.map((img, i) => (
        <MessageImage key={`${img.id}-${i}`} src={urls[img.id]} n={i + 1} onOpen={() => open(i)} />
      ))}
      {typeof url === 'string' && shown !== null && (
        <ImageViewer src={url} label={t('images.attached', { n: shown + 1 })} open={viewing !== null} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}
