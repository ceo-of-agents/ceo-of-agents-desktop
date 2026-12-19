import { useMemo, useState } from 'react';
import { ConnectSkillDialog, type SkillConnectFailure, type SkillNameClash, type TriStateNote, type TriStateOrg } from '@ceo-of-agents/design-system';
import { isSkillName } from '../../shared/skills';
import type { ConnectResult, ConnectionPlan, DisconnectResult, OrgApplyResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { useDsAvatars } from '../ds-avatar';
import { orgAvatarOf } from '../OrgIcon';
import { useOrgIconUrls } from '../org-icon-cache';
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
} from './skills-logic';
import type { SkillsData } from './useSkillsData';

export const ASK_MORE_THAN = 5;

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

const note = (text: string, tone?: TriStateNote['tone']): TriStateNote => ({ text, tone });

/** The notes after an org row's name: why it cannot take the skill, or what it already holds. */
function orgNotes(o: TreeOrg): TriStateNote[] {
  return [
    ...(o.closed ? [note(t('skills.tree.closed'))] : []),
    ...(o.copy === 'own' ? [note(t('skills.tree.hasCopy'))] : []),
    ...(o.copy === 'adapted' ? [note(t('skills.tree.hasAdapted'))] : []),
    ...(o.copiesIntoIt && !o.closed ? [note(t('skills.tree.copiesInto', { org: o.org.name }))] : []),
  ];
}

export function ConnectDialog({ item, data, onClose, onNotify, onCreateOrg }: { item: SkillItem; data: SkillsData; onClose(): void; onNotify: Notify; onCreateOrg(): void }) {
  const tree = useMemo(() => buildTree(item, data.orgs), [item, data.orgs]);
  const [baseline, setBaseline] = useState<Set<string>>(() => initialChecked(tree));
  const [checked, setChecked] = useState<Set<string>>(() => initialChecked(tree));
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => Object.fromEntries(tree.map((o) => [o.org.id, o.expanded])));
  const [query, setQuery] = useState('');
  const [applying, setApplying] = useState(false);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [clashes, setClashes] = useState<Clash[]>([]);
  const icons = useOrgIconUrls(data.orgs);
  const roleAvatars = useDsAvatars(null, tree.flatMap((o) => o.roles.map((r) => ({ id: r.key, orgId: o.org.id, target: r.role.isCos ? ({ kind: 'cos' } as const) : ({ kind: 'department', id: r.role.roleId } as const), look: r.role.look, name: r.role.name }))));

  const q = query.trim().toLowerCase();
  const shown = tree.filter((o) => !q || o.org.name.toLowerCase().includes(q) || o.roles.some((r) => r.role.name.toLowerCase().includes(q)));
  const isOpen = (orgId: string) => !!q || expanded[orgId] !== false;

  const changes = treeChanges(tree, checked, baseline);
  const dirty = changes.connect.length + changes.disconnect.length > 0;

  /** Applies the per-item results to the saved state: what was written is now the baseline. */
  const mark = (result: OrgApplyResult, base: Set<string>): void => {
    for (const d of result.disconnected) if (d.result.ok) base.delete(`${result.orgId}|${d.roleId}`);
    for (const c of result.connected) if (c.result.ok) base.add(`${result.orgId}|${c.roleId}`);
  };

  const apply = async (only?: string, confirmLarge = false) => {
    const plan: ConnectionPlan[] = buildPlan(item, tree, checked, baseline, only);
    if (confirmLarge) for (const p of plan) for (const c of p.connect) c.confirmLarge = true;
    if (plan.length === 0 || applying) return;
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
      const allClashes = [...(only ? clashes.filter((c) => c.orgId !== only) : []), ...newClashes];
      const allFails = [...(only ? failures.filter((x) => x.orgId !== only) : []), ...fails];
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
    if (applying) return;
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

  const orgs: TriStateOrg[] = shown.map((o) => {
    const orgMatch = !q || o.org.name.toLowerCase().includes(q);
    return {
      id: o.org.id,
      name: o.org.name,
      src: orgAvatarOf(o.org.name, icons[o.org.id], 20).src,
      checked: orgCheckState(o, checked),
      open: isOpen(o.org.id),
      disabled: o.closed,
      notes: orgNotes(o),
      roles: o.roles
        .filter((r) => orgMatch || r.role.name.toLowerCase().includes(q))
        .map((r) => ({
          id: r.key,
          name: r.role.name,
          checked: checked.has(r.key),
          disabled: !!r.disabled,
          avatar: roleAvatars[r.key],
          notes: [
            ...(r.initial ? [note(t('skills.tree.connected'))] : []),
            ...(r.disabled === 'full' ? [note(t('skills.tree.full'))] : []),
            ...(r.disabled === 'closed' ? [note(t('skills.tree.closed'))] : []),
            ...(r.needsTools.length > 0 ? [note(t('skills.tree.needsTools'), 'warning')] : []),
            ...(r.needsPluginFiles ? [note(t('skills.tree.pluginFiles'), 'warning')] : []),
            ...(r.suggestion && !r.initial ? [note(r.suggestion, 'outline')] : []),
          ],
        })),
    };
  });

  const clashPlates: SkillNameClash[] =
    data.orgs.length === 0
      ? []
      : clashes.map((c) => ({
          id: `${c.orgId}|${c.roleId}`,
          text: t('skills.clash.text', { name: c.name, suggested: c.suggested }),
          where: t('skills.clash.where', { role: roleLabel(c), org: orgName(c.orgId) }),
          name: {
            label: t('skills.clash.name'),
            value: c.value,
            error: c.error,
            onChange: (value: string) => setClashes((l) => l.map((x) => (x === c ? { ...x, value, error: undefined } : x))),
          },
          useLabel: t('skills.clash.use'),
          copyLabel: t('skills.clash.copy', { name: c.value.trim() || c.suggested }),
          onUse: () => void resolveClash(c, true),
          onCopy: () => void resolveClash(c, false),
        }));
  const failurePlates: SkillConnectFailure[] =
    data.orgs.length === 0
      ? []
      : failures.map((f, i) => ({
          id: `${f.orgId}|${i}`,
          text: t('skills.apply.failed', { org: orgName(f.orgId), reason: f.text }),
          actionLabel: f.large ? t('skills.apply.continue') : t('skills.tryAgain'),
          onAction: () => !applying && void apply(f.orgId, f.large),
        }));

  const toggleById = (id: string, orgId?: string) => {
    if (orgId) {
      const role = tree.find((o) => o.org.id === orgId)?.roles.find((r) => r.key === id);
      if (role) setChecked((c) => toggleRole(role, c));
    } else {
      const org = tree.find((o) => o.org.id === id);
      if (org) setChecked((c) => toggleOrg(org, c));
    }
  };

  return (
    <ConnectSkillDialog
      open
      onClose={onClose}
      title={t('skills.connect.title', { name: item.skill.name })}
      closeLabel={t('skills.cancel')}
      intro={t('skills.connect.intro')}
      searchLabel={tree.length > ASK_MORE_THAN ? t('skills.connect.find') : undefined}
      search={query}
      onSearchChange={setQuery}
      tree={{
        label: t('skills.connect.title', { name: item.skill.name }),
        orgs,
        disclosureLabel: (name) => t('skills.filter.roles', { org: name }),
        onToggle: toggleById,
        onOpenChange: (orgId, open) => setExpanded((e) => ({ ...e, [orgId]: open })),
      }}
      summary={changeSummary(changes)}
      clashes={clashPlates}
      failures={failurePlates}
      note={t('skills.connect.note')}
      empty={data.orgs.length === 0 ? { text: t('skills.connect.noOrg'), actionLabel: t('skills.connect.createOrg'), onAction: () => { onClose(); onCreateOrg(); } } : undefined}
      cancelLabel={t('skills.cancel')}
      applyLabel={t('skills.apply')}
      applyDisabled={!dirty}
      applying={applying}
      onApply={() => void apply()}
    />
  );
}
