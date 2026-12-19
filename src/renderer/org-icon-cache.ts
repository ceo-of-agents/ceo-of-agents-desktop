// The org icon as a `data:` URL, fetched once per org and file version: the key holds the stamp (`<mtimeMs>-<size>`) of the icon file.
import { useEffect, useState } from 'react';
import { api } from './api';

const cache = new Map<string, Promise<string | null>>();
/** The key last cached per org: when the stamp changes, the previous entry (up to ~1 MB of base64) is dropped. */
const latest = new Map<string, string>();
/** Icons already fetched, by key, so a first render can use them without waiting a tick. */
const settled = new Map<string, string>();

/** The icon of an org if it is already in memory (null: not fetched yet, or none). */
export function peekOrgIcon(orgId: string, iconStamp: string | null | undefined): string | null {
  const key = orgIconKey(orgId, iconStamp);
  return key ? settled.get(key) ?? null : null;
}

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
  if (old && old !== key) {
    cache.delete(old);
    settled.delete(old);
  }
  latest.set(orgId, key);
  const p = api()
    .getOrgIcon(orgId)
    .catch(() => null)
    .then((url) => {
      if (cache.get(key) === p) {
        if (url === null) {
          cache.delete(key);
          if (latest.get(orgId) === key) latest.delete(orgId);
        } else settled.set(key, url);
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
  // An icon already in memory shows on the first render (no initials flash).
  return key && loaded.key === key ? loaded.url : key ? settled.get(key) ?? null : null;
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

type RailIconState = Record<string, { key: string | null; url: string | null }>;

/**
 * The org rail's icons, resolved together so the rail swaps once: `shown` lists the orgs the rail may draw, with `icons` for them.
 * Before the first reveal nothing is shown until every org's icon (or its absence) is settled; after it, an org that arrives
 * later joins when its own icon is settled, and an org whose icon changes keeps the old picture until the new one is ready.
 * `loaded` false (the org list is not read yet) keeps the rail empty. No tile ever draws initials and then its picture.
 */
export function useRailIcons<T extends { id: string; iconStamp: string | null | undefined }>(orgs: readonly T[], loaded = true): { shown: T[]; icons: Record<string, string>; ready: boolean } {
  const [state, setState] = useState<RailIconState>(() => {
    const init: RailIconState = {};
    for (const o of orgs) {
      const key = orgIconKey(o.id, o.iconStamp);
      if (!key) init[o.id] = { key: null, url: null };
      else {
        const url = peekOrgIcon(o.id, o.iconStamp);
        if (url) init[o.id] = { key, url };
      }
    }
    return init;
  });
  const isSettled = (o: T): boolean => {
    const key = orgIconKey(o.id, o.iconStamp);
    return !key || state[o.id]?.key === key;
  };
  const allSettled = loaded && orgs.every(isSettled);
  const [revealed, setRevealed] = useState(allSettled);
  if (allSettled && !revealed) setRevealed(true);
  const signature = orgs.map((o) => `${o.id}=${orgIconKey(o.id, o.iconStamp) ?? ''}`).join('\n');
  useEffect(() => {
    if (!loaded) return;
    const todo = orgs.filter((o) => !isSettled(o));
    if (todo.length === 0) return;
    let live = true;
    void Promise.all(todo.map(async (o) => [o, await loadOrgIcon(o.id, o.iconStamp)] as const)).then((got) => {
      if (!live) return;
      // One update for the whole batch.
      setState((cur) => {
        const next = { ...cur };
        for (const [o, url] of got) next[o.id] = { key: orgIconKey(o.id, o.iconStamp) as string, url };
        return next;
      });
    });
    return () => {
      live = false;
    };
    // The signature stands for the ids and stamps; the array itself changes identity every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, loaded]);
  const icons: Record<string, string> = {};
  for (const o of orgs) {
    const url = state[o.id]?.url;
    if (url) icons[o.id] = url;
  }
  // `ready`: the list is read and every picture is settled (or the rail was revealed before). Until then the caller draws nothing in the rail's place.
  const ready = loaded && (revealed || allSettled);
  const shown = !ready ? [] : orgs.filter((o) => isSettled(o) || !!state[o.id]);
  return { shown, icons, ready };
}
