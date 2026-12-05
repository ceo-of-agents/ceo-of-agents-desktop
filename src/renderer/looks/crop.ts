// The crop of a picture (pure): geometry, limits and the checks on a source file. The canvas export is in `look-image.ts`.
import { hasImageMagic } from '../../shared/images';
import type { ImageMediaType } from '../../shared/types';

/** The stored picture is a square PNG of this many px. */
export const PICTURE_SIZE = 256;
/** Source files up to this size are accepted (same as the org icon). */
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
/** The stored PNG is at most this size. */
export const MAX_STORED_BYTES = 1024 * 1024;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** The crop frame on screen, in px. */
export const FRAME_PX = 240;
/** Arrow keys move the picture this many screen px. */
export const KEY_STEP_PX = 4;
export const KEY_ZOOM_STEP = 0.1;

/** The crop: `zoom` 1 to 4, `cx` and `cy` the centre of the visible square in source px. */
export interface CropState {
  zoom: number;
  cx: number;
  cy: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Centred, zoom 1: the square of the short side ("cover"). */
export const initialCrop = (w: number, h: number): CropState => ({ zoom: MIN_ZOOM, cx: w / 2, cy: h / 2 });

/** Side in source px of the visible square. */
export const visibleSide = (w: number, h: number, zoom: number): number => Math.min(w, h) / clamp(zoom, MIN_ZOOM, MAX_ZOOM);

/** Keeps the zoom in range and the visible square inside the image. */
export function clampCrop(w: number, h: number, c: CropState): CropState {
  const zoom = clamp(c.zoom, MIN_ZOOM, MAX_ZOOM);
  const side = visibleSide(w, h, zoom);
  return { zoom, cx: clamp(c.cx, side / 2, w - side / 2), cy: clamp(c.cy, side / 2, h - side / 2) };
}

/** The source square to draw: top-left corner and side, in source px. */
export function cropRect(w: number, h: number, c: CropState): { sx: number; sy: number; side: number } {
  const k = clampCrop(w, h, c);
  const side = visibleSide(w, h, k.zoom);
  return { sx: k.cx - side / 2, sy: k.cy - side / 2, side };
}

/** Moves the picture by `dx`, `dy` screen px inside a frame of `frame` px (the picture follows the pointer). */
export function panBy(w: number, h: number, c: CropState, dx: number, dy: number, frame = FRAME_PX): CropState {
  const side = visibleSide(w, h, c.zoom);
  const per = side / frame;
  return clampCrop(w, h, { ...c, cx: c.cx - dx * per, cy: c.cy - dy * per });
}

/** Sets the zoom, keeping the centre (and so the visible square inside the image). */
export const zoomTo = (w: number, h: number, c: CropState, zoom: number): CropState => clampCrop(w, h, { ...c, zoom });

/** Where the whole image sits inside the frame (px, relative to the frame) so that the crop square fills it. */
export function displayRect(w: number, h: number, c: CropState, frame = FRAME_PX): { left: number; top: number; width: number; height: number } {
  const { sx, sy, side } = cropRect(w, h, c);
  const scale = frame / side;
  return { left: -sx * scale, top: -sy * scale, width: w * scale, height: h * scale };
}

/** A source with a short side under 256 px is accepted with a note. */
export const isSmallPicture = (w: number, h: number): boolean => Math.min(w, h) < PICTURE_SIZE;

/** The checks of a dropped file, like the ones the picker does in main: size first, then the signature. */
export function checkPictureBytes(bytes: Uint8Array, size: number = bytes.length): { ok: true; mediaType: ImageMediaType } | { ok: false; error: 'tooLarge' | 'unsupported' } {
  if (size > MAX_SOURCE_BYTES) return { ok: false, error: 'tooLarge' };
  for (const mediaType of ['image/png', 'image/jpeg', 'image/webp'] as const) if (hasImageMagic(bytes, mediaType)) return { ok: true, mediaType };
  return { ok: false, error: 'unsupported' };
}

/** Bytes of a base64 string (no prefix). */
export const base64ByteLength = (b64: string): number => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/** True when the exported PNG may be stored. */
export const exportFits = (b64: string): boolean => b64.length > 0 && base64ByteLength(b64) <= MAX_STORED_BYTES;

/** The base64 part of a `data:` URL, else null. */
export function dataUrlToBase64(url: string): string | null {
  const m = /^data:[^;,]+;base64,(.+)$/s.exec(url);
  return m ? m[1] : null;
}

/** Bytes from base64 (no prefix). */
export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Base64 (no prefix) from bytes. */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
