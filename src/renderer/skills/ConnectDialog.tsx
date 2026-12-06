import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { isSkillName } from '../../shared/skills';
import type { ConnectResult, ConnectionPlan, DisconnectResult, OrgApplyResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { Check, ChevronDown, ChevronRight } from '../icons';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { OrgTile, RoleAvatar } from './parts';
import {
  buildPlan,
  buildTree,
  changeSummary,
  initialChecked,
  orgCheckState,
  reasonText,
  sizeText,
  toggleOrg,
  toggleRole,
  treeChanges,
  type Notify,
  type SkillItem,
  type TreeOrg,
  type TreeRole,
} from './skills-logic';
import type { SkillsData } from './useSkillsData';

export const ASK_MORE_THAN = 5;

type Row = { kind: 'org'; key: string; org: TreeOrg } | { kind: 'role'; key: string; org: TreeOrg; role: TreeRole };

interface Failure {
  orgId: string;
  text: string;
  /** A copy over 5 MB: the retry confirms it. */
  large: boolean;
}

interface Clash {
  orgId: string;
  roleId: string;
  name: string;
  suggested: string;
  value: string;
  error?: string;
}

const failureText = (r: DisconnectResult | ConnectResult): { text: string; large: boolean } => {
  if (r.ok) return { text: '', large: false };
  if (r.reason === 'large') return { text: t('skills.large.ask', { size: sizeText(r.bytes) }), large: true };
  if (r.reason === 'blocked') return { text: t('skills.err.blocked'), large: false };
  if (r.reason === 'full') return { text: t('skills.err.full'), large: false };
  if (r.reason === 'clash') return { text: t('skills.err.clash'), large: false };
  return { text: reasonText(r.reason), large: false };
};

export function ConnectDialog({ item, data, onClose, onNotify, onCreateOrg }: { item: SkillItem; data: SkillsData; onClose(): void; onNotify: Notify; onCreateOrg(): void }) {
  const tree = useMemo(() => buildTree(item, data.orgs), [item, data.orgs]);
  const [baseline, setBaseline] = useState<Set<string>>(() => initialChecked(tree));
  const [checked, setChecked] = useState<Set<string>>(() => initialChecked(tree));
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => Object.fromEntries(tree.map((o) => [o.org.id, o.expanded])));
  const [query, setQuery] = useState('');
  const [applying, setApplying] = useState(false);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [clashes, setClashes] = useState<Clash[]>([]);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const shown = tree.filter((o) => !q || o.org.name.toLowerCase().includes(q) || o.roles.some((r) => r.role.name.toLowerCase().includes(q)));
  const rows: Row[] = shown.flatMap((o): Row[] => {
    const orgMatch = !q || o.org.name.toLowerCase().includes(q);
    const open = !!q || expanded[o.org.id] !== false;
    const roles = o.roles.filter((r) => orgMatch || r.role.name.toLowerCase().includes(q));
    return [{ kind: 'org', key: `org|${o.org.id}`, org: o }, ...(open ? roles.map((r): Row => ({ kind: 'role', key: r.key, org: o, role: r })) : [])];
  });
  const current = rows.find((r) => r.key === focusKey) ?? rows[0];

  const changes = treeChanges(tree, checked, baseline);
  const dirty = changes.connect.length + changes.disconnect.length > 0;

  const moveFocus = (key: string) => {
    setFocusKey(key);
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus());
  };
  const toggleRow = (row: Row) => setChecked((c) => (row.kind === 'org' ? toggleOrg(row.org, c) : toggleRole(row.role, c)));
  const setOpen = (orgId: string, open: boolean) => setExpanded((e) => ({ ...e, [orgId]: open }));
  const isOpen = (orgId: string) => !!q || expanded[orgId] !== false;

  const onKey = (e: KeyboardEvent, row: Row) => {
    const i = rows.findIndex((r) => r.key === row.key);
    const go = (n: number) => {
      e.preventDefault();
      if (rows[n]) moveFocus(rows[n].key);
    };
    if (e.key === 'ArrowDown') go(Math.min(rows.length - 1, i + 1));
    else if (e.key === 'ArrowUp') go(Math.max(0, i - 1));
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      toggleRow(row);
    } else if (e.key === 'ArrowRight' && row.kind === 'org') {
      e.preventDefault();
      if (!isOpen(row.org.org.id)) setOpen(row.org.org.id, true);
      else if (rows[i + 1]?.kind === 'role') moveFocus(rows[i + 1].key);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (row.kind === 'org' && isOpen(row.org.org.id)) setOpen(row.org.org.id, false);
      else if (row.kind === 'role') moveFocus(`org|${row.org.org.id}`);
    }
  };

  /** Applies the per-item results to the saved state: what was written is now the baseline. */
  const mark = (result: OrgApplyResult, base: Set<string>): void => {
    for (const d of result.disconnected) if (d.result.ok) base.delete(`${result.orgId}|${d.roleId}`);
    for (const c of result.connected) if (c.result.ok) base.add(`${result.orgId}|${c.roleId}`);
  };

  const apply = async (only?: string, confirmLarge = false) => {
    const plan: ConnectionPlan[] = buildPlan(item, tree, checked, baseline, only);
    if (confirmLarge) for (const p of plan) for (const c of p.connect) c.confirmLarge = true;
    if (plan.length === 0) return;
    setApplying(true);
    try {
      const results = await api().applySkillConnections(plan);
      const base = new Set(baseline);
      const fails: Failure[] = [];
      const newClashes: Clash[] = [];
      for (const r of results) {
        mark(r, base);
        const bad = [...r.disconnected.map((d) => d.result), ...r.connected.map((c) => c.result)].filter((x) => !x.ok);
        for (const c of r.connected) {
          if (!c.result.ok && c.result.reason === 'clash') newClashes.push({ orgId: r.orgId, roleId: c.roleId, name: c.result.name, suggested: c.result.suggestedName, value: c.result.suggestedName });
        }
        const other = bad.find((x) => !x.ok && x.reason !== 'clash');
        if (other) fails.push({ orgId: r.orgId, ...failureText(other) });
        else if (!r.ok && bad.length === 0) fails.push({ orgId: r.orgId, text: reasonText('writeFailed'), large: false });
      }
      // An org the plan named but the answer does not: it did not run.
      for (const p of plan) if (!results.some((r) => r.orgId === p.orgId)) fails.push({ orgId: p.orgId, text: reasonText('unknownOrg'), large: false });
      const allFails = [...(only ? failures.filter((x) => x.orgId !== only) : []), ...fails];
      const allClashes = [...(only ? clashes.filter((c) => c.orgId !== only) : []), ...newClashes];
      setBaseline(base);
      setFailures(allFails);
      setClashes(allClashes);
      for (const r of results) data.reloadOrg(r.orgId);
      if (allFails.length === 0 && allClashes.length === 0 && buildPlan(item, tree, checked, base).length === 0) {
        onNotify(t('skills.saved'));
        onClose();
      }
    } catch (e) {
      setFailures([{ orgId: only ?? '', text: ipcReason(e), large: false }]);
    } finally {
      setApplying(false);
    }
  };

  const resolveClash = async (c: Clash, useOrgs: boolean) => {
    const name = c.value.trim();
    if (!useOrgs && !isSkillName(name)) {
      setClashes((l) => l.map((x) => (x === c ? { ...x, error: t('skills.err.badName') } : x)));
      return;
    }
    setApplying(true);
    try {
      const r = await api().connectSkill(
        useOrgs ? { orgId: c.orgId, roleId: c.roleId, sourceId: `org:${c.orgId}`, name: c.name } : { orgId: c.orgId, roleId: c.roleId, sourceId: item.source.id, name: item.folder, targetName: name },
      );
      if (r.ok) {
        setBaseline((b) => new Set(b).add(`${c.orgId}|${c.roleId}`));
        setClashes((l) => l.filter((x) => x !== c));
        data.reloadOrg(c.orgId);
      } else setClashes((l) => l.map((x) => (x === c ? { ...x, error: failureText(r).text } : x)));
    } catch (e) {
      setClashes((l) => l.map((x) => (x === c ? { ...x, error: ipcReason(e) } : x)));
    } finally {
      setApplying(false);
    }
  };

  const orgName = (id: string): string => data.orgs.find((o) => o.id === id)?.name ?? id;
  const roleLabel = (c: Clash): string => tree.find((o) => o.org.id === c.orgId)?.roles.find((r) => r.role.roleId === c.roleId)?.role.name ?? c.roleId;

  return (
    <Modal open onClose={onClose} label={t('skills.connect.title', { name: item.skill.name })}>
      <div className="skills-connect">
        <h2>{t('skills.connect.title', { name: item.skill.name })}</h2>
        {data.orgs.length === 0 ? (
          <>
            <p>{t('skills.connect.noOrg')}</p>
            <div className="row end">
              <Button onClick={onClose}>{t('skills.cancel')}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onClose();
                  onCreateOrg();
                }}
              >
                {t('skills.connect.createOrg')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">{t('skills.connect.intro')}</p>
            {tree.length > ASK_MORE_THAN && <input className="input" type="search" aria-label={t('skills.connect.find')} placeholder={t('skills.connect.find')} value={query} onChange={(e) => setQuery(e.target.value)} />}
            <div className="skills-tree" role="tree" aria-label={t('skills.connect.title', { name: item.skill.name })} aria-multiselectable="true" ref={treeRef}>
              {rows.map((row) => {
                const isOrg = row.kind === 'org';
                const state = isOrg ? orgCheckState(row.org, checked) : checked.has(row.role.key);
                const disabled = !isOrg && !!row.role.disabled;
                const closed = isOrg && row.org.closed;
                return (
                  <div
                    key={row.key}
                    role="treeitem"
                    data-key={row.key}
                    className={`skills-tree-row${isOrg ? ' org' : ' role'}`}
                    aria-level={isOrg ? 1 : 2}
                    aria-checked={state === 'mixed' ? 'mixed' : state}
                    aria-expanded={isOrg ? isOpen(row.org.org.id) : undefined}
                    aria-disabled={disabled || closed ? true : undefined}
                    tabIndex={current?.key === row.key ? 0 : -1}
                    onFocus={() => setFocusKey(row.key)}
                    onKeyDown={(e) => onKey(e, row)}
                    onClick={() => toggleRow(row)}
                  >
                    {isOrg ? (
                      <button
                        type="button"
                        className="icon-btn skills-disclose"
                        tabIndex={-1}
                        aria-hidden="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(row.org.org.id, !isOpen(row.org.org.id));
                        }}
                      >
                        {isOpen(row.org.org.id) ? <ChevronDown /> : <ChevronRight />}
                      </button>
                    ) : (
                      <span className="skills-indent" aria-hidden="true" />
                    )}
                    <span className="skills-box" data-state={state === 'mixed' ? 'mixed' : state ? 'on' : 'off'} aria-hidden="true">
                      {state === true && <Check size={12} />}
                      {state === 'mixed' && <span className="skills-box-dash" />}
                    </span>
                    {isOrg ? <OrgTile org={row.org.org} /> : <RoleAvatar role={row.role.role} />}
                    <span className="skills-tree-name">{isOrg ? row.org.org.name : row.role.role.name}</span>
                    <span className="skills-tree-notes">
                      {isOrg && row.org.closed && <span className="skills-note">{t('skills.tree.closed')}</span>}
                      {isOrg && row.org.copy === 'own' && <span className="skills-note">{t('skills.tree.hasCopy')}</span>}
                      {isOrg && row.org.copy === 'adapted' && <span className="skills-note">{t('skills.tree.hasAdapted')}</span>}
                      {isOrg && row.org.copiesIntoIt && !row.org.closed && <span className="skills-note">{t('skills.tree.copiesInto', { org: row.org.org.name })}</span>}
                      {!isOrg && row.role.initial && <span className="skills-note">{t('skills.tree.connected')}</span>}
                      {!isOrg && row.role.disabled === 'full' && <span className="skills-note">{t('skills.tree.full')}</span>}
                      {!isOrg && row.role.disabled === 'closed' && <span className="skills-note">{t('skills.tree.closed')}</span>}
                      {!isOrg && row.role.needsTools.length > 0 && <span className="skills-note warn">{t('skills.tree.needsTools')}</span>}
                      {!isOrg && row.role.needsPluginFiles && <span className="skills-note warn">{t('skills.tree.pluginFiles')}</span>}
                      {!isOrg && row.role.suggestion && !row.role.initial && <span className="skills-note outline">{row.role.suggestion}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="muted skills-connect-note">{t('skills.connect.note')}</p>
            {clashes.map((c) => (
              <div key={`${c.orgId}|${c.roleId}`} className="skills-plate attention" role="alert">
                <p>{t('skills.clash.text', { name: c.name, suggested: c.suggested })}</p>
                <p className="muted">{t('skills.clash.where', { role: roleLabel(c), org: orgName(c.orgId) })}</p>
                <input className="input" aria-label={t('skills.clash.name')} value={c.value} onChange={(e) => setClashes((l) => l.map((x) => (x === c ? { ...x, value: e.target.value, error: undefined } : x)))} />
                {c.error && <p className="error-text">{c.error}</p>}
                <div className="row end">
                  <Button disabled={applying} onClick={() => void resolveClash(c, true)}>
                    {t('skills.clash.use')}
                  </Button>
                  <Button disabled={applying} onClick={() => void resolveClash(c, false)}>
                    {t('skills.clash.copy', { name: c.value.trim() || c.suggested })}
                  </Button>
                </div>
              </div>
            ))}
            {failures.map((f, i) => (
              <div key={`${f.orgId}|${i}`} className="skills-plate attention" role="alert">
                <span>{t('skills.apply.failed', { org: orgName(f.orgId), reason: f.text })}</span>
                <Button disabled={applying} onClick={() => void apply(f.orgId, f.large)}>
                  {f.large ? t('skills.apply.continue') : t('skills.tryAgain')}
                </Button>
              </div>
            ))}
            <div className="skills-connect-foot">
              <span className="skills-summary" role="status" aria-live="polite">
                {changeSummary(changes)}
              </span>
              <div className="row end">
                <Button onClick={onClose}>{t('skills.cancel')}</Button>
                <Button variant="primary" disabled={!dirty || applying} loading={applying} onClick={() => void apply()}>
                  {t('skills.apply')}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
