// The one org avatar: the design system's `<Avatar kind="org">` fed by the org's icon (cache in org-icon-cache.ts) and its initials.
import { Avatar, type AvatarProps } from '@ceo-of-agents/design-system';
import { initialsOf } from '../shared/looks';
import { useOrgIcon } from './org-icon-cache';

/** What `<Avatar>` takes for an org: its name, kind, picture (when it has loaded) and initials (one letter in a tile of 20 px or less, else two). */
export function orgAvatarOf(name: string, url: string | null | undefined, size: AvatarProps['size'] = 40): Pick<AvatarProps, 'kind' | 'name' | 'src' | 'initials'> {
  const letters = initialsOf(name);
  return { kind: 'org', name, src: url ?? undefined, initials: size !== undefined && size <= 20 ? Array.from(letters)[0] : letters };
}

/** The picture and initials alone, for the package's org rows that take `src` and `initials` (the rail, the settings switcher). */
export function orgTileOf(name: string, url: string | null | undefined, size: AvatarProps['size'] = 40): Pick<AvatarProps, 'src' | 'initials'> {
  const { src, initials } = orgAvatarOf(name, url, size);
  return { src, initials };
}

/** An org's avatar at any size: the icon when there is one, else initials. Decorative: the name is written beside it. */
export function OrgAvatar({ orgId, iconStamp, name, size = 40 }: { orgId: string; iconStamp: string | null | undefined; name: string; size?: AvatarProps['size'] }) {
  const url = useOrgIcon(orgId, iconStamp);
  return <Avatar {...orgAvatarOf(name, url, size)} size={size} decorative />;
}
