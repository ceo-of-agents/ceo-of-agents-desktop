import { SkillsList as DsSkillsList, SkillsRow, SkillsRowSkeleton, type SkillsFilterGroup } from '@ceo-of-agents/design-system';
import { t } from '../../shared/strings';
import { useOrgIconUrls } from '../org-icon-cache';
import { skillChips } from './parts';
import {
  NO_FILTERS,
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

/** The skills of the list: one design system row each. A click anywhere on a row opens the detail; "Connect…" (or "Check first") sits beside it. */
export function SkillRows({ items, orgs, onOpen, onConnect, onCheckFirst, pending = false }: RowsProps) {
  const icons = useOrgIconUrls(orgs);
  return (
    <DsSkillsList label={t('skills.heading')} mode="open" loading={pending}>
      {items.map((item) => {
        const connectable = isConnectable(item.source);
        const blocked = connectable && blocksConnect(item);
        const problem = item.skill.problems.length > 0;
        const orgIds = [...new Set(item.connections.map((c) => c.orgId))];
        const list = item.connections.map((c) => {
          const n = roleName(orgs, c.orgId, c.roleId);
          return t('skills.roleIn', { role: n.role, org: n.org });
        });
        return (
          <SkillsRow
            key={item.key}
            rowId={`skill-row-${item.key}`}
            name={item.skill.name}
            description={item.skill.description}
            chips={skillChips(item)}
            orgs={orgIds.flatMap((id) => {
              const org = orgs.find((o) => o.id === id);
              return org ? [{ name: org.name, src: icons[id] }] : [];
            })}
            orgsLabel={list.length > 0 ? t('skills.row.connectedTo', { list: list.join(', ') }) : undefined}
            connectLabel={connectable && !problem ? (blocked ? t('skills.checkFirst') : t('skills.connect')) : undefined}
            onConnect={() => (blocked ? onCheckFirst(item) : onConnect(item))}
            onSelect={() => onOpen(item)}
          />
        );
      })}
      {pending && [0, 1].map((n) => <SkillsRowSkeleton key={`pending-${n}`} />)}
    </DsSkillsList>
  );
}
