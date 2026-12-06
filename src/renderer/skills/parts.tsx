// Small pieces the Skills view shares: chips (always text plus an icon or shape, never colour alone), the org tile, the role avatar.
import type { ComponentType } from 'react';
import { BadgeCheck, CircleAlert, FileWarning, GitFork, Hourglass, ShieldAlert, ShieldCheck, ShieldX, TriangleAlert, User, type IconProps } from '../icons';
import { LooksContext } from '../look-context';
import { LookAvatar } from '../LookAvatar';
import { OrgIconOrInitials } from '../OrgIcon';
import { t } from '../../shared/strings';
import { checkChip, forkMarkers, type ChipIcon, type ForkMarker, type OrgData, type RoleInfo, type SkillItem } from './skills-logic';

const CHIP_ICONS: Record<ChipIcon, ComponentType<IconProps>> = {
  user: User,
  'badge-check': BadgeCheck,
  'shield-alert': ShieldAlert,
  hourglass: Hourglass,
  'shield-check': ShieldCheck,
  'shield-x': ShieldX,
};

/** The org's icon (or its initials) as a 20 px tile. */
export function OrgTile({ org }: { org: Pick<OrgData, 'id' | 'name' | 'iconStamp'> }) {
  return (
    <span className="skills-org-tile" aria-hidden="true">
      <OrgIconOrInitials orgId={org.id} iconStamp={org.iconStamp} name={org.name} />
    </span>
  );
}

/** A role's look as a plain 20 px avatar (the chief of staff is a circle, a department a rounded square). Pictures come from the role's own org. */
export function RoleAvatar({ role }: { role: RoleInfo }) {
  return (
    <LooksContext.Provider value={{ orgId: role.orgId, openLook: null }}>
      <LookAvatar look={role.look} name={role.name} size={20} target={role.isCos ? { kind: 'cos' } : { kind: 'department', id: role.roleId }} plain />
    </LooksContext.Provider>
  );
}

export function Chip({ tone = 'muted', icon, label, className }: { tone?: string; icon?: ComponentType<IconProps> | null; label: string; className?: string }) {
  const Icon = icon;
  return (
    <span className={`skills-chip tone-${tone}${className ? ` ${className}` : ''}`}>
      {Icon && <Icon size={12} />}
      {label}
    </span>
  );
}

function MarkerView({ m }: { m: ForkMarker }) {
  if (m.kind === 'adapted') return <Chip icon={GitFork} label={m.label} className="fork" />;
  if (m.kind === 'needsCheck') return <Chip tone="attention" icon={TriangleAlert} label={m.label} className="fork" />;
  if (m.kind === 'pluginFiles') return <Chip tone="attention" icon={FileWarning} label={m.label} className="fork" />;
  return (
    <span className="skills-chip fork tone-text">
      <span className="skills-dot" aria-hidden="true" />
      {m.label}
    </span>
  );
}

/** Source chip, check chip, fork markers, "same name" and problem chips of a skill. */
export function SkillChips({ item }: { item: SkillItem }) {
  const check = checkChip(item);
  const markers = forkMarkers(item.copy?.fork);
  const same = item.skill.sameNameIn;
  return (
    <span className="skills-chips">
      <Chip label={item.source.label} className="source" />
      {check && <Chip tone={check.tone} icon={CHIP_ICONS[check.icon]} label={check.label} className="check" />}
      {markers.map((m) => (
        <MarkerView key={m.kind} m={m} />
      ))}
      {same && <Chip label={t('skills.sameName', { source: t(same === 'personal' ? 'skills.filter.src.personal' : 'skills.filter.src.computer') })} className="same" />}
      {item.skill.problems.length > 0 && <Chip tone="error" icon={CircleAlert} label={t('skills.chip.problem')} className="problem" />}
    </span>
  );
}
