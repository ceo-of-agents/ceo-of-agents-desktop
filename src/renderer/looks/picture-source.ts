// Getting a source picture for a look: the native picker (through main) or a file dropped on the dialog. Nothing is written here.
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { api } from '../api';
import { bytesToBase64, checkPictureBytes, MAX_SOURCE_BYTES } from './crop';
import { decodeImage, type DecodedImage } from './look-image';

export type PictureError = 'notAFile' | 'tooLarge' | 'unsupported' | 'decode';

/** `onImage` gets the decoded picture; `error` is the last problem (null when none). */
export function usePictureSource(orgId: string, onImage: (image: DecodedImage) => void) {
  const [error, setError] = useState<PictureError | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = async (mediaType: string, base64: string) => {
    try {
      const image = await decodeImage(`data:${mediaType};base64,${base64}`);
      if (!alive.current) return;
      setError(null);
      onImage(image);
    } catch {
      if (alive.current) setError('decode');
    }
  };
  const choose = async () => {
    setError(null);
    try {
      const pick = await api().pickPictureSource(orgId);
      if (!alive.current || !pick) return;
      if (!pick.ok) setError(pick.error === 'writeFailed' ? 'decode' : pick.error);
      else await load(pick.mediaType, pick.data);
    } catch {
      if (alive.current) setError('decode');
    }
  };
  const drop = async (e: DragEvent) => {
    e.preventDefault();
    const item = e.dataTransfer.items?.[0] as (DataTransferItem & { webkitGetAsEntry?: () => { isFile: boolean } | null }) | undefined;
    const file = e.dataTransfer.files?.[0];
    if (!file || (item?.webkitGetAsEntry && item.webkitGetAsEntry()?.isFile === false)) {
      setError('notAFile');
      return;
    }
    setError(null);
    if (file.size > MAX_SOURCE_BYTES) {
      setError('tooLarge');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const check = checkPictureBytes(bytes, file.size);
      if (!check.ok) setError(check.error);
      else await load(check.mediaType, bytesToBase64(bytes));
    } catch {
      if (alive.current) setError('decode');
    }
  };
  return { error, clearError: () => setError(null), choose, drop };
}
