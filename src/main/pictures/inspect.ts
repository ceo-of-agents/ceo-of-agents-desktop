// What an opened picture file is: its type, told by its content, and its size, told by its header. The file is not trusted: the limits are
// checked before the body is read, and nothing here decodes pixels.
import fs from 'node:fs';
import path from 'node:path';

export const MAX_SVG_BYTES = 2 * 1024 * 1024;
export const MAX_BITMAP_BYTES = 10 * 1024 * 1024;
/** Largest bitmap (an SVG is drawn to fit, whatever size it says). */
export const MAX_PIXELS = 25_000_000;
/** Longest side an SVG may declare: Chromium draws a far larger one as nothing. */
export const MAX_SVG_SIDE = 1_000_000;
const HEAD_BYTES = 64 * 1024;
const SUPPORTED_EXT = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp']);

export type PictureType = 'image/svg+xml' | 'image/png' | 'image/jpeg' | 'image/webp';
export type InspectProblem = 'tooBig' | 'unreadable' | 'type';

export interface PictureInfo {
  type: PictureType;
  /** As shown: an EXIF rotation is already applied. */
  width: number;
  height: number;
  scalable: boolean;
  animated: boolean;
  bytes: Buffer;
}

export type Inspected = ({ ok: true } & PictureInfo) | { ok: false; problem: InspectProblem };

type Size = { width: number; height: number; animated: boolean };

const is = (b: Buffer, at: number, text: string): boolean => b.length >= at + text.length && b.toString('latin1', at, at + text.length) === text;

function sniff(head: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | 'gif' | null {
  if (is(head, 0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (is(head, 0, '\xff\xd8\xff')) return 'image/jpeg';
  if (is(head, 0, 'RIFF') && is(head, 8, 'WEBP')) return 'image/webp';
  return is(head, 0, 'GIF8') ? 'gif' : null;
}

function png(b: Buffer): Size | null {
  if (b.length < 33 || b.readUInt32BE(8) !== 13 || !is(b, 12, 'IHDR')) return null;
  let animated = false;
  // Chunks up to the image data: an animation is announced before it.
  for (let at = 8; at + 8 <= b.length && !is(b, at + 4, 'IDAT'); at += 12 + b.readUInt32BE(at)) {
    if (is(b, at + 4, 'acTL')) animated = true;
  }
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), animated };
}

/** The EXIF orientation in an APP1 segment's data (1 when there is none). */
function orientation(data: Buffer): number {
  if (!is(data, 0, 'Exif\0\0')) return 1;
  const tiff = data.subarray(6);
  const little = is(tiff, 0, 'II');
  if (tiff.length < 8 || (!little && !is(tiff, 0, 'MM'))) return 1;
  const u16 = (o: number) => (little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return 1;
  for (let i = 0, at = ifd + 2; i < u16(ifd) && at + 12 <= tiff.length; i++, at += 12) {
    if (u16(at) === 0x0112) return u16(at + 8);
  }
  return 1;
}

function jpeg(b: Buffer): Size | null {
  let turned = false;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++; // fill byte
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // the image ends or its data starts with no size before
    const length = b.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > b.length) return null;
    if (marker === 0xe1) {
      const o = orientation(b.subarray(at + 4, at + 2 + length));
      turned ||= o >= 5 && o <= 8;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 7) return null;
      const height = b.readUInt16BE(at + 5);
      const width = b.readUInt16BE(at + 7);
      return { width: turned ? height : width, height: turned ? width : height, animated: false };
    }
    at += 2 + length;
  }
  return null;
}

function webp(b: Buffer): Size | null {
  if (b.length < 30) return null;
  if (is(b, 12, 'VP8 ')) {
    return is(b, 23, '\x9d\x01\x2a') ? { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, animated: false } : null;
  }
  if (is(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (!is(b, 12, 'VP8X')) return null;
  let animated = (b[20] & 0x02) !== 0;
  for (let at = 12; at + 8 <= b.length; at += 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) % 2)) {
    if (is(b, at, 'ANIM')) animated = true;
  }
  return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1, animated };
}

// ---------- SVG: read by hand, in one pass (no expression that can backtrack over the file) ----------

/** The attributes of the root `<svg>` element, or null when the first element is not one. */
function svgRoot(text: string): Map<string, string> | null {
  const space = (c: string | undefined) => c === ' ' || c === '\t' || c === '\r' || c === '\n';
  let i = 0;
  const skip = () => {
    while (space(text[i])) i++;
  };
  // The XML declaration, processing instructions and comments before the root.
  for (;;) {
    skip();
    const close = text.startsWith('<?', i) ? '?>' : text.startsWith('<!--', i) ? '-->' : null;
    if (!close) break;
    const end = text.indexOf(close, i + 2);
    if (end < 0) return null;
    i = end + close.length;
  }
  if (!text.startsWith('<svg', i)) return null;
  i += 4;
  if (!space(text[i]) && text[i] !== '>' && text[i] !== '/') return null;
  const attrs = new Map<string, string>();
  for (;;) {
    skip();
    if (text[i] === '>' || text.startsWith('/>', i)) return attrs;
    const from = i;
    while (i < text.length && !space(text[i]) && !'=/><"\''.includes(text[i])) i++;
    const name = text.slice(from, i);
    skip();
    if (!name || text[i] !== '=') return null;
    i++;
    skip();
    const quote = text[i];
    if (quote !== '"' && quote !== "'") return null;
    const end = text.indexOf(quote, i + 1);
    if (end < 0) return null;
    attrs.set(name, text.slice(i + 1, end));
    i = end + 1;
  }
}

const PX: Record<string, number> = { '': 1, none: 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
const LENGTH = /^\s*\+?(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|none|pt|pc|mm|cm|in)?\s*$/;

/** A length in pixels; undefined when absent or relative (%, em): the viewBox then says. */
function length(value: string | undefined): number | undefined {
  if (value === undefined || value.length > 64) return undefined;
  const m = LENGTH.exec(value);
  return m ? Number(m[1]) * PX[m[2] ?? ''] : undefined;
}

function svg(bytes: Buffer): Size | 'notSvg' | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); // drops a BOM
  } catch {
    return null;
  }
  const attrs = text.includes('\0') ? null : svgRoot(text);
  // A document type or entities are refused wherever they stand, also before the root.
  const declares = /<!(?:doctype|entity)/i.test(text);
  if (!attrs) return declares && text.includes('<svg') ? null : 'notSvg';
  if (declares) return null;
  const declared = /^<\?xml[^>]{0,200}?encoding\s*=\s*["']([^"']*)/.exec(text.slice(0, 256))?.[1];
  if (declared && !/^(utf-8|us-ascii)$/i.test(declared)) return null;
  const box = attrs.get('viewBox')?.trim();
  const view = box && box.length <= 256 ? box.split(/[\s,]+/).map(Number) : [];
  const ratio = view.length === 4 && view.every(Number.isFinite) && view[2] > 0 && view[3] > 0 ? view[2] / view[3] : null;
  let width = length(attrs.get('width'));
  let height = length(attrs.get('height'));
  if (width === undefined && height === undefined && ratio !== null) [width, height] = [view[2], view[3]];
  else if (width === undefined && height !== undefined && ratio !== null) width = height * ratio;
  else if (height === undefined && width !== undefined && ratio !== null) height = width / ratio;
  const ok = (n: number | undefined): n is number => n !== undefined && n > 0 && n <= MAX_SVG_SIDE;
  return ok(width) && ok(height) ? { width, height, animated: false } : null;
}

function read(fd: number, length: number): Buffer {
  const bytes = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = fs.readSync(fd, bytes, got, length - got, got);
    if (n <= 0) break;
    got += n;
  }
  return bytes.subarray(0, got);
}

/** Reads and checks an open picture file (the caller closes it). `name` only tells apart "not this type" from "cannot be read". Never throws. */
export function inspectPicture(file: { fd: number; size: number }, name: string): Inspected {
  const ext = path.extname(name).toLowerCase();
  const unsupported: Inspected = { ok: false, problem: SUPPORTED_EXT.has(ext) ? 'unreadable' : 'type' };
  const unreadable: Inspected = { ok: false, problem: 'unreadable' };
  const tooBig: Inspected = { ok: false, problem: 'tooBig' };
  try {
    if (file.size <= 0) return unsupported;
    const head = read(file.fd, Math.min(file.size, HEAD_BYTES));
    const kind = sniff(head);
    if (kind === 'gif') return unsupported;
    if (kind) {
      if (file.size > MAX_BITMAP_BYTES) return tooBig;
      const bytes = read(file.fd, file.size);
      const size = bytes.length === file.size ? (kind === 'image/png' ? png : kind === 'image/jpeg' ? jpeg : webp)(bytes) : null;
      if (!size || size.width <= 0 || size.height <= 0) return unreadable;
      if (size.width * size.height > MAX_PIXELS) return tooBig;
      return { ok: true, type: kind, scalable: false, bytes, ...size };
    }
    // Maybe an SVG: text that starts with a tag.
    const start = head.subarray(0, 256).toString('utf8').replace(/^\ufeff/, '').trimStart();
    if (!start.startsWith('<') && ext !== '.svg') return unsupported;
    if (file.size > MAX_SVG_BYTES) return ext === '.svg' || head.includes('<svg') ? tooBig : unsupported;
    const bytes = read(file.fd, file.size);
    const size = bytes.length === file.size ? svg(bytes) : null;
    if (size === 'notSvg') return unsupported;
    return size ? { ok: true, type: 'image/svg+xml', scalable: true, bytes, ...size } : unreadable;
  } catch {
    return unreadable;
  }
}
