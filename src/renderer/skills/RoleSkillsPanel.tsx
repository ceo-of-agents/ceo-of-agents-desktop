// The role Skills panel (spec 6.3): what one department or the chief of staff uses. How it uses skills (the mode), the assigned
// skills with a one-click Disconnect (8 s Undo, announced), a token estimate, and "Add skill" with one-click Connect. Each click writes
// at once; there is no Save. The look is the design system's `RoleSkillsPanel`; this holds the reads and the writes.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RoleSkillsPanel as DsRoleSkillsPanel } from '@ceo-of-agents/design-system';
import { MAX_SKILLS_PER_ROLE, isSkillName, parseRef } from '../../shared/skills';
import type { AssignedSkill, ConnectResult, DisconnectResult, RoleSkills } from '../../shared/skills-api';
import type { RoleMode } from '../../shared/skills-yaml';
import { t } from '../../shared/strings';
import { api } from '../api';
import { fixSkillsFileMessage, ipcReason } from '../logic';
import { candidatesFor, connectedMessage, disconnectedMessage, driftDetail, emptyText, isHeavy, modeControl, modeLabel, type Candidate } from './role-panel-logic';
import { forkMarkers, originLabel, reasonText, reconnectSource, rolesOf, sizeText, type Notify, type RoleInfo } from './skills-logic';
import type { SkillsData } from './useSkillsData';
import { formatNumber } from '../../shared/format';
import { RoleAvatar } from './parts';

interface Props {
  orgId: string;
  roleId: string;
  data: SkillsData;
  onClose(): void;
  onNotify: Notify;
  /** Opens the Skills view at a skill's detail, at its Check section when `check` is set. */
  onOpenSkill(key: string, opts?: { check?: boolean }): void;
}

interface Clash {
  candidate: Candidate;
  name: string;
  suggested: string;
  value: string;
  error?: string;
}

const cosNameOf = (chart: { cos: { displayName: string } } | null | undefined): string => chart?.cos.displayName || t('cos.role');

const failText = (r: ConnectResult | DisconnectResult): string => {
  if (r.ok) return '';
  if (r.reason === 'large') return t('skills.large.ask', { size: sizeText(r.bytes) });
  if (r.reason === 'blocked') return t('skills.err.blocked');
  if (r.reason === 'full') return t('skills.panel.full');
  if (r.reason === 'clash') return t('skills.err.clash');
  return reasonText(r.reason);
};

export function RoleSkillsPanel({ orgId, roleId, data, onClose, onNotify, onOpenSkill }: Props) {
  const org = data.orgs.find((o) => o.id === orgId);
  const role: RoleSkills | undefined = org?.skills?.roles.find((r) => r.roleId === roleId);
  const info: RoleInfo | undefined = org ? rolesOf(org).find((r) => r.roleId === roleId) : undefined;
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [clash, setClash] = useState<Clash | null>(null);
  const [large, setLarge] = useState<Candidate | null>(null);
  const [error, setError] = useState('');

  const name = info?.name ?? roleId;
  const title = t('skills.panel.title', { name });
  const closed = org?.skills?.closed === true;
  const fileProblem = org?.skills?.fileProblem ?? null;
  const readOnly = closed || fileProblem !== null;
  const items = data.items;
  const candidates = useMemo(() => (info ? candidatesFor(items, info, query) : []), [items, info, query]);
  const cos = cosNameOf(org?.chart);

  // `card`: the request is for a decision card ("Nothing changes until you answer"), else a plain "Sent".
  const sendToCos = (text: string, card: boolean) =>
    api()
      .send(orgId, 'cos', text)
      .then(() => onNotify(t(card ? 'settings.connectors.sent' : 'skills.panel.sent', { cosName: cos })))
      .catch((e: unknown) => onNotify(t('settings.connectors.sendFailed', { reason: ipcReason(e) })));
  const codeSpan = (v: string): string => `\`${v.replace(/[`\r\n]+/g, ' ').trim()}\``;
  const agent = info?.agent ?? roleId;

  // The file's request goes once for each problem; another press only says again that it was sent.
  const askedFile = useRef<string | null>(null);
  const askToFixFile = (problem: string) => {
    const key = `${orgId} ${problem}`;
    if (askedFile.current === key) return onNotify(t('skills.panel.sent', { cosName: cos }));
    askedFile.current = key;
    void api()
      .send(orgId, 'cos', fixSkillsFileMessage(t(`skills.fileProblem.${problem}`)))
      .then(() => onNotify(t('skills.panel.sent', { cosName: cos })))
      .catch((e: unknown) => {
        askedFile.current = null;
        onNotify(t('settings.connectors.sendFailed', { reason: ipcReason(e) }));
      });
  };

  const fail = (reason: string) => {
    setError(reason);
    setAnnounce(t('skills.panel.live.failed', { name, reason }));
  };

  // ---- the mode ----
  const setMode = async (mode: RoleMode) => {
    if (!role || readOnly) return;
    setBusy('mode');
    setError('');
    try {
      const r = await api().setRoleSkillMode(orgId, roleId, mode);
      if (r.ok) {
        setAnnounce(t('skills.panel.mode.set', { name, mode: modeLabel(mode) }));
        data.reloadOrg(orgId);
      } else if (r.reason === 'needs-tool-grant') await askForTool();
      else fail(reasonText(r.reason));
    } catch (e) {
      fail(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };
  const askForTool = () => sendToCos(t('cos.msg.skillMode', { department: codeSpan(name), agent: codeSpan(agent) }), true);

  // ---- disconnect, with Undo ----
  const disconnect = async (a: AssignedSkill) => {
    if (readOnly || busy) return;
    setBusy(`d|${a.ref}`);
    setError('');
    try {
      const r = await api().disconnectSkill({ orgId, roleId, ref: a.ref });
      if (!r.ok) {
        fail(failText(r));
        return;
      }
      const draft = r.movedToDraft;
      setAnnounce(disconnectedMessage(a.name, name));
      data.reloadOrg(orgId);
      onNotify(draft ? t('skills.undo.draft', { org: org?.name ?? '', skill: a.name }) : t('skills.undo.disconnected', { skill: a.name, role: name, org: org?.name ?? '' }), {
        label: t('skills.undo'),
        run: () => {
          void (async () => {
            if (draft) await api().addDraftToOrg(orgId, draft);
            const src = reconnectSource(orgId, a, items);
            if (src) await api().connectSkill({ orgId, roleId, sourceId: src.sourceId, name: src.name });
            data.reloadOrg(orgId);
          })().catch(() => undefined);
        },
      });
    } catch (e) {
      fail(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  // ---- connect ----
  const connect = async (c: Candidate, opts: { targetName?: string; sourceId?: string; name?: string; confirmLarge?: boolean } = {}) => {
    if (readOnly || busy) return;
    setBusy(`c|${c.item.key}`);
    setError('');
    try {
      const r = await api().connectSkill({ orgId, roleId, sourceId: opts.sourceId ?? c.item.source.id, name: opts.name ?? c.item.folder, targetName: opts.targetName, confirmLarge: opts.confirmLarge });
      if (r.ok) {
        setClash(null);
        setLarge(null);
        setAnnounce(connectedMessage(c.item.skill.name, name));
        data.reloadOrg(orgId);
        onNotify(t('skills.connected.toast', { skill: c.item.skill.name, role: name, org: org?.name ?? '' }), {
          label: t('skills.undo'),
          run: () => {
            void (async () => {
              const d = await api().disconnectSkill({ orgId, roleId, ref: r.ref });
              // A copy made by this click leaves with it: it moved to the drafts when nobody used it.
              if (d.ok && r.createdCopy && d.movedToDraft) await api().deleteDraftFromOrg(orgId, d.movedToDraft);
              data.reloadOrg(orgId);
            })().catch(() => undefined);
          },
        });
      } else if (r.reason === 'clash') {
        setClash({ candidate: c, name: r.name, suggested: r.suggestedName, value: r.suggestedName });
      } else if (r.reason === 'large') {
        setLarge(c);
      } else fail(failText(r));
    } catch (e) {
      fail(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };
  const resolveClash = async (useOrgs: boolean) => {
    if (!clash || busy) return;
    const value = clash.value.trim();
    if (!useOrgs && !isSkillName(value)) {
      setClash({ ...clash, error: t('skills.err.badName') });
      return;
    }
    await connect(clash.candidate, useOrgs ? { sourceId: `org:${orgId}`, name: clash.name } : { targetName: value });
  };

  // ---- drift ----
  const fixDrift = async () => {
    if (busy) return;
    setBusy('drift');
    setError('');
    try {
      const r = await api().fixSkillDrift(orgId, roleId);
      if (r.ok) {
        setAnnounce(t('skills.panel.drift.fixed', { name }));
        data.reloadOrg(orgId);
      } else fail(reasonText(r.reason));
    } catch (e) {
      fail(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  const mode = role?.effectiveMode ?? 'assigned-plus-on-demand';
  const control = role ? modeControl(role) : { kind: 'cos' as const };
  const full = !!role?.full || (role?.skills.length ?? 0) >= MAX_SKILLS_PER_ROLE;
  const count = role?.skills.length ?? 0;
  const drift = role?.drift ?? [];
  const ready = !!org?.skills && !!role && !!info;

  // The package's rows give every Connect the same name. As before the port, each says which skill it connects to whom ("Connect x to Lena").
  useLayoutEffect(() => {
    const panels = document.querySelectorAll('.ds-role-skills');
    const list = panels[panels.length - 1]?.querySelector(`ul[aria-label="${t('skills.panel.add').replace(/["\\]/g, '\\$&')}"]`);
    for (const row of Array.from(list?.querySelectorAll('li') ?? [])) {
      const skill = row.querySelector('.ds-role-skills__name')?.textContent ?? '';
      const button = Array.from(row.querySelectorAll('button')).find((b) => b.textContent === t('skills.suggest.connect'));
      if (button && skill) button.setAttribute('aria-label', t('skills.panel.connect', { skill, name }));
    }
  });

  const modes =
    control.kind === 'cos'
      ? [{ value: 'assigned-plus-on-demand', label: t('skills.panel.mode.plus'), hint: t('skills.panel.mode.cos') }]
      : [
          { value: 'assigned-plus-on-demand', label: t('skills.panel.mode.plus'), hint: t('skills.panel.mode.plus.hint', { name }) },
          { value: 'only-assigned', label: t('skills.panel.mode.only'), hint: control.kind === 'ask' ? `${t('skills.panel.mode.only.hint', { name })} ${t('skills.panel.mode.askNote', { name })}` : control.kind === 'own' ? `${t('skills.panel.mode.only.hint', { name })} ${t('skills.panel.mode.own')}` : t('skills.panel.mode.only.hint', { name }) },
        ];

  return (
    <>
      <DsRoleSkillsPanel
        open
        onClose={onClose}
        title={title}
        closeLabel={t('skills.panel.close')}
        closeButtonLabel={t('skills.panel.close')}
        modeLabel={t('skills.panel.mode', { name })}
        modes={modes}
        mode={mode}
        onModeChange={(value) => control.kind === 'choice' && void setMode(value as RoleMode)}
        askLabel={control.kind === 'ask' ? t('skills.panel.mode.ask') : undefined}
        onAsk={() => void askForTool()}
        closedNote={closed ? t('skills.panel.closed') : fileProblem ? t('skills.panel.problems', { text: t(`skills.fileProblem.${fileProblem}`) }) : undefined}
        listLabel={t('skills.panel.list')}
        countText={t('skills.panel.countOf', { count, max: MAX_SKILLS_PER_ROLE })}
        skills={(role?.skills ?? []).map((a) => {
          const parsed = parseRef(a.ref);
          return {
            id: a.ref,
            name: a.name,
            // The design system's row has one line for the source: the markers (text, never colour alone) follow it.
            source: [
              a.missing ? t('skills.panel.missing') : parsed?.kind === 'plugin' ? t('skills.source.plugin', { name: parsed.plugin }) : a.origin ? originLabel(a.origin.ref) : t('skills.panel.src.org'),
              ...(a.check?.status === 'passed' ? [t('skills.chip.passed', { date: a.check.date.slice(0, 10) })] : []),
              ...(a.check?.status === 'allowed' ? [t('skills.chip.allowed')] : []),
              ...forkMarkers(a.fork).map((m) => m.label),
              ...(a.needsTools.length > 0 ? [t('skills.tree.needsTools')] : []),
            ].join(' · '),
            tokens: t('skills.panel.tokens', { count: formatNumber(a.tokenEstimate) }),
            disconnectLabel: t('skills.panel.disconnect', { skill: a.name }),
          };
        })}
        onDisconnect={(ref) => {
          const a = role?.skills.find((x) => x.ref === ref);
          if (a) void disconnect(a);
        }}
        emptyText={ready ? emptyText(name, control.kind === 'cos' ? 'assigned-plus-on-demand' : mode) : t('skills.loading')}
        totalText={role && count > 0 ? t('skills.panel.total', { count: formatNumber(role.tokenEstimate), name }) : undefined}
        heavyText={role && isHeavy(role) ? t('skills.panel.heavy', { name }) : undefined}
        addHeading={t('skills.panel.add')}
        searchLabel={t('skills.panel.add.search')}
        search={query}
        onSearchChange={setQuery}
        candidates={candidates.map((c) => ({
          id: c.item.key,
          name: c.item.skill.name,
          // One muted line: the source, then why the skill is suggested or cannot be connected yet.
          source: [c.item.source.label, c.suggestion ?? (c.blocked ? t('skills.err.blocked') : c.problem ? t('skills.err.problems') : null)].filter(Boolean).join(' · '),
          actionLabel: c.blocked ? t('skills.checkFirst') : c.problem ? t('skills.panel.seeProblem') : t('skills.suggest.connect'),
          blockedText: !c.blocked && !c.problem && full ? t('skills.panel.full') : undefined,
          onAction: () => (c.blocked ? onOpenSkill(c.item.key, { check: true }) : c.problem ? onOpenSkill(c.item.key) : void connect(c)),
        }))}
        addEmptyText={query.trim() ? t('skills.empty.noMatch') : t('skills.panel.add.none')}
        titleAvatar={
          ready && info ? <RoleAvatar role={info} size={28} /> : undefined
        }
        drift={
          // A file problem disables the mode group, its button included: the way out is drawn in this plate instead.
          !closed && fileProblem
            ? {
                text: t('skills.panel.problemsAsk', { cosName: cos }),
                actionLabel: t('settings.askFix', { cosName: cos }),
                onAction: () => askToFixFile(fileProblem),
              }
            : ready && drift.length > 0
            ? {
                text: driftDetail(drift),
                heading: t('skills.panel.drift'),
                actionLabel: t('skills.panel.drift.fix'),
                onAction: () => !readOnly && void fixDrift(),
                busy: busy === 'drift',
                secondaryLabel: t('skills.panel.drift.ask'),
                onSecondary: () => void sendToCos(t('cos.msg.skillDrift', { department: codeSpan(name), agent: codeSpan(agent), detail: codeSpan(driftDetail(drift)) }), false),
              }
            : undefined
        }
        clash={
          ready && clash
            ? {
                text: t('skills.clash.text', { name: clash.name, suggested: clash.suggested }),
                name: { label: t('skills.clash.name'), value: clash.value, error: clash.error, onChange: (value: string) => setClash({ ...clash, value, error: undefined }) },
                useLabel: t('skills.clash.use'),
                copyLabel: t('skills.clash.copy', { name: clash.value.trim() || clash.suggested }),
                onUse: () => void resolveClash(true),
                onCopy: () => void resolveClash(false),
              }
            : undefined
        }
        large={
          ready && large
            ? {
                text: t('skills.large.ask', { size: sizeText(large.item.skill.sizeBytes) }),
                actionLabel: t('skills.apply.continue'),
                onAction: () => !busy && void connect(large, { confirmLarge: true }),
                cancelLabel: t('skills.cancel'),
                onCancel: () => setLarge(null),
              }
            : undefined
        }
        error={ready && error ? error : undefined}
        footerNote={ready ? t('skills.panel.note') : undefined}
      />
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
    </>
  );
}
