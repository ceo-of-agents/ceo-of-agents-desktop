// Which files an isolated page may read: its own HTML file and, from its folder and below, the kinds it shows. No links at
// any level. The check is made again on the opened file, and only that descriptor is read. No Electron.
import fs from 'node:fs';
import path from 'node:path';
import { closeQuietly, openSameFile, partBelow } from '../files/allowed-path';
import { ASSET_MAX_BYTES, PAGE_MAX_BYTES, PAGE_TYPE, assetType, refusedName } from './policy';

export interface PageLocation {
  /** The real path of the page's folder. */
  folder: string;
  /** The page's file name. */
  name: string;
}

export interface PageFile {
  data: Buffer;
  type: string;
}

/** The page to open. Throws when it is not a plain `.html` file that can be served. */
export function locatePage(pagePath: string, platform: NodeJS.Platform = process.platform): PageLocation {
  const name = path.basename(pagePath);
  if (!path.isAbsolute(pagePath) || !/\.html?$/i.test(name) || refusedName(name, platform)) throw new Error('not a page that can be shown');
  if (!fs.lstatSync(pagePath).isFile()) throw new Error('the page is not a regular file');
  return { folder: fs.realpathSync.native(path.dirname(pagePath)), name };
}

/** Every name below the folder is there and none is a link (a Windows junction counts as one). */
function noLinks(folder: string, names: readonly string[]): boolean {
  let at = folder;
  for (let i = 0; i < names.length; i++) {
    at = path.join(at, names[i]);
    const stat = fs.lstatSync(at);
    if (stat.isSymbolicLink() || (i < names.length - 1 ? !stat.isDirectory() : !stat.isFile())) return false;
  }
  return true;
}

/** Exactly `size` bytes from `fd`, or fewer when the file was cut meanwhile; what was added meanwhile is left. */
function readAll(fd: number, size: number): Buffer {
  const data = Buffer.alloc(size);
  let at = 0;
  while (at < size) {
    const n = fs.readSync(fd, data, at, size - at, at);
    if (n === 0) break;
    at += n;
  }
  return data.subarray(0, at);
}

/** The file named by `names` (from `pathNames`), or null when it may not be read. Never throws. */
export function readPageFile(page: PageLocation, names: readonly string[], platform: NodeJS.Platform = process.platform): PageFile | null {
  try {
    if (names.length === 0 || names.some((n) => refusedName(n, platform))) return null;
    const isPage = names.length === 1 && names[0] === page.name;
    const type = isPage ? PAGE_TYPE : assetType(names[names.length - 1]);
    if (!type || !noLinks(page.folder, names)) return null;
    const inside = (real: string): boolean => {
      const rel = partBelow(page.folder, real);
      return rel !== null && rel !== '' && noLinks(page.folder, names);
    };
    const opened = openSameFile(path.join(page.folder, ...names), inside);
    if (!opened) return null;
    try {
      const max = isPage ? PAGE_MAX_BYTES : ASSET_MAX_BYTES;
      if (!opened.stat.isFile() || opened.stat.size > BigInt(max)) return null;
      return { data: readAll(opened.fd, Number(opened.stat.size)), type };
    } finally {
      closeQuietly(opened.fd);
    }
  } catch {
    return null;
  }
}
