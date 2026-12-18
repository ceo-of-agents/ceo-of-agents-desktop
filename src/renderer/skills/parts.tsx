// Small pieces the Skills view shares: the chips of a skill (always words, with an icon where the status needs one), the org tile, the role avatar.
import { Avatar, Banner, TextInput, type IconName, type SkillsRowChip } from '@ceo-of-agents/design-system';
import { LooksContext } from '../look-context';
import { LookAvatar } from '../LookAvatar';
import { useOrgIcon } from '../org-icon-cache';
import { t } from '../../shared/strings';
import { checkChip, forkMarkers, type ChipIcon, type ChipTone, type ForkMarker, type OrgData, type RoleInfo, type SkillItem } from './skills-logic';

/** The org's icon (or its initials) as a 20 px tile. */
export function OrgTile({ org }: { org: Pick<OrgData, 'id' | 'name' | 'iconStamp'> }) {
  const src = useOrgIcon(org.id, org.iconStamp);
  return <Avatar kind="org" size={20} name={org.name} src={src ?? undefined} initials={Array.from(org.name.trim())[0]} decorative />;
}

/** A role's look as a plain 20 px avatar (the chief of staff is a circle, a department a rounded square). Pictures come from the role's own org. */
export function RoleAvatar({ role }: { role: RoleInfo }) {
  return (
    <LooksContext.Provider value={{ orgId: role.orgId, openLook: null }}>
      <LookAvatar look={role.look} name={role.name} size={20} target={role.isCos ? { kind: 'cos' } : { kind: 'department', id: role.roleId }} plain />
    </LooksContext.Provider>
  );
}

/**
 * The plate of a name clash with its editable name, as before the port (the package's clash line has no field yet). One input holds the name
 * the copy would get; "Use the org's skill" ignores it. The error of a bad name sits under the field.
 */
export function ClashPlate({ text, where, value, error, inputLabel, useLabel, copyLabel, onChange, onUse, onCopy }: {
  text: string;
  where?: string;
  value: string;
  error?: string;
  inputLabel: string;
  useLabel: string;
  copyLabel: string;
  onChange(value: string): void;
  onUse(): void;
  onCopy(): void;
}) {
  return (
    <Banner tone="warning" role="alert" actionLabel={useLabel} onAction={onUse} secondaryLabel={copyLabel} onSecondary={onCopy}>
      <span className="skills-plate-text">{text}</span>
      {where && <span className="skills-plate-text skills-plate-muted">{where}</span>}
      <TextInput className="skills-plate-input" size="sm" aria-label={inputLabel} value={value} invalid={!!error} onChange={(e) => onChange(e.target.value)} />
      {error && <span className="skills-plate-error">{error}</span>}
    </Banner>
  );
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

/** Source chip, check chip, fork markers, "same name" and problem chips of a skill, as the design system's row chips. */
export function skillChips(item: SkillItem): SkillsRowChip[] {
  const check = checkChip(item);
  const same = item.skill.sameNameIn;
  return [
    { label: item.source.label },
    ...(check ? [{ label: check.label, tone: CHIP_TONES[check.tone], icon: CHIP_ICONS[check.icon] }] : []),
    ...forkMarkers(item.copy?.fork).map(markerChip),
    ...(same ? [{ label: t('skills.sameName', { source: t(same === 'personal' ? 'skills.filter.src.personal' : 'skills.filter.src.computer') }) }] : []),
    ...(item.skill.problems.length > 0 ? [{ label: t('skills.chip.problem'), tone: 'danger' as const, icon: 'alert' as const }] : []),
  ];
}

/** Chip of a fork marker, for the role panel's assigned rows. */
export const markerChips = (markers: ForkMarker[]): SkillsRowChip[] => markers.map(markerChip);
