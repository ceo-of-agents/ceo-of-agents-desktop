// The fixed rules of an isolated page: its scheme, what may be asked for, the headers of every answer. Pure: no Electron.
import { refusedSrc } from '../files/allowed-path';

export const PAGE_SCHEME = 'coa-preview';

export const pageOrigin = (host: string): string => `${PAGE_SCHEME}://${host}`;

export const PAGE_MAX_BYTES = 5 * 1024 * 1024;
export const ASSET_MAX_BYTES = 20 * 1024 * 1024;
export const PAGE_TYPE = 'text/html; charset=utf-8';

/** What a page may load from its folder, by extension. No data files and no other HTML: a page reads only what it shows. */
const ASSET_TYPES: ReadonlyMap<string, string> = new Map([
  ['css', 'text/css; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['mjs', 'text/javascript; charset=utf-8'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
  ['avif', 'image/avif'],
  ['ico', 'image/x-icon'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'],
  ['otf', 'font/otf'],
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
]);

export function assetType(name: string): string | null {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? null : (ASSET_TYPES.get(name.slice(dot + 1).toLowerCase()) ?? null);
}

/** One name of a path, already decoded. */
export function refusedName(name: string, platform: NodeJS.Platform = process.platform): boolean {
  // Empty, `.`, `..` and hidden names.
  if (!name || name.startsWith('.')) return true;
  // A separator that came in encoded, or a second layer of encoding.
  if (/[\\/]/.test(name) || /%[0-9a-f]{2}/i.test(name)) return true;
  // Control characters and colons; on Windows also trailing dots and spaces and device names.
  if (refusedSrc(name, platform)) return true;
  // Windows: the short form of another name (`SECRET~1`).
  return platform === 'win32' && /~\d/.test(name);
}

/** The names of a URL path as it arrives (percent-encoded), or null when any of them is refused. */
export function pathNames(pathname: string, platform: NodeJS.Platform = process.platform): string[] | null {
  if (!pathname.startsWith('/') || pathname.length > 4096) return null;
  const names: string[] = [];
  for (const raw of pathname.slice(1).split('/')) {
    let name: string;
    try {
      name = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (refusedName(name, platform)) return null;
    names.push(name);
  }
  return names;
}

/** What the page's session lets through: its own origin, and data it made itself. */
export function requestAllowed(url: string, host: string): boolean {
  return url.startsWith(`${pageOrigin(host)}/`) || url.startsWith('data:') || url.startsWith(`blob:${pageOrigin(host)}/`) || url.startsWith('blob:null/');
}

/**
 * `sandbox` without `allow-same-origin` gives the page an opaque origin (no storage, no devices), so its own files are named by
 * their origin, never by `'self'`. `webrtc 'block'` does nothing in today's Chromium: WebRTC is closed by the other layers.
 */
export function contentSecurityPolicy(host: string): string {
  const o = pageOrigin(host);
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src 'unsafe-inline' ${o}`,
    `style-src 'unsafe-inline' ${o}`,
    `img-src ${o} data: blob:`,
    `font-src ${o} data:`,
    `media-src ${o} data: blob:`,
    "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "webrtc 'block'",
  ].join('; ');
}

/** The headers of every answer, refusals included. */
export function responseHeaders(host: string, type?: string): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(host),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-DNS-Prefetch-Control': 'off',
    // A video cannot be put in a window that stays above every other.
    'Permissions-Policy': 'picture-in-picture=()',
    ...(type ? { 'Content-Type': type } : {}),
    // Module scripts and fonts are fetched in CORS mode, and the page's origin is opaque.
    ...(type && /^(font\/|text\/javascript)/.test(type) ? { 'Access-Control-Allow-Origin': '*' } : {}),
  };
}
