// Small pieces the Skills view shares: the chips of a skill (always words, with an icon where the status needs one), the org tile, the role avatar.
import { Avatar, type AvatarProps, type IconName, type SkillsRowChip } from '@ceo-of-agents/design-system';
import { useDsAvatars, type AvatarSubject } from '../ds-avatar';
import { OrgAvatar } from '../OrgIcon';
import { t } from '../../shared/strings';
import { checkChip, forkMarkers, type ChipIcon, type ChipTone, type ForkMarker, type LineChip, type OrgData, type RoleInfo, type SkillItem } from './skills-logic';

/** The org's icon (or its initials) as a 20 px tile. */
export function OrgTile({ org }: { org: Pick<OrgData, 'id' | 'name' | 'iconStamp'> }) {
  return <OrgAvatar orgId={org.id} iconStamp={org.iconStamp} name={org.name} size={20} />;
}

/** Who a role is drawn as, for `useDsAvatars` (pictures come from the role's own org). */
export const roleSubject = (role: RoleInfo, id: string): AvatarSubject => ({ id, orgId: role.orgId, target: role.isCos ? { kind: 'cos' } : { kind: 'department', id: role.roleId }, look: role.look, name: role.name });

/** A role's look as an avatar, 20 px by default (the chief of staff is a circle, a department a rounded square). Pictures come from the role's own org. */
export function RoleAvatar({ role, size = 20 }: { role: RoleInfo; size?: AvatarProps['size'] }) {
  const avatar = useDsAvatars(null, [roleSubject(role, 'role')]).role;
  return <Avatar {...avatar} size={size} decorative />;
}

// The design system draws neutral chips with an icon where the app used a tinted one: only "needs a check" and "problem" keep a tone.
const CHIP_ICONS: Record<ChipIcon, IconName | undefined> = {
  user: undefined,
  'badge-check': 'check',
  'shield-alert': 'shield-alert',
  hourglass: 'hourglass',
  'shield-check': 'check',
  'shield-x': 'alert',
};
const CHIP_TONES: Record<ChipTone, SkillsRowChip['tone']> = { muted: 'neutral', ok: 'neutral', degraded: 'neutral', attention: 'warning', error: 'danger' };

function markerChip(m: ForkMarker): SkillsRowChip {
  if (m.kind === 'adapted') return { label: m.label, icon: 'git-fork' };
  if (m.kind === 'needsCheck' || m.kind === 'pluginFiles') return { label: m.label, tone: 'warning', icon: 'alert' };
  return { label: m.label };
}

const problemChip = (): SkillsRowChip => ({ label: t('skills.chip.problem'), tone: 'danger', icon: 'alert' });

/** A chip of a line under a row. */
export function lineChip(chip: LineChip): SkillsRowChip {
  if (chip === 'problem') return problemChip();
  if (chip === 'draftDiffers') return { label: t('skills.draft.differs') };
  return markerChip({ kind: chip, label: t(`skills.fork.${chip}`) });
}

/** Source chip, check chip, fork markers, "same name" and problem chips of a skill, as the design system's row chips. */
export function skillChips(item: SkillItem): SkillsRowChip[] {
  const check = checkChip(item);
  const same = item.skill.sameNameIn;
  return [
    { label: item.source.label },
    ...(check ? [{ label: check.label, tone: CHIP_TONES[check.tone], icon: CHIP_ICONS[check.icon] }] : []),
    ...forkMarkers(item.copy?.fork).map(markerChip),
    ...(same ? [{ label: t('skills.sameName', { source: t(same === 'personal' ? 'skills.filter.src.personal' : 'skills.filter.src.computer') }) }] : []),
    ...(item.skill.problems.length > 0 ? [problemChip()] : []),
  ];
}
