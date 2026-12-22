import { SkillsCopyLine, SkillsList as DsSkillsList, SkillsRow, SkillsRowSkeleton, type SkillsFilterGroup } from '@ceo-of-agents/design-system';
import { t, tn } from '../../shared/strings';
import { useDsAvatars, type PersonAvatar } from '../ds-avatar';
import { Tooltip } from '../ui/Tooltip';
import { RoleAvatar, lineChip, roleSubject, skillChips } from './parts';
import {
  NO_FILTERS,
  avatarStack,
  blocksConnect,
  groupFilterCounts,
  isConnectable,
  roleKey,
  roleName,
  rolesOf,
  type Connection,
  type GroupLine,
  type OrgData,
  type SkillFilters,
  type SkillGroup,
  type SkillItem,
} from './skills-logic';

// ---- The filter column: the design system's `SkillsArea` draws it from these groups ----------------------------------

export const FILTER_SOURCE = 'source';
export const FILTER_CONNECTED = 'connected';
export const FILTER_CONNECTED_IN = 'connected-in';
export const FILTER_NEEDS = 'needs';
const NEEDS_OPTION = 'needs-you';

/** The groups of the filter column for the current items, orgs and choices. */
export function filterGroups(rows: readonly SkillGroup[], orgs: readonly OrgData[], filters: SkillFilters, onOpenRole?: (orgId: string, roleId: string) => void): SkillsFilterGroup[] {
  const counts = groupFilterCounts(rows);
  const source = [
    { id: 'personal', label: t('skills.filter.src.personal') },
    { id: 'personal-pending', label: t('skills.filter.src.pending') },
    { id: 'computer', label: t('skills.filter.src.computer') },
    { id: 'plugins', label: t('skills.filter.src.plugins') },
    ...orgs.map((o) => ({ id: `org:${o.id}`, label: o.name })),
    { id: 'system', label: t('skills.filter.src.system') },
  ];
  const groups: SkillsFilterGroup[] = [
    { id: FILTER_SOURCE, legend: t('skills.filter.source'), kind: 'checkbox', options: source.map((s) => ({ ...s, count: counts.sources[s.id] ?? 0, checked: filters.groups.includes(s.id) })) },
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
          ...roles.map((r) => ({
            id: `role:${roleKey(o.id, r.roleId)}`,
            label: r.name,
            child: true,
            checked: filters.roles.includes(roleKey(o.id, r.roleId)),
            // "Open <role>'s skills": the way from the list to a role's Skills panel.
            action: onOpenRole ? { label: r.isCos ? t('skills.role.openCos') : t('skills.role.open', { role: r.name }), icon: 'skills' as const, onClick: () => onOpenRole(o.id, r.roleId) } : undefined,
          })),
        ];
      }),
    });
  }
  groups.push({
    id: FILTER_NEEDS,
    legend: t('skills.filter.needs'),
    kind: 'checkbox',
    options: [{ id: NEEDS_OPTION, label: t('skills.filter.needs.label', { count: counts.needsYou }), checked: filters.needsYou }],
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
  groups: readonly SkillGroup[];
  orgs: readonly OrgData[];
  onOpen(item: SkillItem): void;
  onConnect(item: SkillItem): void;
  /** A skill whose check blocks copying: opens its detail at the Check section. */
  onCheckFirst(item: SkillItem): void;
  /** The rows whose copies are all showing, by group key (kept by the view, so the list comes back as it was left). */
  expanded: ReadonlySet<string>;
  onExpandedChange(key: string, expanded: boolean): void;
  /** Some sources are still being read: skeleton rows follow the rows that are here. */
  pending?: boolean;
  /** A search or a filter is active: rows appear and go at once while the person types. */
  filtered?: boolean;
}

/** The roles a skill is connected to as a stack of role avatars with their words ("Connected to Lena in ACME"). */
function ConnectedStack({ connections, orgs }: { connections: readonly Connection[]; orgs: readonly OrgData[] }) {
  const roles = connections.flatMap((c) => {
    const org = orgs.find((o) => o.id === c.orgId);
    const info = org ? rolesOf(org).find((r) => r.roleId === c.roleId) : undefined;
    return info ? [info] : [];
  });
  const text = connections.map((c) => {
    const n = roleName(orgs, c.orgId, c.roleId);
    return t('skills.roleIn', { role: n.role, org: n.org });
  });
  const { shown, more } = avatarStack(roles);
  return (
    <Tooltip label={text.join('\n')} placement="top">
      <span className="skills-stack" role="img" aria-label={t('skills.row.connectedTo', { list: text.join(', ') })} tabIndex={0}>
        {shown.map((r) => (
          <span key={roleKey(r.orgId, r.roleId)} className="skills-stack-item" aria-hidden="true">
            <RoleAvatar role={r} />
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

/** A line's name: the org, and whether it uses the skill itself, has a copy or holds a draft. */
const lineTitle = ({ kind, orgName }: GroupLine): string => (kind === 'draft' ? t('skills.source.draft', { name: orgName }) : t(kind === 'copy' ? 'skills.copy.in' : 'skills.copy.used', { org: orgName }));

/** One org under a row: its name, what differs there, and the departments that use it. */
function copyLine(line: GroupLine, avatars: Record<string, PersonAvatar>, onOpen: (item: SkillItem) => void) {
  // A draft is used by nobody and says so by not saying anything.
  const users = line.connections.flatMap((c) => {
    const avatar = avatars[roleKey(c.orgId, c.roleId)];
    return avatar ? [avatar] : [];
  });
  return (
    <SkillsCopyLine
      key={line.key}
      title={lineTitle(line)}
      note={line.copiedFrom ? t('skills.copy.from', { org: line.copiedFrom.orgName }) : undefined}
      chips={line.chips.map(lineChip)}
      users={users}
      usedByLabel={(names) => t('skills.copy.usedBy', { list: names.join(', ') })}
      notConnectedText={line.kind === 'copy' ? t('skills.notConnected') : undefined}
      onOpen={() => onOpen(line.item)}
    />
  );
}

/**
 * The skills of the list: one design system row per skill, with a line under it for each org that uses it or has a copy of it. A click
 * anywhere on a row or a line opens the detail. A row names the skill and offers Connect (disabled, not hidden, for a skill with a problem;
 * "Check first" opens the Check section for one that needs a check); who uses it is on the lines.
 */
export function SkillRows({ groups, orgs, onOpen, onConnect, onCheckFirst, expanded, onExpandedChange, pending = false, filtered = false }: RowsProps) {
  const avatars = useDsAvatars(null, orgs.flatMap((o) => rolesOf(o).map((r) => roleSubject(r, roleKey(o.id, r.roleId)))));
  return (
    <DsSkillsList label={t('skills.heading')} mode="open" loading={pending} filtered={filtered}>
      {groups.map((group) => {
        const { head, lines } = group;
        const copies = {
          rowId: `skill-row-${encodeURIComponent(group.key)}`,
          copies: lines.length > 0 ? lines.map((line) => copyLine(line, avatars, onOpen)) : undefined,
          copiesLabel: t('skills.copy.list', { name: group.name }),
          moreCopiesLabel: (hidden: number) => tn('skills.copy.more', hidden),
          fewerCopiesLabel: t('skills.copy.less'),
          copiesExpanded: expanded.has(group.key),
          onCopiesExpandedChange: (next: boolean) => onExpandedChange(group.key, next),
        };
        // The original is not here: there is nothing to connect, and the row opens the first copy under it.
        if (head.kind === 'missing') {
          return <SkillsRow key={group.key} {...copies} name={group.name} description={group.description} chips={head.confirmed ? [{ label: t('skills.origin.missing') }] : []} onSelect={() => onOpen(lines[0].item)} />;
        }
        const { item } = head;
        const connectable = isConnectable(item.source);
        const blocked = blocksConnect(item);
        return (
          <SkillsRow
            key={group.key}
            {...copies}
            name={group.name}
            description={group.description}
            chips={skillChips(item)}
            onSelect={() => onOpen(item)}
            aside={group.rowConnections.length > 0 ? <ConnectedStack connections={group.rowConnections} orgs={orgs} /> : undefined}
            notConnectedText={connectable && lines.length === 0 && item.connections.length === 0 ? t('skills.notConnected') : undefined}
            connectLabel={connectable ? (blocked ? t('skills.checkFirst') : t('skills.connect')) : undefined}
            onConnect={() => (blocked ? onCheckFirst(item) : onConnect(item))}
            connectDisabled={item.skill.problems.length > 0}
            connectAriaLabel={connectable && blocked ? t('skills.checkFirstLabel', { name: item.skill.name }) : undefined}
          />
        );
      })}
      {pending && [0, 1].map((n) => <SkillsRowSkeleton key={`pending-${n}`} />)}
    </DsSkillsList>
  );
}
