// Draws a picture away from the chat window (#272), which never loads an SVG or an animated file: a small SVG can hang whoever draws it,
// and an animation must become one still frame. A window that can be thrown away draws it and returns PNGs. No Electron here: the window is
// behind `DrawWindow` (see draw-window.ts).
import type { PictureSample } from '../../shared/picture-backing';
import type { PictureInfo } from './inspect';

/** The window that draws: one page, scripts run only from here. */
export interface DrawWindow {
  run(code: string): Promise<unknown>;
  /** Called when its process dies. */
  onGone(listener: () => void): void;
  /** Ends it and its process, also when it is stuck. */
  destroy(): void;
}

export type OpenDrawWindow = () => Promise<DrawWindow>;

export type DrawInput = Pick<PictureInfo, 'type' | 'bytes' | 'width' | 'height' | 'scalable'> & {
  animated?: boolean;
  /** For a thumbnail: the tile covers this box (long side at most four times its longer side) and there is no full drawing. */
  box?: { width: number; height: number };
};

export interface Drawing {
  /** For the chat: fits `TILE_BOX`. */
  tile: Buffer;
  /** For full screen; null when the original file serves. */
  full: Buffer | null;
  /** Small pixels for the transparency check. */
  sample: PictureSample;
}

export const TILE_BOX = { width: 1520, height: 760 };
export const FULL_LONG_SIDE = 4096;
export const FULL_PIXELS = 8_400_000;
export const SAMPLE_SIDE = 64;
export const DRAW_LIMIT_MS = 2000;
export const OPEN_LIMIT_MS = 15_000;
export const IDLE_MS = 30_000;

type Box = { width: number; height: number };

const sized = (w: number, h: number, scale: number): Box => ({ width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });

/** The sizes to draw at: an SVG grows to fill, a bitmap is never enlarged. */
export function drawSizes({ width, height, scalable, animated, box }: Pick<DrawInput, 'width' | 'height' | 'scalable' | 'animated' | 'box'>): { tile: Box; full: Box | null; sample: Box } {
  if (box) {
    const cover = Math.min(Math.max(box.width / width, box.height / height), (4 * Math.max(box.width, box.height)) / Math.max(width, height));
    return { tile: sized(width, height, scalable ? cover : Math.min(cover, 1)), full: null, sample: sized(width, height, SAMPLE_SIDE / Math.max(width, height)) };
  }
  const fit = Math.min(TILE_BOX.width / width, TILE_BOX.height / height);
  const long = Math.max(width, height);
  return {
    tile: sized(width, height, scalable ? fit : Math.min(fit, 1)),
    full: scalable ? sized(width, height, Math.min(FULL_LONG_SIDE / long, Math.sqrt(FULL_PIXELS / (width * height)))) : animated ? sized(width, height, 1) : null,
    sample: sized(width, height, SAMPLE_SIDE / long),
  };
}

/**
 * The script run in the page. A bitmap is decoded as its first frame, turned as its EXIF says; an SVG only through an image element,
 * where it runs no script and loads nothing. The image is never put in the document, so an animation in it does not run and the first
 * frame is drawn. Every value put into the script is made here.
 */
function drawScript({ type, bytes, scalable }: DrawInput, sizes: ReturnType<typeof drawSizes>): string {
  const data = JSON.stringify(bytes.toString('base64'));
  return `(async (data, type, sizes) => {
    let source;
    if (${scalable}) {
      source = new Image();
      await new Promise((done, failed) => { source.onload = done; source.onerror = failed; source.src = 'data:' + type + ';base64,' + data; });
    } else {
      const text = atob(data);
      const raw = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) raw[i] = text.charCodeAt(i);
      source = await createImageBitmap(new Blob([raw], { type }));
    }
    const draw = ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, width, height);
      return { canvas, context };
    };
    const png = (size) => size && draw(size).canvas.toDataURL('image/png');
    const small = draw(sizes.sample).context.getImageData(0, 0, sizes.sample.width, sizes.sample.height).data;
    return { tile: png(sizes.tile), full: png(sizes.full), sample: btoa(String.fromCharCode(...small)) };
  })(${data}, ${JSON.stringify(type)}, ${JSON.stringify(sizes)})`;
}

const PNG_URL = 'data:image/png;base64,';
const pngBytes = (url: unknown): Buffer | null => (typeof url === 'string' && url.startsWith(PNG_URL) && url.length > PNG_URL.length ? Buffer.from(url.slice(PNG_URL.length), 'base64') : null);

function drawingOf(result: unknown, sizes: ReturnType<typeof drawSizes>): Drawing | null {
  const r = result as { tile?: unknown; full?: unknown; sample?: unknown } | null;
  const tile = pngBytes(r?.tile);
  const full = sizes.full ? pngBytes(r?.full) : null;
  const rgba = typeof r?.sample === 'string' ? Buffer.from(r.sample, 'base64') : null;
  if (!tile || (sizes.full && !full) || !rgba || rgba.length !== sizes.sample.width * sizes.sample.height * 4) return null;
  return { tile, full, sample: { ...sizes.sample, rgba } };
}

export interface PictureDrawer {
  /** One drawing at a time, in order. Never throws. */
  draw(input: DrawInput): Promise<Drawing | 'unreadable'>;
  /** Ends the window; later calls answer 'unreadable'. */
  dispose(): void;
}

export function createPictureDrawer(open: OpenDrawWindow, { limitMs = DRAW_LIMIT_MS, openLimitMs = OPEN_LIMIT_MS, idleMs = IDLE_MS } = {}): PictureDrawer {
  let current: DrawWindow | null = null;
  let abort: (() => void) | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let disposed = false;

  const drop = (window: DrawWindow) => {
    if (current === window) current = null;
    try {
      window.destroy();
    } catch {
      // already gone
    }
  };

  /** `work`, or a rejection when it takes too long or `abort` is called. */
  const within = <T>(work: Promise<T>, ms: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => abort?.(), ms);
      abort = () => {
        clearTimeout(timer);
        reject(new Error('drawing stopped'));
      };
      work.then(resolve, reject).finally(() => clearTimeout(timer));
    });

  async function openWindow(): Promise<DrawWindow> {
    const opening = open();
    try {
      const window = await within(opening, openLimitMs);
      window.onGone(() => {
        if (current !== window) return;
        abort?.();
        drop(window);
      });
      return window;
    } catch (e) {
      // One that opens after the limit is not kept.
      opening.then(drop, () => undefined);
      throw e;
    }
  }

  async function one(input: DrawInput): Promise<Drawing | 'unreadable'> {
    if (disposed) return 'unreadable';
    clearTimeout(idle);
    try {
      const sizes = drawSizes(input);
      current ??= await openWindow();
      const window = current;
      if (disposed) {
        drop(window);
        return 'unreadable';
      }
      try {
        const drawing = drawingOf(await within(window.run(drawScript(input, sizes)), limitMs), sizes);
        return drawing ?? 'unreadable';
      } catch {
        // Too long, dead or a picture it cannot decode: the next one gets a new window.
        drop(window);
        return 'unreadable';
      }
    } catch {
      return 'unreadable';
    } finally {
      abort = null;
      if (current) {
        idle = setTimeout(() => current && drop(current), idleMs);
        idle.unref?.();
      }
    }
  }

  return {
    draw(input) {
      const next = queue.then(() => one(input));
      queue = next;
      return next;
    },
    dispose() {
      disposed = true;
      clearTimeout(idle);
      abort?.();
      if (current) drop(current);
    },
  };
}
