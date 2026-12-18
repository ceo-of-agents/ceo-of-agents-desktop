// Images around the composer: the thumbnails waiting in the box, and the ones shown with a user message in the thread. The package's image attachments.
import { useEffect, useState } from 'react';
import { AttachmentList, FileAttachment, ImageAttachment } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { ThreadImageRef } from '../shared/types';
import type { DraftImage } from './composer-images';
import { loadImage } from './image-cache';
import { ImageLightbox } from './ImageLightbox';

/** The thumbnails inside the composer box, each with a remove button. They go inside an `AttachmentList`. */
export function ComposerThumbItems({ images, onRemove, onOpen }: { images: DraftImage[]; onRemove(key: string): void; /** Opens the thumbnail in the lightbox (its index in `images`). */ onOpen?(index: number): void }) {
  return (
    <>
      {images.map((img, i) => (
        <ImageAttachment
          key={img.key}
          name={t('images.attached', { n: i + 1 })}
          src={`data:${img.attachment.mediaType};base64,${img.attachment.data}`}
          removeLabel={t('composer.removeImage')}
          onRemove={() => onRemove(img.key)}
          onOpen={onOpen ? () => onOpen(i) : undefined}
          openLabel={onOpen ? t('images.open', { name: t('images.attached', { n: i + 1 }) }) : undefined}
        />
      ))}
    </>
  );
}

/** The images of a user message, above its text: a grid of tiles that open the lightbox. `src` undefined while an image loads, null when it is gone. */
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
    <>
      <AttachmentList label={t('composer.attachedFiles')} layout="grid">
        {images.map((img, i) => {
          const name = t('images.attached', { n: i + 1 });
          const src = urls[img.id];
          if (src === null) return <FileAttachment key={`${img.id}-${i}`} name={name} status="error" errorLabel={t('images.notAvailable')} />;
          if (src === undefined) return <FileAttachment key={`${img.id}-${i}`} name={name} status="uploading" uploadingLabel={t('images.loading', { name })} />;
          return <ImageAttachment key={`${img.id}-${i}`} placement="message" name={name} src={src} openLabel={t('images.open', { name })} onOpen={() => setViewing(i)} />;
        })}
      </AttachmentList>
      <ImageLightbox items={loaded} index={pos} open={viewing !== null} onIndex={(p) => setViewing(loaded[p]?.i ?? null)} onClose={() => setViewing(null)} />
    </>
  );
}
