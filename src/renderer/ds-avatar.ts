// Maps the app's resolved looks to the design system's avatar props (look name or custom colour, icon, picture, initials).
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { iconNames, lookNames, type AvatarKind, type AvatarProps, type IconName, type LookName } from '@ceo-of-agents/design-system';
import { firstLetter, hexToColourName, initialsOf, lookKey, type LookTarget, type ResolvedLook } from '../shared/looks';
import { lookProblemText } from '../shared/look-texts';
import { loadLookPicture, peekLookPicture } from './look-picture-cache';
import { LookIcon, iconFailed } from './look-icon';

/** What the package's rows, cards and nodes take for an avatar. */
export type DsAvatar = Pick<AvatarProps, 'look' | 'icon' | 'iconNode' | 'src' | 'color' | 'initials' | 'problem'>;

const isLookName = (name: string | null): name is LookName => name !== null && (lookNames as readonly string[]).includes(name);
/**
 * Names the package's set shares with the app's: the package draws them as the icons of a kind of work, so a look with one of
 * them keeps the app's own drawing.
 */
const APP_DRAWN: ReadonlySet<string> = new Set(['pencil', 'glasses', 'hat-glasses', 'briefcase']);
const isIconName = (name: string | null): name is IconName => name !== null && !APP_DRAWN.has(name) && (iconNames as string[]).includes(name);

/** Any icon of the app's set (the package knows only a few), drawn by the app and sized to the avatar's face (about 0.57 of it, as the spec says). */
const glyphOf = (name: string): ReactNode => createElement(LookIcon, { name, size: '58%' });

/** The avatar kind of a look target: the CEO is a person, the chief of staff a circle, a department a rounded square. */
export const avatarKindOf = (target: LookTarget | undefined): AvatarKind => (target?.kind === 'ceo' ? 'person' : target?.kind === 'cos' ? 'cos' : 'department');

/**
 * The avatar props of a look (`name` gives the app's two-letter initials when there is no look yet). Order: the picture, else the
 * chosen icon (a package icon, or any icon of the app's set drawn as `iconNode`), else initials. Every kind draws a named look or a
 * custom colour; the CEO's violet and the chief of staff's teal are the package's own defaults and are not passed. A look with problems
 * adds `problem`. An icon the app cannot draw falls back to initials (a department).
 */
export function dsAvatarOf(look: ResolvedLook | null | undefined, target: LookTarget | undefined, picture?: string | null, name?: string): DsAvatar {
  if (!look) return name ? { initials: target && target.kind !== 'department' ? firstLetter(name) : initialsOf(name) } : {};
  // The look's own letters are a placeholder ("?") when the chart had no name for it: the name given here fills in, like in 0.1.20.
  const asked = look.initials && look.initials !== '?' ? look.initials : name ? (target && target.kind !== 'department' ? firstLetter(name) : initialsOf(name)) : look.initials;
  const base: DsAvatar = { initials: asked, src: picture ?? undefined };
  // A picture that is on its way draws nothing yet (no icon flashes before it); once it is there the package draws it.
  const wantsIcon = look.icon !== null && !picture && !iconFailed(look.icon);
  const icon = wantsIcon && isIconName(look.icon) ? look.icon : undefined;
  const iconNode = wantsIcon && !icon ? glyphOf(look.icon as string) : undefined;
  const isDepartment = !target || target.kind === 'department';
  // A look with problems carries the package's warning dot and its words (what the old file reader said is wrong).
  const problem = look.problems.length > 0 ? look.problems.map(lookProblemText).join('; ') : undefined;
  const named = hexToColourName(look.fill);
  // The CEO's and the chief of staff's reserved colours (violet, teal) are the package's own defaults: never drawn as a fill.
  const reserved = named === 'violet-ceo' || named === 'teal-cos';
  const fill = reserved ? {} : isLookName(named) ? { look: named } : { color: look.fill };
  return {
    ...base,
    ...(problem ? { problem } : {}),
    // An icon the app cannot draw shows the name's initials (the look's own initials are a placeholder then).
    ...(isDepartment && look.icon && iconFailed(look.icon) && name ? { initials: initialsOf(name) } : {}),
    ...fill,
    icon,
    iconNode,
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
  // A picture already in the cache is read on this very render, so it never flashes initials first.
  return Object.fromEntries(
    wanted.flatMap((w) => {
      const cached = peekLookPicture(w.org, w.target, w.stamp);
      return typeof cached === 'string' ? [[w.id, cached]] : got[w.id]?.stamp === w.stamp ? [[w.id, got[w.id].url]] : [];
    }),
  );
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
