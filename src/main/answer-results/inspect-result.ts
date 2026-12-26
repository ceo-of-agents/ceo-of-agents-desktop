// What a result file is, read from its open descriptor only: its state against the limits, what a document says of itself, and whether
// it may be handed to another app. The file is not trusted. No Electron.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { ResultKind } from '../../shared/results';
import type { ResultState } from '../../shared/types';
import { inspectPicture, MAX_BITMAP_BYTES, MAX_PIXELS, type PictureInfo } from '../pictures/inspect';
import { PAGE_MAX_BYTES } from '../preview/policy';

export const MAX_DOCUMENT_BYTES = 512 * 1024;
/** A longer text file is not handed to another app: all of it is checked first. */
export const MAX_OPEN_TEXT_BYTES = 10 * 1024 * 1024;
const MAX_EXCERPT = 160;
const MAX_HEADING = 200;
const EXCERPT_HEAD = 16 * 1024;
const CHUNK = 64 * 1024;

export interface OpenFile {
  fd: number;
  size: number;
  file: string;
}

export type BitmapType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
export interface Bitmap {
  type: BitmapType;
  width: number;
  height: number;
  bytes: Buffer;
}
/** A bitmap ready to show, or an SVG that has to be drawn first. */
export type ResultPicture = ({ svg: false } & Bitmap) | ({ svg: true } & PictureInfo);

export type Looked =
  | { state: 'ok'; text?: string; bytes?: Buffer; picture?: ResultPicture }
  | { state: Extract<ResultState, 'tooLarge' | 'empty' | 'unreadable'> };

export const versionOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 32);

function readAt(fd: number, length: number, from = 0): Buffer {
  const bytes = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = fs.readSync(fd, bytes, got, length - got, from + got);
    if (n <= 0) break;
    got += n;
  }
  return bytes.subarray(0, got);
}

const starts = (b: Buffer, text: string, at = 0): boolean => b.length >= at + text.length && b.toString('latin1', at, at + text.length) === text;

const isGif = (head: Buffer): boolean => starts(head, 'GIF87a') || starts(head, 'GIF89a');

/** A picture by its content: PNG, JPEG, GIF, WebP or SVG, within the limits. */
export function lookPicture(open: OpenFile): { ok: true; picture: ResultPicture } | { ok: false; state: 'tooLarge' | 'unreadable' } {
  const head = readAt(open.fd, Math.min(open.size, 10));
  if (isGif(head)) {
    if (open.size > MAX_BITMAP_BYTES) return { ok: false, state: 'tooLarge' };
    const bytes = readAt(open.fd, open.size);
    if (bytes.length < 10) return { ok: false, state: 'unreadable' };
    const width = bytes.readUInt16LE(6);
    const height = bytes.readUInt16LE(8);
    if (!width || !height) return { ok: false, state: 'unreadable' };
    if (width * height > MAX_PIXELS) return { ok: false, state: 'tooLarge' };
    return { ok: true, picture: { svg: false, type: 'image/gif', width, height, bytes } };
  }
  const info = inspectPicture(open, open.file);
  if (!info.ok) return { ok: false, state: info.problem === 'tooBig' ? 'tooLarge' : 'unreadable' };
  const { ok: _ok, ...rest } = info;
  if (rest.type === 'image/svg+xml') return { ok: true, picture: { svg: true, ...rest } };
  return { ok: true, picture: { svg: false, type: rest.type, width: rest.width, height: rest.height, bytes: rest.bytes } };
}

/** The state of a file of this kind, with what was read to tell it. */
export function lookAt(open: OpenFile, kind: ResultKind): Looked {
  try {
    if (open.size <= 0) return { state: 'empty' };
    if (kind === 'picture') {
      const found = lookPicture(open);
      return found.ok ? { state: 'ok', picture: found.picture } : { state: found.state };
    }
    if (kind !== 'document' && kind !== 'page') return { state: 'ok' };
    if (open.size > (kind === 'document' ? MAX_DOCUMENT_BYTES : PAGE_MAX_BYTES)) return { state: 'tooLarge' };
    const bytes = readAt(open.fd, open.size);
    if (bytes.includes(0)) return { state: 'unreadable' };
    // Drops a BOM; bytes that are not UTF-8 become the replacement character.
    return { state: 'ok', bytes, ...(kind === 'document' ? { text: new TextDecoder('utf-8').decode(bytes) } : {}) };
  } catch {
    return { state: 'unreadable' };
  }
}

// ---------- what a document says of itself ----------

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm);
const plain = (node: MdNode): string =>
  node.type === 'image' || node.type === 'html' ? '' : node.type === 'break' ? ' ' : (node.value ?? (node.children ?? []).map(plain).join(''));
const oneLine = (node: MdNode): string => plain(node).replace(/\s+/g, ' ').trim();
const cap = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The first heading and the first sentence of the first paragraph, as plain text; front matter is not part of the document. */
export function describeDocument(text: string): { heading?: string; excerpt?: string } {
  const body = text.slice(0, EXCERPT_HEAD).replace(/^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)??(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '');
  let heading: string | undefined;
  let excerpt: string | undefined;
  for (const node of (parser.parse(body) as unknown as MdNode).children ?? []) {
    if (node.type === 'heading') heading ??= oneLine(node) || undefined;
    if (node.type === 'paragraph' && !excerpt) {
      const line = oneLine(node);
      excerpt = /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? (line || undefined);
    }
    if (heading && excerpt) break;
  }
  return { ...(heading ? { heading: cap(heading, MAX_HEADING) } : {}), ...(excerpt ? { excerpt: cap(excerpt, MAX_EXCERPT) } : {}) };
}

// ---------- what may be handed to another app ----------

function noNul(open: OpenFile): boolean {
  if (open.size > MAX_OPEN_TEXT_BYTES) return false;
  for (let at = 0; at < open.size; at += CHUNK) {
    if (readAt(open.fd, Math.min(CHUNK, open.size - at), at).includes(0)) return false;
  }
  return true;
}

const OPENABLE: Record<string, (head: Buffer, open: OpenFile) => boolean> = {
  '.md': (_head, open) => noNul(open),
  '.markdown': (_head, open) => noNul(open),
  '.txt': (_head, open) => noNul(open),
  '.pdf': (head) => starts(head, '%PDF-'),
  '.png': (head) => starts(head, '\x89PNG\r\n\x1a\n'),
  '.jpg': (head) => starts(head, '\xff\xd8\xff'),
  '.jpeg': (head) => starts(head, '\xff\xd8\xff'),
  '.gif': (head) => isGif(head),
  '.webp': (head) => starts(head, 'RIFF') && starts(head, 'WEBP', 8),
};

/** A fixed list, checked by the name of the real file AND by its content. Everything else is only shown in its folder. */
export function mayOpenOutside(open: OpenFile): boolean {
  const ext = path.extname(open.file).toLowerCase();
  if (!Object.hasOwn(OPENABLE, ext)) return false;
  try {
    return OPENABLE[ext](readAt(open.fd, Math.min(open.size, 12)), open);
  } catch {
    return false;
  }
}
