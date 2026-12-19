// Decoding a source picture and exporting the crop on a canvas (DOM). The geometry is the design system's `cropRect`.
import { cropRect, type CropValue } from '@ceo-of-agents/design-system';
import { dataUrlToBase64, exportFits, MAX_ZOOM, PICTURE_SIZE } from './crop';

export interface DecodedImage {
  width: number;
  height: number;
  source: CanvasImageSource;
  /** `data:` URL of the source, for the crop view. */
  url: string;
}

/** Decodes a `data:` URL; rejects when it is not a picture the browser can open. */
export function decodeImage(url: string): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve({ width: img.naturalWidth, height: img.naturalHeight, source: img, url }) : reject(new Error('empty')));
    img.onerror = () => reject(new Error('decode'));
    img.src = url;
  });
}

/**
 * The crop as a 256 x 256 PNG, base64 without prefix. Drawing on a canvas drops EXIF and location data. Throws when the canvas
 * is unavailable or the PNG is over 1 MB. `makeCanvas` is for tests.
 */
export function exportCropPng(image: DecodedImage, crop: CropValue, makeCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')): string {
  const canvas = makeCanvas();
  canvas.width = PICTURE_SIZE;
  canvas.height = PICTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  const { sx, sy, side } = cropRect(image.width, image.height, crop, MAX_ZOOM);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image.source, sx, sy, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
  const b64 = dataUrlToBase64(canvas.toDataURL('image/png'));
  if (!b64 || !exportFits(b64)) throw new Error('export');
  return b64;
}
