// Maps the app's resolved looks to the design system's avatar props (look name or custom colour, icon, picture, initials).
import { useEffect, useState } from 'react';
import { iconNames, lookNames, type AvatarKind, type AvatarProps, type IconName, type LookName } from '@ceo-of-agents/design-system';
import { firstLetter, hexToColourName, initialsOf, lookKey, type LookTarget, type ResolvedLook } from '../shared/looks';
import { loadLookPicture } from './look-picture-cache';

/** What the package's rows, cards and nodes take for an avatar. */
export type DsAvatar = Pick<AvatarProps, 'look' | 'icon' | 'src' | 'color' | 'initials'>;

const isLookName = (name: string | null): name is LookName => name !== null && (lookNames as readonly string[]).includes(name);
const isIconName = (name: string | null): name is IconName => name !== null && (iconNames as string[]).includes(name);

/** The avatar kind of a look target: the CEO is a person, the chief of staff a circle, a department a rounded square. */
export const avatarKindOf = (target: LookTarget | undefined): AvatarKind => (target?.kind === 'ceo' ? 'person' : target?.kind === 'cos' ? 'cos' : 'department');

/** The avatar props of a look (`name` gives the app's two-letter initials when there is no look yet). A department draws a named look or a custom colour, an icon the package has, else initials; the CEO and the chief of staff keep the package's own colours. */
export function dsAvatarOf(look: ResolvedLook | null | undefined, target: LookTarget | undefined, picture?: string | null, name?: string): DsAvatar {
  if (!look) return name ? { initials: target && target.kind !== 'department' ? firstLetter(name) : initialsOf(name) } : {};
  const base: DsAvatar = { initials: look.initials, src: picture ?? undefined };
  if (target && target.kind !== 'department') return base;
  const named = hexToColourName(look.fill);
  const icon = isIconName(look.icon) ? look.icon : undefined;
  return {
    ...base,
    // An icon the package lacks falls back to the name's initials (the look's own initials are a placeholder then).
    ...(look.icon && !icon && name ? { initials: initialsOf(name) } : {}),
    ...(isLookName(named) ? { look: named } : { color: look.fill }),
    icon,
  };
}

export interface LookedSubject {
  /** Any key that is unique in the list. */
  id: string;
  target: LookTarget;
  look: ResolvedLook | null | undefined;
  /** The org the picture is stored in, when it is not the one the caller passes (the Skills view lists several orgs). */
  orgId?: string | null;
}

/** The pictures of a list of looks, by `id` (a picture that is still loading or failed is missing). Cached by target and stamp like the app's avatar. */
export function useLookPictures(orgId: string | null | undefined, subjects: LookedSubject[]): Record<string, string> {
  const wanted = subjects.flatMap((s) => (s.look?.kind === 'picture' && s.look.pictureStamp && (s.orgId ?? orgId) ? [{ id: s.id, org: (s.orgId ?? orgId) as string, target: s.target, stamp: s.look.pictureStamp }] : []));
  const signature = wanted.map((w) => `${w.id}|${w.org}|${lookKey(w.target)}|${w.stamp}`).join(',');
  const [got, setGot] = useState<Record<string, { stamp: string; url: string }>>({});
  useEffect(() => {
    let live = true;
    for (const w of wanted) {
      void loadLookPicture(w.org, w.target, w.stamp).then((url) => {
        if (live && url) setGot((g) => (g[w.id]?.url === url && g[w.id]?.stamp === w.stamp ? g : { ...g, [w.id]: { stamp: w.stamp, url } }));
      });
    }
    return () => {
      live = false;
    };
    // `wanted` is rebuilt each render; its content is in `signature`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return Object.fromEntries(wanted.flatMap((w) => (got[w.id]?.stamp === w.stamp ? [[w.id, got[w.id].url]] : [])));
}

/** What `<Avatar>` takes for a person or a department: its name, kind, look and picture. */
export type PersonAvatar = DsAvatar & Pick<AvatarProps, 'name' | 'kind'>;

export interface AvatarSubject extends LookedSubject {
  name: string;
}

/**
 * The one place that resolves who is drawn how: for every subject, the props to spread on the package's `<Avatar>`
 * (kind, look or colour, icon, picture, initials), with the picture the chat header shows. Initials are the fallback inside `<Avatar>`.
 */
export function useDsAvatars(orgId: string | null | undefined, subjects: AvatarSubject[]): Record<string, PersonAvatar> {
  const pictures = useLookPictures(orgId, subjects);
  return Object.fromEntries(subjects.map((s) => [s.id, { name: s.name, kind: avatarKindOf(s.target), ...dsAvatarOf(s.look, s.target, pictures[s.id], s.name) }]));
}
