// Icons of looks: any allowed icon of the bundled Lucide set, loaded on demand and cached for the session.
//
// `preloadIcons(names)` loads icons before anything draws them (App calls it with the icons of the current looks when the
// chart arrives), so a tile finds its icon already in the cache and never draws initials first. A tile whose icon is still
// loading draws `LookIcon`'s same-size placeholder (nothing, in the tile's fill colour), never initials. Only an icon that
// cannot be loaded (`iconFailed`) falls back to initials.
//
// esbuild bundles every icon into the one renderer script (the build is an IIFE without chunks); each icon module is only
// evaluated when it is first asked for.
import { useEffect, useReducer } from 'react';
import { Icon, type LucideIconData } from 'lucide-react';
import { dynamicIconImports } from 'lucide-react/dynamic';
import { canonicalIconName, isIconAllowed } from '../shared/look-icons';
import type { LooksState } from '../shared/looks';

type Loader = () => Promise<{ __iconData?: LucideIconData }>;
const loaders = dynamicIconImports as unknown as Record<string, Loader>;

const loaded = new Map<string, LucideIconData>();
const failed = new Set<string>();
const pending = new Map<string, Promise<void>>();

/** The key an icon is cached under: its canonical name, or null when the name is not an allowed icon. */
function keyOf(name: string | null | undefined): string | null {
  if (!name || !isIconAllowed(name)) return null;
  const canonical = canonicalIconName(name);
  return canonical && Object.hasOwn(loaders, canonical) ? canonical : null;
}

/** True when the icon is loaded and drawable right now. */
export function iconReady(name: string | null | undefined): boolean {
  const k = keyOf(name);
  return k !== null && loaded.has(k);
}

/** True when the icon cannot be drawn at all (not an allowed icon, or its module failed to load): the caller shows initials. */
export function iconFailed(name: string | null | undefined): boolean {
  if (!name) return false;
  const k = keyOf(name);
  return k === null || failed.has(k);
}

function load(key: string): Promise<void> {
  const hit = pending.get(key);
  if (hit) return hit;
  const p = loaders[key]()
    .then((m) => {
      if (m.__iconData) loaded.set(key, m.__iconData);
      else failed.add(key);
    })
    .catch(() => {
      failed.add(key);
    });
  pending.set(key, p);
  return p;
}

/** Loads icons into the cache; never rejects. Names that are not allowed icons are skipped. Call it before drawing, so tiles never show initials first. */
export async function preloadIcons(names: Iterable<string | null | undefined>): Promise<void> {
  const keys = new Set<string>();
  for (const n of names) {
    const k = keyOf(n);
    if (k) keys.add(k);
  }
  await Promise.all([...keys].map(load));
}

/** The icon of a name, re-rendering when it has loaded: `data` is undefined while loading and for an icon that cannot be drawn (see `failed`). */
export function useLookIcon(name: string | null | undefined): { data: LucideIconData | undefined; failed: boolean } {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const k = keyOf(name);
  useEffect(() => {
    if (!k || loaded.has(k) || failed.has(k)) return;
    let live = true;
    void load(k).then(() => live && bump());
    return () => {
      live = false;
    };
  }, [k]);
  return { data: k ? loaded.get(k) : undefined, failed: !!name && (k === null || failed.has(k)) };
}

/**
 * One Lucide icon by name at `size` px, 1.75 stroke, in `color` (default: the current text colour). While it loads, and for a
 * name that cannot be drawn, it holds the same space and draws nothing, so nothing shifts.
 */
export function LookIcon({ name, size, color, className }: { name: string | null | undefined; size: number; color?: string; className?: string }) {
  const { data } = useLookIcon(name);
  if (!data) return <span className={className} style={{ display: 'inline-block', width: size, height: size, flex: 'none' }} aria-hidden="true" data-icon-loading="" />;
  return <Icon icon={data} size={size} strokeWidth={1.75} color={color ?? 'currentColor'} className={className} aria-hidden="true" />;
}

/** The icons the looks of an org draw (CEO, chief of staff, departments), for `preloadIcons`. */
export function lookIconNames(looks: LooksState): string[] {
  const out = new Set<string>();
  for (const slot of [looks.ceo, looks.cos, ...Object.values(looks.departments)]) if (slot.resolved.icon) out.add(slot.resolved.icon);
  return [...out];
}
