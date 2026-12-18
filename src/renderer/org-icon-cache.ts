// The org icon as a `data:` URL, fetched once per org and file version: the key holds the stamp (`<mtimeMs>-<size>`) of the icon file.
import { useEffect, useState } from 'react';
import { api } from './api';

const cache = new Map<string, Promise<string | null>>();
/** The key last cached per org: when the stamp changes, the previous entry (up to ~1 MB of base64) is dropped. */
const latest = new Map<string, string>();

/** Number of cached icons (for tests). */
export function orgIconCacheSize(): number {
  return cache.size;
}

/** The key under which an icon is cached; null when the org has no icon file. */
export function orgIconKey(orgId: string, iconStamp: string | null | undefined): string | null {
  return iconStamp ? `${orgId}|${iconStamp}` : null;
}

/** The icon of an org at this stamp. A miss is asked again next time. */
export function loadOrgIcon(orgId: string, iconStamp: string | null | undefined): Promise<string | null> {
  const key = orgIconKey(orgId, iconStamp);
  if (!key) return Promise.resolve(null);
  const hit = cache.get(key);
  if (hit) return hit;
  const old = latest.get(orgId);
  if (old && old !== key) cache.delete(old);
  latest.set(orgId, key);
  const p = api()
    .getOrgIcon(orgId)
    .catch(() => null)
    .then((url) => {
      if (url === null && cache.get(key) === p) {
        cache.delete(key);
        if (latest.get(orgId) === key) latest.delete(orgId);
      }
      return url;
    });
  cache.set(key, p);
  return p;
}

/** The icon URL of an org, or null while it loads, when there is none, or when the image failed to show (`failed`). */
export function useOrgIcon(orgId: string, iconStamp: string | null | undefined): string | null {
  const key = orgIconKey(orgId, iconStamp);
  const [loaded, setLoaded] = useState<{ key: string | null; url: string | null }>({ key: null, url: null });
  useEffect(() => {
    if (!key) return;
    let live = true;
    void loadOrgIcon(orgId, iconStamp).then((url) => {
      if (live) setLoaded({ key, url });
    });
    return () => {
      live = false;
    };
  }, [orgId, iconStamp, key]);
  return key && loaded.key === key ? loaded.url : null;
}

/** The icon URLs of several orgs at once (the rail draws every tile): org id to URL, for the orgs whose icon is loaded. */
export function useOrgIconUrls(orgs: ReadonlyArray<{ id: string; iconStamp: string | null | undefined }>): Record<string, string> {
  const wanted = orgs.map((o) => [o.id, orgIconKey(o.id, o.iconStamp)] as const);
  const signature = wanted.map(([id, key]) => `${id}=${key ?? ''}`).join('\n');
  const [loaded, setLoaded] = useState<Record<string, { key: string; url: string }>>({});
  useEffect(() => {
    let live = true;
    for (const o of orgs) {
      const key = orgIconKey(o.id, o.iconStamp);
      if (!key) continue;
      void loadOrgIcon(o.id, o.iconStamp).then((url) => {
        if (live && url) setLoaded((cur) => (cur[o.id]?.key === key ? cur : { ...cur, [o.id]: { key, url } }));
      });
    }
    return () => {
      live = false;
    };
    // The signature stands for the ids and stamps; the array itself changes identity every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  const out: Record<string, string> = {};
  for (const [id, key] of wanted) if (key && loaded[id]?.key === key) out[id] = loaded[id].url;
  return out;
}
