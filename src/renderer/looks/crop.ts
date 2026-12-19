// The limits of a look picture (pure) and the checks on a source file. The crop geometry is the design system's (`cropRect`); the canvas export is in `look-image.ts`.
import { hasImageMagic } from '../../shared/images';
import type { ImageMediaType } from '../../shared/types';

/** The stored picture is a square PNG of this many px. */
export const PICTURE_SIZE = 256;
/** Source files up to this size are accepted (same as the org icon). */
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
/** The stored PNG is at most this size. */
export const MAX_STORED_BYTES = 1024 * 1024;
/** The largest crop zoom. */
export const MAX_ZOOM = 4;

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
