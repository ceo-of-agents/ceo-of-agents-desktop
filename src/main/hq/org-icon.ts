// The org's icon: `company/icon.png` in the hq folder (a fixed path, no org.yaml key). It travels with git, but the
// app never commits or pushes it: it only writes and deletes the file in the working tree. Nothing is kept in userData.
import fs from 'node:fs';
import { hasImageMagic } from '../../shared/images';
import { hasPngSignature, openHqFile, pngSize, readOpenFile, removeHqFile, stampOf, writeHqPng } from './hq-image';
import type { ImageMediaType, OrgIconPick, OrgIconResult } from '../../shared/types';

export const ORG_ICON_PATH = 'company/icon.png';
/** The stored icon is a square PNG of this many pixels (crisp at 40 px on a retina screen). */
export const ORG_ICON_SIZE = 256;
/** Largest stored icon the app reads back. */
export const MAX_ORG_ICON_FILE = 1024 * 1024;
/** Largest source file the user may pick. */
export const MAX_ORG_ICON_UPLOAD = 10 * 1024 * 1024;
/** Source formats the renderer decodes (Electron's nativeImage cannot decode WebP on macOS; Chromium can). */
export const ORG_ICON_SOURCE_TYPES: readonly ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp'];

// Windows has no O_NONBLOCK: 0 there, and the fstat check still applies.
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;

export { pngSize };

const ICON_PARTS = ['company', 'icon.png'] as const;

/** `<mtimeMs>-<size>` of a usable icon file, else null. The renderer refetches the icon when it changes. */
export function orgIconStamp(hqPath: string): string | null {
  const f = openHqFile(hqPath, ICON_PARTS, MAX_ORG_ICON_FILE);
  if (!f) return null;
  fs.closeSync(f.fd);
  return stampOf(f.stat);
}

/** The icon as a `data:image/png;base64,` URL, or null when there is none or it is not a usable PNG. */
export function readOrgIcon(hqPath: string): string | null {
  const f = openHqFile(hqPath, ICON_PARTS, MAX_ORG_ICON_FILE);
  if (!f) return null;
  const bytes = readOpenFile(f);
  return bytes && hasPngSignature(bytes) ? `data:image/png;base64,${bytes.toString('base64')}` : null;
}

/**
 * Writes the icon from the PNG the renderer made (it decodes and resizes the picked image). The bytes are not trusted:
 * full PNG signature, at most MAX_ORG_ICON_FILE, and an IHDR of exactly ORG_ICON_SIZE x ORG_ICON_SIZE; nothing else is written.
 */
export function writeOrgIcon(hqPath: string, png: Buffer): OrgIconResult {
  return writeHqPng(hqPath, ICON_PARTS, png, ORG_ICON_SIZE, MAX_ORG_ICON_FILE);
}

/** Deletes the icon file when it is a regular file (never a link's target). A missing file counts as done. */
export function removeOrgIcon(hqPath: string): { ok: boolean } {
  return removeHqFile(hqPath, ICON_PARTS);
}

/**
 * Reads a file the user picked as the source of an icon, for the renderer to decode. It must be a regular file: the open is
 * non-blocking (a FIFO cannot hang it) and the check is an fstat of the open descriptor, so a FIFO, a device or a folder is
 * refused ("notAFile") without being read. The size cap is checked before reading, the type by its first bytes.
 */
export function readOrgIconSource(file: string): OrgIconPick {
  let fd = -1;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { ok: false, error: 'notAFile' };
    if (stat.size > MAX_ORG_ICON_UPLOAD) return { ok: false, error: 'tooLarge' };
    if (stat.size === 0) return { ok: false, error: 'unsupported' };
    const bytes = Buffer.alloc(stat.size);
    let got = 0;
    while (got < bytes.length) {
      const n = fs.readSync(fd, bytes, got, bytes.length - got, got);
      if (n <= 0) break;
      got += n;
    }
    const data = bytes.subarray(0, got);
    const mediaType = ORG_ICON_SOURCE_TYPES.find((t) => hasImageMagic(data, t));
    if (!mediaType) return { ok: false, error: 'unsupported' };
    return { ok: true, mediaType, data: data.toString('base64') };
  } catch {
    return { ok: false, error: 'writeFailed' };
  } finally {
    if (fd >= 0) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}
