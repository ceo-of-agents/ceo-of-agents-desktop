// The pictures a result document shows, read for it: the window gets `data:` URLs, never a path and never an SVG. A relative path is
// under the document's own folder; the same folders as everywhere are allowed. Nothing is fetched from the network. No Electron.
import fs from 'node:fs';
import path from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { openAllowed, type AllowedRoots, type OpenedPath } from '../files/allowed-path';
import type { PictureDrawer } from '../pictures/draw';
import { lookPicture, type ResultPicture } from './inspect-result';

export const MAX_DOCUMENT_PICTURES = 20;
/** All the pictures of one document together, as files. */
export const MAX_DOCUMENT_PICTURE_BYTES = 20 * 1024 * 1024;

interface MdNode {
  type: string;
  url?: string;
  identifier?: string;
  children?: MdNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** The sources of a document's images, each once, in order, at most `MAX_DOCUMENT_PICTURES`. */
export function documentPictureSrcs(text: string): string[] {
  if (!text.includes('![')) return [];
  const definitions = new Map<string, string>();
  const images: MdNode[] = [];
  const stack: MdNode[] = [parser.parse(text) as unknown as MdNode];
  while (stack.length > 0) {
    const node = stack.pop() as MdNode;
    if (node.type === 'definition' && !definitions.has(node.identifier ?? '')) definitions.set(node.identifier ?? '', node.url ?? '');
    if (node.type === 'image' || node.type === 'imageReference') images.push(node);
    for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) stack.push((node.children as MdNode[])[i]);
  }
  const srcs = images.map((n) => (n.type === 'image' ? n.url : definitions.get(n.identifier ?? '')) ?? '').filter(Boolean);
  return [...new Set(srcs)].slice(0, MAX_DOCUMENT_PICTURES);
}

/** No URL (a Windows drive is not a scheme), no `//host`, no control characters. */
function isLocal(src: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/^[\\/]{2}/.test(src) || /[\u0000-\u001f\u007f-\u009f]/.test(src)) return false;
  return /^[A-Za-z]:[\\/]/.test(src) || !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src);
}

function openFrom(folder: string, src: string, roots: AllowedRoots): OpenedPath | null {
  let decoded = src;
  try {
    decoded = decodeURIComponent(src);
  } catch {
    // not percent-encoded
  }
  let found: OpenedPath | null = null;
  for (const form of new Set([src, decoded])) {
    if (!isLocal(form)) continue;
    // `..` is common in a document: it is worked out here, and the result goes through the folder check like any path.
    found = openAllowed(path.isAbsolute(form) || /^[\\/]/.test(form) ? form : path.resolve(folder, form), roots);
    if (found.ok || found.problem !== 'missing') break;
  }
  return found;
}

/** A `data:` URL: the bitmap as it is, an SVG drawn to a PNG; null when it cannot be drawn. */
export async function pictureUrl(picture: ResultPicture, drawer: PictureDrawer | null): Promise<string | null> {
  if (!picture.svg) return `data:${picture.type};base64,${picture.bytes.toString('base64')}`;
  const drawing = drawer ? await drawer.draw(picture) : 'unreadable';
  return drawing === 'unreadable' ? null : `data:image/png;base64,${(drawing.full ?? drawing.tile).toString('base64')}`;
}

export async function documentPictures(text: string, folder: string, roots: AllowedRoots, drawer: () => PictureDrawer | null): Promise<Array<{ src: string; dataUrl: string | null }>> {
  const out: Array<{ src: string; dataUrl: string | null }> = [];
  let total = 0;
  for (const src of documentPictureSrcs(text)) {
    let dataUrl: string | null = null;
    try {
      const open = isLocal(src) ? openFrom(folder, src, roots) : null;
      if (open?.ok) {
        let found: ReturnType<typeof lookPicture> | null = null;
        try {
          if (open.size > 0 && total + open.size <= MAX_DOCUMENT_PICTURE_BYTES) found = lookPicture(open);
        } finally {
          fs.closeSync(open.fd);
        }
        if (found?.ok) {
          total += open.size;
          dataUrl = await pictureUrl(found.picture, found.picture.svg ? drawer() : null);
        }
      }
    } catch (e) {
      console.error('could not read a picture of a document', e);
    }
    out.push({ src, dataUrl });
  }
  return out;
}
