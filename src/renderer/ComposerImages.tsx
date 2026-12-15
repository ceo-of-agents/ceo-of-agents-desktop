// Images around the composer: the thumbnails waiting in the box, and the ones shown with a user message in the thread.
import { useEffect, useState } from 'react';
import { t } from '../shared/strings';
import type { ThreadImageRef } from '../shared/types';
import type { DraftImage } from './composer-images';
import { X } from './icons';
import { loadImage } from './image-cache';
import { Tooltip } from './ui/Tooltip';
import { ImageLightbox } from './ImageLightbox';

/** The row of thumbnails inside the composer box: the picture opens the lightbox, the remove button (a sibling, not nested) only removes it. */
export function ComposerThumbs({ images, onRemove }: { images: DraftImage[]; onRemove(key: string): void }) {
  const [viewing, setViewing] = useState<number | null>(null);
  if (images.length === 0) return null;
  const items = images.map((img, i) => ({ src: `data:${img.attachment.mediaType};base64,${img.attachment.data}`, label: t('images.attached', { n: i + 1 }) }));
  return (
    <>
      <ul className="thumbs">
        {images.map((img, i) => (
          <li key={img.key} className="thumb">
            <button type="button" className="thumb-open" aria-label={t('images.open', { name: items[i].label })} onClick={() => setViewing(i)}>
              <img src={items[i].src} alt="" draggable={false} />
            </button>
            <Tooltip label={t('composer.removeImage')} placement="top">
              <button type="button" className="thumb-x" aria-label={t('composer.removeImage')} onClick={() => onRemove(img.key)}>
                <X size={12} />
              </button>
            </Tooltip>
          </li>
        ))}
      </ul>
      <ImageLightbox items={items} index={viewing ?? 0} open={viewing !== null} onIndex={setViewing} onClose={() => setViewing(null)} />
    </>
  );
}

/** One image of a message: `src` undefined while it loads, null when it is gone. With `onOpen`, a loaded image is a button that opens the lightbox. */
export function MessageImage({ src, n, onOpen }: { src: string | null | undefined; n: number; onOpen?: () => void }) {
  if (src === null) return <span className="msg-image missing">{t('images.notAvailable')}</span>;
  if (src === undefined) return <span className="msg-image loading" aria-hidden="true" />;
  const img = <img className="msg-image" src={src} alt={onOpen ? '' : t('images.attached', { n })} draggable={false} />;
  if (!onOpen) return img;
  return (
    <button type="button" className="msg-image-btn" aria-label={t('images.open', { name: t('images.attached', { n }) })} onClick={onOpen}>
      {img}
    </button>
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
  // The lightbox shows the loaded images only; `viewing` is the index in `images` of the one shown (null: closed).
  const [viewing, setViewing] = useState<number | null>(null);
  const loaded = images.flatMap((img, i) => (typeof urls[img.id] === 'string' ? [{ i, src: urls[img.id] as string, label: t('images.attached', { n: i + 1 }) }] : []));
  const pos = Math.max(0, loaded.findIndex((l) => l.i === viewing));
  return (
    <div className={`msg-images ${images.length === 1 ? 'single' : 'grid'}`} data-cols={images.length === 2 || images.length === 4 ? 2 : 3}>
      {images.map((img, i) => (
        <MessageImage key={`${img.id}-${i}`} src={urls[img.id]} n={i + 1} onOpen={() => setViewing(i)} />
      ))}
      <ImageLightbox items={loaded} index={pos} open={viewing !== null} onIndex={(p) => setViewing(loaded[p]?.i ?? null)} onClose={() => setViewing(null)} />
    </div>
  );
}
