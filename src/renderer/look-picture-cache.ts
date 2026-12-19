// The picture of a look (the CEO, the chief of staff or a department) as a `data:` URL, fetched once per file version:
// the key holds the stamp (`<mtimeMs>-<size>`) of the picture file, so a new stamp fetches again and the old one is dropped.
import { useEffect, useState } from 'react';
import { lookKey, type LookTarget } from '../shared/looks';
import { api } from './api';

const cache = new Map<string, Promise<string | null>>();
const settled = new Map<string, string | null>();
/** The key last cached per org and target: when its stamp changes, the previous entry (up to ~1 MB of base64) is dropped. */
const latest = new Map<string, string>();

const slot = (orgId: string, target: LookTarget): string => `${orgId}|${target.kind}:${lookKey(target)}`;

/** The key a picture is cached under; null when there is no picture to fetch. */
export function lookPictureKey(orgId: string | null | undefined, target: LookTarget, stamp: string | null | undefined): string | null {
  return orgId && stamp ? `${slot(orgId, target)}|${stamp}` : null;
}

/** The picture if it is already in memory (undefined: not fetched yet; null: fetched, there is none). */
export function peekLookPicture(orgId: string, target: LookTarget, stamp: string | null | undefined): string | null | undefined {
  const key = lookPictureKey(orgId, target, stamp);
  return key ? settled.get(key) : null;
}

/** Number of cached pictures (for tests). */
export function lookPictureCacheSize(): number {
  return cache.size;
}

/** Forgets everything (for tests). */
export function clearLookPictures(): void {
  cache.clear();
  settled.clear();
  latest.clear();
}

function drop(key: string): void {
  cache.delete(key);
  settled.delete(key);
}

/** Puts a picture in the cache without asking the main process (a test, or a picture the renderer already holds). */
export function primeLookPicture(orgId: string, target: LookTarget, stamp: string, url: string | null): void {
  const key = lookPictureKey(orgId, target, stamp);
  if (!key) return;
  latest.set(slot(orgId, target), key);
  cache.set(key, Promise.resolve(url));
  settled.set(key, url);
}

/** The picture of a target at this stamp. A miss (null) is asked again next time. */
export function loadLookPicture(orgId: string, target: LookTarget, stamp: string | null | undefined): Promise<string | null> {
  const key = lookPictureKey(orgId, target, stamp);
  if (!key) return Promise.resolve(null);
  const hit = cache.get(key);
  if (hit) return hit;
  const s = slot(orgId, target);
  const old = latest.get(s);
  if (old && old !== key) drop(old);
  latest.set(s, key);
  const p = api()
    .getLookPicture(orgId, target)
    .catch(() => null)
    .then((url) => {
      if (cache.get(key) === p) {
        if (url === null) {
          drop(key);
          if (latest.get(s) === key) latest.delete(s);
        } else settled.set(key, url);
      }
      return url;
    });
  cache.set(key, p);
  return p;
}

/**
 * The picture URL of a target: `undefined` while it loads, `null` when there is none (no stamp, no org, a failed fetch),
 * else the `data:` URL. Cached by target and stamp; a changed stamp fetches again. A picture already fetched shows on the first render.
 */
export function useLookPicture(orgId: string | null | undefined, target: LookTarget | undefined, stamp: string | null | undefined): string | null | undefined {
  const key = target ? lookPictureKey(orgId, target, stamp) : null;
  const [got, setGot] = useState<{ key: string | null; url: string | null }>({ key: null, url: null });
  useEffect(() => {
    if (!key || !orgId || !target || settled.has(key)) return;
    let live = true;
    void loadLookPicture(orgId, target, stamp).then((url) => live && setGot({ key, url }));
    return () => {
      live = false;
    };
    // `target` is a fresh object each render; its identity is in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, orgId, stamp]);
  if (!key) return null;
  if (settled.has(key)) return settled.get(key) ?? null;
  return got.key === key ? got.url : undefined;
}
