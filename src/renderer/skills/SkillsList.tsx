import { useState } from 'react';
import { t } from '../../shared/strings';
import { ChevronDown, ChevronRight, LibraryBig } from '../icons';
import { Button } from '../ui/Button';
import { Tooltip } from '../ui/Tooltip';
import { OrgTile, RoleAvatar, SkillChips } from './parts';
import {
  NO_FILTERS,
  avatarStack,
  blocksConnect,
  countLine,
  filtersSet,
  groupCounts,
  isConnectable,
  matchesFilters,
  needsYou,
  roleName,
  rolesOf,
  roleKey,
  sortItems,
  sourceErrorText,
  toggled,
  type ConnectedFilter,
  type OrgData,
  type SkillFilters,
  type SkillItem,
  type SortKey,
} from './skills-logic';
import type { SkillsData } from './useSkillsData';

// ---- The left column ----------------------------------------------------------------------------------------------

function CheckRow({ checked, onChange, children, count, disabled }: { checked: boolean; onChange(): void; children: React.ReactNode; count?: number; disabled?: boolean }) {
  return (
    <label className="skills-check">
      <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} />
      <span className="skills-check-label">{children}</span>
      {count !== undefined && <span className="skills-count">{count}</span>}
    </label>
  );
}

function ConnectedIn({ orgs, filters, onFilters, disabled, onOpenRole }: { orgs: readonly OrgData[]; filters: SkillFilters; onFilters(f: SkillFilters): void; disabled: boolean; onOpenRole?(orgId: string, roleId: string): void }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (orgs.length === 0) return null;
  return (
    <div className="skills-subgroup" role="group" aria-label={t('skills.filter.connectedIn')}>
      <div className="skills-sublegend">{t('skills.filter.connectedIn')}</div>
      {orgs.map((o) => {
        const roles = rolesOf(o);
        const expanded = !!open[o.id];
        return (
          <div key={o.id} className="skills-org-filter">
            <div className="skills-org-line">
              <CheckRow checked={filters.orgs.includes(o.id)} disabled={disabled} onChange={() => onFilters({ ...filters, orgs: toggled(filters.orgs, o.id) })}>
                <OrgTile org={o} />
                <span className="skills-ellipsis">{o.name}</span>
              </CheckRow>
              {roles.length > 0 && (
                <button
                  type="button"
                  className="icon-btn skills-disclose"
                  aria-expanded={expanded}
                  aria-label={t('skills.filter.roles', { org: o.name })}
                  onClick={() => setOpen({ ...open, [o.id]: !expanded })}
                >
                  {expanded ? <ChevronDown /> : <ChevronRight />}
                </button>
              )}
            </div>
            {expanded && (
              <div className="skills-roles" role="group" aria-label={t('skills.filter.roles', { org: o.name })}>
                {roles.map((r) => (
                  <div key={r.roleId} className="skills-org-line">
                    <CheckRow checked={filters.roles.includes(roleKey(o.id, r.roleId))} disabled={disabled} onChange={() => onFilters({ ...filters, roles: toggled(filters.roles, roleKey(o.id, r.roleId)) })}>
                      <RoleAvatar role={r} />
                      <span className="skills-ellipsis">{r.name}</span>
                    </CheckRow>
                    {onOpenRole && (
                      <button type="button" className="icon-btn skills-disclose" aria-label={r.isCos ? t('skills.role.openCos') : t('skills.role.open', { role: r.name })} onClick={() => onOpenRole(o.id, r.roleId)}>
                        <LibraryBig />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SkillsFilters({ items, orgs, filters, onFilters, onOpenRole }: { items: readonly SkillItem[]; orgs: readonly OrgData[]; filters: SkillFilters; onFilters(f: SkillFilters): void; onOpenRole?(orgId: string, roleId: string): void }) {
  const counts = groupCounts(items);
  const groups: Array<{ id: string; label: React.ReactNode }> = [
    { id: 'personal', label: t('skills.filter.src.personal') },
    { id: 'personal-pending', label: t('skills.filter.src.pending') },
    { id: 'computer', label: t('skills.filter.src.computer') },
    { id: 'plugins', label: t('skills.filter.src.plugins') },
    ...orgs.map((o) => ({
      id: `org:${o.id}`,
      label: (
        <>
          <OrgTile org={o} />
          <span className="skills-ellipsis">{o.name}</span>
        </>
      ),
    })),
    { id: 'system', label: t('skills.filter.src.system') },
  ];
  const needs = items.filter(needsYou).length;
  const radio = (value: ConnectedFilter, label: string) => (
    <label className="radio">
      <input type="radio" name="skills-connected" checked={filters.connected === value} onChange={() => onFilters(value === 'none' ? { ...filters, connected: value, orgs: [], roles: [] } : { ...filters, connected: value })} />
      <span>{label}</span>
    </label>
  );
  return (
    <aside className="settings-side skills-side" aria-label={t('skills.filters')}>
      <fieldset className="skills-fieldset">
        <legend>{t('skills.filter.source')}</legend>
        {groups.map((g) => (
          <CheckRow key={g.id} checked={filters.groups.includes(g.id)} count={counts[g.id] ?? 0} onChange={() => onFilters({ ...filters, groups: toggled(filters.groups, g.id) })}>
            {g.label}
          </CheckRow>
        ))}
      </fieldset>
      <fieldset className="skills-fieldset">
        <legend>{t('skills.filter.connected')}</legend>
        {radio('any', t('skills.filter.connected.any'))}
        {radio('some', t('skills.filter.connected.some'))}
        {radio('none', t('skills.filter.connected.none'))}
        <ConnectedIn orgs={orgs} filters={filters} onFilters={onFilters} disabled={filters.connected === 'none'} onOpenRole={onOpenRole} />
      </fieldset>
      <fieldset className="skills-fieldset">
        <legend>{t('skills.filter.needs')}</legend>
        <CheckRow checked={filters.needsYou} onChange={() => onFilters({ ...filters, needsYou: !filters.needsYou })}>
          {t('skills.filter.needs.label', { count: needs })}
        </CheckRow>
      </fieldset>
      {filtersSet(filters) && (
        <Button variant="quiet" onClick={() => onFilters(NO_FILTERS)}>
          {t('skills.filter.clear')}
        </Button>
      )}
    </aside>
  );
}

// ---- The list -----------------------------------------------------------------------------------------------------

function ConnectedStack({ item, orgs }: { item: SkillItem; orgs: readonly OrgData[] }) {
  if (!isConnectable(item.source)) return null;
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
  const label = t('skills.row.connectedTo', { list: text.join(', ') });
  return (
    <Tooltip label={text.join('\n')} placement="top">
      <span className="skills-stack" role="img" aria-label={label} tabIndex={0}>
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

function SkillRow({ item, orgs, onOpen, onConnect, onCheckFirst }: { item: SkillItem; orgs: readonly OrgData[]; onOpen(item: SkillItem): void; onConnect(item: SkillItem): void; onCheckFirst(item: SkillItem): void }) {
  const connectable = isConnectable(item.source);
  const blocked = connectable && blocksConnect(item);
  const problem = item.skill.problems.length > 0;
  return (
    <div
      role="listitem"
      className="skills-row"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, a, [role="img"]')) onOpen(item);
      }}
    >
      <div className="skills-row-main">
        <div className="skills-row-line">
          <button type="button" className="skills-name" onClick={() => onOpen(item)}>
            {item.skill.name}
          </button>
          <SkillChips item={item} />
        </div>
        <p className="skills-desc">{item.skill.description}</p>
      </div>
      <div className="skills-row-side">
        <ConnectedStack item={item} orgs={orgs} />
        {connectable && (
          <Button variant="quiet" className="skills-row-btn" disabled={problem} onClick={() => (blocked ? onCheckFirst(item) : onConnect(item))}>
            {blocked ? t('skills.checkFirst') : t('skills.connect')}
          </Button>
        )}
      </div>
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="skills-skeleton" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="skills-row skeleton">
          <span className="skills-bar w40" />
          <span className="skills-bar w80" />
        </div>
      ))}
    </div>
  );
}

export interface ListProps {
  data: SkillsData;
  filters: SkillFilters;
  query: string;
  sort: SortKey;
  onSort(s: SortKey): void;
  onClearAll(): void;
  onOpen(item: SkillItem): void;
  onConnect(item: SkillItem): void;
  onCheckFirst(item: SkillItem): void;
  onImportFolder(): void;
  onImportLink(): void;
}

export function SkillsList({ data, filters, query, sort, onSort, onClearAll, onOpen, onConnect, onCheckFirst, onImportFolder, onImportLink }: ListProps) {
  const { sources, bySource, items, orgs, account } = data;
  const visible = sortItems(items.filter((i) => matchesFilters(i, filters, query)), sort);
  const loading = sources === null || sources.some((s) => bySource[s.id] === undefined);
  const failed = (sources ?? []).flatMap((s) => {
    const code = bySource[s.id]?.error ?? s.error;
    return code ? [{ source: s, code }] : [];
  });
  const personalReady = ['personal', 'personal-pending'].every((id) => !sources?.some((s) => s.id === id) || bySource[id] !== undefined);
  const personalEmpty = !!sources && personalReady && !items.some((i) => i.source.kind === 'personal' || i.source.kind === 'personal-pending') && !failed.some((f) => f.source.kind === 'personal');
  const showPersonalEmpty = personalEmpty && account?.ok === true;
  const nothingFilter = filters.connected === 'none' && !query.trim() && filters.groups.length === 0 && !filters.needsYou;
  return (
    <div className="skills-main">
      <div className="skills-plates">
        {account && !account.ok && (
          <div className="skills-plate attention" role="status">
            {t(`skills.account.${account.reason}`)}
          </div>
        )}
        {failed.map((f) => (
          <div key={f.source.id} className="skills-plate attention" role="status">
            <span>{t('skills.sourceError', { source: f.source.label, reason: sourceErrorText(f.code) })}</span>
            <Button variant="quiet" onClick={() => data.reloadSource(f.source.id)}>
              {t('skills.tryAgain')}
            </Button>
          </div>
        ))}
        {showPersonalEmpty && (
          <div className="skills-plate">
            <p>{t('skills.empty.personal')}</p>
            <div className="row">
              <Button onClick={onImportFolder}>{t('skills.empty.personal.folder')}</Button>
              <Button onClick={onImportLink}>{t('skills.empty.personal.link')}</Button>
            </div>
            <p className="muted">{t('skills.empty.personal.sync')}</p>
          </div>
        )}
      </div>
      <div className="skills-toolbar">
        <span className="skills-countline" role="status" aria-live="polite">
          {countLine(visible.length)}
        </span>
        <label className="skills-sort">
          <span className="muted">{t('skills.sort')}</span>
          <select className="input" value={sort} onChange={(e) => onSort(e.target.value as SortKey)}>
            <option value="name">{t('skills.sort.name')}</option>
            <option value="recent">{t('skills.sort.recent')}</option>
            <option value="connected">{t('skills.sort.connected')}</option>
          </select>
        </label>
      </div>
      <div className="skills-list" role="list" aria-label={t('skills.heading')}>
        {visible.map((i) => (
          <SkillRow key={i.key} item={i} orgs={orgs} onOpen={onOpen} onConnect={onConnect} onCheckFirst={onCheckFirst} />
        ))}
      </div>
      {loading && <SkeletonRows />}
      {loading && <span className="sr-only" role="status">{t('skills.loading')}</span>}
      {!loading && visible.length === 0 && items.length > 0 && (
        <div className="skills-empty">
          <p>{nothingFilter ? t('skills.empty.allConnected') : t('skills.empty.noMatch')}</p>
          <Button onClick={onClearAll}>{t('skills.filter.clear')}</Button>
        </div>
      )}
    </div>
  );
}
