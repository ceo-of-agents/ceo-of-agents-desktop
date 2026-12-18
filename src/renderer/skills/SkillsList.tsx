import { Button, Icon, IconButton, SkillsList as DsSkillsList, SkillsRow, SkillsRowSkeleton, type SkillsFilterGroup } from '@ceo-of-agents/design-system';
import { t } from '../../shared/strings';
import { Tooltip } from '../ui/Tooltip';
import { RoleAvatar, skillChips } from './parts';
import { PackageSlot } from './slot';
import {
  NO_FILTERS,
  avatarStack,
  blocksConnect,
  groupCounts,
  isConnectable,
  needsYou,
  roleKey,
  roleName,
  rolesOf,
  type OrgData,
  type SkillFilters,
  type SkillItem,
} from './skills-logic';

// ---- The filter column: the design system's `SkillsArea` draws it from these groups ----------------------------------

export const FILTER_SOURCE = 'source';
export const FILTER_CONNECTED = 'connected';
export const FILTER_CONNECTED_IN = 'connected-in';
export const FILTER_NEEDS = 'needs';
const NEEDS_OPTION = 'needs-you';

/** The groups of the filter column for the current items, orgs and choices. */
export function filterGroups(items: readonly SkillItem[], orgs: readonly OrgData[], filters: SkillFilters): SkillsFilterGroup[] {
  const counts = groupCounts(items);
  const source = [
    { id: 'personal', label: t('skills.filter.src.personal') },
    { id: 'personal-pending', label: t('skills.filter.src.pending') },
    { id: 'computer', label: t('skills.filter.src.computer') },
    { id: 'plugins', label: t('skills.filter.src.plugins') },
    ...orgs.map((o) => ({ id: `org:${o.id}`, label: o.name })),
    { id: 'system', label: t('skills.filter.src.system') },
  ];
  const groups: SkillsFilterGroup[] = [
    { id: FILTER_SOURCE, legend: t('skills.filter.source'), kind: 'checkbox', options: source.map((s) => ({ ...s, count: counts[s.id] ?? 0, checked: filters.groups.includes(s.id) })) },
    {
      id: FILTER_CONNECTED,
      legend: t('skills.filter.connected'),
      kind: 'radio',
      value: filters.connected,
      options: [
        { id: 'any', label: t('skills.filter.connected.any') },
        { id: 'some', label: t('skills.filter.connected.some') },
        { id: 'none', label: t('skills.filter.connected.none') },
      ],
    },
  ];
  // "Connected in" only makes sense while the list can hold connected skills.
  if (orgs.length > 0 && filters.connected !== 'none') {
    groups.push({
      id: FILTER_CONNECTED_IN,
      legend: t('skills.filter.connectedIn'),
      kind: 'checkbox',
      options: orgs.flatMap((o) => {
        const roles = rolesOf(o);
        const some = roles.some((r) => filters.roles.includes(roleKey(o.id, r.roleId)));
        return [
          { id: `org:${o.id}`, label: o.name, checked: filters.orgs.includes(o.id), mixed: !filters.orgs.includes(o.id) && some },
          ...roles.map((r) => ({ id: `role:${roleKey(o.id, r.roleId)}`, label: r.name, child: true, checked: filters.roles.includes(roleKey(o.id, r.roleId)) })),
        ];
      }),
    });
  }
  groups.push({
    id: FILTER_NEEDS,
    legend: t('skills.filter.needs'),
    kind: 'checkbox',
    options: [{ id: NEEDS_OPTION, label: t('skills.filter.needs.label', { count: items.filter(needsYou).length }), checked: filters.needsYou }],
  });
  return groups;
}

const withToggle = (list: readonly string[], value: string, on: boolean): string[] => (on ? (list.includes(value) ? [...list] : [...list, value]) : list.filter((x) => x !== value));

/** The filters after one choice in the column. */
export function applyFilterChange(filters: SkillFilters, groupId: string, optionId: string, checked: boolean): SkillFilters {
  if (groupId === FILTER_SOURCE) return { ...filters, groups: withToggle(filters.groups, optionId, checked) };
  if (groupId === FILTER_CONNECTED) {
    const value = optionId as SkillFilters['connected'];
    return value === 'none' ? { ...filters, connected: value, orgs: [], roles: [] } : { ...filters, connected: value };
  }
  if (groupId === FILTER_CONNECTED_IN) {
    return optionId.startsWith('org:')
      ? { ...filters, orgs: withToggle(filters.orgs, optionId.slice('org:'.length), checked) }
      : { ...filters, roles: withToggle(filters.roles, optionId.slice('role:'.length), checked) };
  }
  if (groupId === FILTER_NEEDS) return { ...filters, needsYou: checked };
  return filters;
}

export { NO_FILTERS };

// ---- The rows ---------------------------------------------------------------------------------------------------------

interface RowsProps {
  items: readonly SkillItem[];
  orgs: readonly OrgData[];
  onOpen(item: SkillItem): void;
  onConnect(item: SkillItem): void;
  onCheckFirst(item: SkillItem): void;
  /** Some sources are still being read: skeleton rows follow the rows that are here. */
  pending?: boolean;
}

/** The roles a skill is connected to as a stack of role avatars with their words ("Connected to Lena in ACME"), or "Not connected". */
function ConnectedStack({ item, orgs }: { item: SkillItem; orgs: readonly OrgData[] }) {
  if (item.connections.length === 0) return <span className="skills-notconn">{t('skills.notConnected')}</span>;
  const roles = item.connections.flatMap((c) => {
    const org = orgs.find((o) => o.id === c.orgId);
    const info = org ? rolesOf(org).find((r) => r.roleId === c.roleId) : undefined;
    return info ? [{ info, text: t('skills.roleIn', { role: info.name, org: org!.name }) }] : [];
  });
  const text = item.connections.map((c) => {
    const n = roleName(orgs, c.orgId, c.roleId);
    return t('skills.roleIn', { role: n.role, org: n.org });
  });
  const { shown, more } = avatarStack(roles);
  return (
    <Tooltip label={text.join('\n')} placement="top">
      <span className="skills-stack" role="img" aria-label={t('skills.row.connectedTo', { list: text.join(', ') })} tabIndex={0}>
        {shown.map((r) => (
          <span key={`${r.info.orgId}|${r.info.roleId}`} className="skills-stack-item" aria-hidden="true">
            <RoleAvatar role={r.info} />
          </span>
        ))}
        {more > 0 && (
          <span className="skills-more" aria-hidden="true">
            {t('skills.avatars.more', { count: more })}
          </span>
        )}
      </span>
    </Tooltip>
  );
}

const roleOption = (n: number) => (): HTMLElement | null => {
  const group = Array.from(document.querySelectorAll<HTMLElement>('.ds-skills-area__group')).find((g) => g.querySelector('legend')?.textContent === t('skills.filter.connectedIn'));
  return group?.querySelectorAll<HTMLElement>('.ds-skills-area__option.is-child')[n] ?? null;
};

/**
 * "Open <role>'s skills" beside each role of the "Connected in" filter, as before the port: the way from the list to a role's Skills panel.
 * The package's filter has no place for an action on an option yet (design-system issue 24), so the button is put at the end of the role's line.
 */
export function RoleOpeners({ orgs, show, onOpenRole }: { orgs: readonly OrgData[]; show: boolean; onOpenRole?(orgId: string, roleId: string): void }) {
  if (!show || !onOpenRole) return null;
  const roles = orgs.flatMap((o) => rolesOf(o).map((r) => ({ org: o, role: r })));
  return (
    <>
      {roles.map(({ org, role }, n) => (
        <PackageSlot key={`${org.id}|${role.roleId}`} root={roleOption(n)} place="end">
          <IconButton size="xs" label={role.isCos ? t('skills.role.openCos') : t('skills.role.open', { role: role.name })} onClick={() => onOpenRole(org.id, role.roleId)}>
            <Icon name="skills" size={16} />
          </IconButton>
        </PackageSlot>
      ))}
    </>
  );
}

const rowOf = (key: string) => (): HTMLElement | null => {
  const found = Array.from(document.querySelectorAll<HTMLElement>('.ds-skills-row')).filter((li) => !li.hasAttribute('inert') && li.querySelector(`[id="skill-row-${key.replace(/["\\]/g, '\\$&')}"]`));
  return found[found.length - 1] ?? null;
};

/**
 * The skills of the list: one design system row each. A click anywhere on a row opens the detail. The row's side, as before the port, is the
 * stack of role avatars (or "Not connected") and a Connect button that is disabled, not hidden, for a skill with a problem. The package row
 * has no slot for them yet (design-system issue 25), so they are put into its side.
 */
export function SkillRows({ items, orgs, onOpen, onConnect, onCheckFirst, pending = false }: RowsProps) {
  return (
    <>
      <DsSkillsList label={t('skills.heading')} mode="open" loading={pending}>
        {items.map((item) => (
          <SkillsRow key={item.key} rowId={`skill-row-${item.key}`} name={item.skill.name} description={item.skill.description} chips={skillChips(item)} onSelect={() => onOpen(item)} />
        ))}
        {pending && [0, 1].map((n) => <SkillsRowSkeleton key={`pending-${n}`} />)}
      </DsSkillsList>
      {items.map((item) => {
        if (!isConnectable(item.source)) return null;
        const blocked = blocksConnect(item);
        return (
          <PackageSlot key={item.key} root={rowOf(item.key)} place="end">
            <span className="ds-skills-row__aside">
              <ConnectedStack item={item} orgs={orgs} />
              <Button size="sm" disabled={item.skill.problems.length > 0} onClick={() => (blocked ? onCheckFirst(item) : onConnect(item))}>
                {blocked ? t('skills.checkFirst') : t('skills.connect')}
              </Button>
            </span>
          </PackageSlot>
        );
      })}
    </>
  );
}
