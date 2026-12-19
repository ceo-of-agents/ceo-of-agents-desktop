// The departments of the side panel, held steady across an org switch: the previous org's rows stay until the next org's departments,
// their looks (the chart has arrived) and their pictures are all resolved, then the panel swaps once. Looks are cached per org
// (see look-picture-cache), so a visit to an org seen before resolves on the first render and swaps with no wait.
import { useEffect, useState } from 'react';
import { lookKey, type LookTarget, type ResolvedLook } from '../shared/looks';
import type { Department } from '../shared/types';
import { own } from '../shared/own';
import { loadLookPicture, peekLookPicture } from './look-picture-cache';
import { iconFailed, iconReady, preloadIcons } from './look-icon';

/** The longest the previous org's rows are held when the next org's looks never resolve (a chart that fails to load): then the neutral rows show. */
export const DEPARTMENTS_HOLD_MAX_MS = 1500;

/** Everything the department rows are drawn from, for one org at one moment. */
export interface DepartmentsShown {
  orgId: string;
  departments: Department[];
  looks: Record<string, ResolvedLook | null>;
  /** Department id to picture URL, for the departments whose look is a picture that has loaded. */
  pictures: Record<string, string>;
}

interface Want {
  id: string;
  target: LookTarget;
  stamp: string;
}

/** The pictures a list of departments needs: those whose look is a picture with a stamp. */
export function pictureWants(departments: readonly Department[], looks: Record<string, ResolvedLook | null>): Want[] {
  return departments.flatMap((d) => {
    const look = own(looks, d.id);
    return look?.kind === 'picture' && look.pictureStamp ? [{ id: d.id, target: { kind: 'department' as const, id: d.id }, stamp: look.pictureStamp }] : [];
  });
}

/** The icons the looks draw (a look that is a picture draws no icon). */
export function iconWants(departments: readonly Department[], looks: Record<string, ResolvedLook | null>): string[] {
  return [...new Set(departments.flatMap((d) => {
    const look = own(looks, d.id);
    return look?.icon && look.kind !== 'picture' ? [look.icon] : [];
  }))];
}

// The rows last drawn, kept outside the component: the side panel unmounts while the next org's view is still loading (the loading side
// shows in its place) and mounts again with the new org, so a ref inside the hook would be empty on that first render and show placeholders.
let lastShown: DepartmentsShown | null = null;

/** Forgets the held rows (a true first load again). For tests. */
export function resetHeldDepartments(): void {
  lastShown = null;
}

const signatureOf = (orgId: string, looksReady: boolean, wants: Want[], icons: string[]): string => `${orgId}|${looksReady}|${wants.map((w) => `${w.id}:${lookKey(w.target)}:${w.stamp}`).join(',')}|${icons.join(',')}`;

/**
 * The department rows to draw. `looksReady` is true once the org's chart (the looks) is loaded. Until the current org is resolved, the
 * previous org's rows are returned unchanged (null when there are none: the caller draws placeholders). Within one org the rows are
 * live: a changed look keeps its previous picture until the new one is in.
 */
export function useHeldDepartments(orgId: string, departments: Department[], looks: Record<string, ResolvedLook | null>, looksReady: boolean): DepartmentsShown | null {
  const wants = pictureWants(departments, looks);
  const icons = iconWants(departments, looks);
  const peeked: Record<string, string> = {};
  // Pictures and icons: a row is never drawn with an empty avatar that fills in a moment later.
  let cached = icons.every((n) => iconReady(n) || iconFailed(n));
  for (const w of wants) {
    const url = peekLookPicture(orgId, w.target, w.stamp);
    if (url === undefined) cached = false;
    else if (url) peeked[w.id] = url;
  }
  const sig = signatureOf(orgId, looksReady, wants, icons);
  const [resolved, setResolved] = useState<{ sig: string; pictures: Record<string, string> } | null>(null);
  const [gaveUp, setGaveUp] = useState<string | null>(null);

  useEffect(() => {
    if (!looksReady || cached) return;
    let live = true;
    // One update once every picture is in: the rows never show some pictures and some initials.
    void Promise.all([preloadIcons(icons), Promise.all(wants.map(async (w) => [w.id, await loadLookPicture(orgId, w.target, w.stamp)] as const))]).then(([, got]) => {
      if (live) setResolved({ sig, pictures: Object.fromEntries(got.flatMap(([id, url]) => (url ? [[id, url]] : []))) });
    });
    return () => {
      live = false;
    };
    // `wants` is rebuilt each render; its content is in `sig`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, cached]);

  const ready = looksReady && (cached || resolved?.sig === sig);
  const settled = ready || gaveUp === orgId;
  useEffect(() => {
    if (settled) return;
    const id = setTimeout(() => setGaveUp(orgId), DEPARTMENTS_HOLD_MAX_MS);
    return () => clearTimeout(id);
  }, [settled, orgId]);

  const previous = lastShown;
  if (settled) {
    const pictures = ready ? { ...(resolved?.sig === sig ? resolved.pictures : {}), ...peeked } : { ...(previous?.orgId === orgId ? previous.pictures : {}), ...peeked };
    lastShown = { orgId, departments, looks, pictures };
    return lastShown;
  }
  // Same org, not resolved (a picture changed): live rows with the pictures already in. Another org: the previous one, untouched.
  return previous?.orgId === orgId ? { orgId, departments, looks, pictures: { ...previous.pictures, ...peeked } } : previous;
}

/**
 * The org the whole window draws: the held org (its departments, looks and pictures are all in), else the active one (first load, nothing held
 * yet, or a held org that is no longer in the list). The header, the rail's selected tile and every panel read this one id, so they swap together.
 */
export function shownOrgId(activeOrgId: string | null, held: DepartmentsShown | null, knownOrgIds: readonly string[]): string | null {
  return activeOrgId && held && knownOrgIds.includes(held.orgId) ? held.orgId : activeOrgId;
}
