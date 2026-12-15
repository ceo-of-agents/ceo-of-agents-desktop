// The role Skills panel (spec 6.3): what one department or the chief of staff uses. How it uses skills (the mode), the assigned
// skills with a one-click Disconnect (8 s Undo, announced), a token estimate, and "Add skill" with one-click Connect. Each click writes
// at once; there is no Save. Built on the shared Modal (640 px).
import { useMemo, useState } from 'react';
import { MAX_SKILLS_PER_ROLE, isSkillName, parseRef } from '../../shared/skills';
import type { AssignedSkill, ConnectResult, DisconnectResult, RoleSkills } from '../../shared/skills-api';
import type { RoleMode } from '../../shared/skills-yaml';
import { t } from '../../shared/strings';
import { api } from '../api';
import { GitFork, ShieldAlert, ShieldCheck, TriangleAlert, FileWarning, Wrench, X } from '../icons';
import { LooksContext } from '../look-context';
import { LookAvatar } from '../LookAvatar';
import { ipcReason } from '../logic';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Tooltip } from '../ui/Tooltip';
import { Chip } from './parts';
import { candidatesFor, connectedMessage, disconnectedMessage, driftDetail, emptyText, isHeavy, modeControl, modeLabel, type Candidate } from './role-panel-logic';
import { forkMarkers, originLabel, reasonText, reconnectSource, rolesOf, sizeText, type Notify, type RoleInfo } from './skills-logic';
import type { SkillsData } from './useSkillsData';
import { formatNumber } from '../../shared/format';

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

/** A marker of an assigned skill as a chip with its icon (always text). */
function MarkerChip({ kind, label }: { kind: string; label: string }) {
  if (kind === 'adapted') return <Chip icon={GitFork} label={label} className="fork" />;
  if (kind === 'needsCheck') return <Chip tone="attention" icon={TriangleAlert} label={label} className="fork" />;
  if (kind === 'pluginFiles') return <Chip tone="attention" icon={FileWarning} label={label} className="fork" />;
  if (kind === 'needsTools') return <Chip tone="attention" icon={Wrench} label={label} className="fork" />;
  return (
    <span className="skills-chip fork tone-text">
      <span className="skills-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

function AssignedRow({ a, busy, closed, onDisconnect }: { a: AssignedSkill; busy: boolean; closed: boolean; onDisconnect(): void }) {
  const markers = forkMarkers(a.fork);
  const parsed = parseRef(a.ref);
  const source =
    parsed?.kind === 'plugin' ? t('skills.source.plugin', { name: parsed.plugin }) : a.origin ? originLabel(a.origin.ref) : t('skills.panel.src.org');
  return (
    <li className="rp-row">
      <div className="rp-main">
        <div className="rp-line">
          <span className="rp-name">{a.name}</span>
          <Chip label={source} className="source" />
          {a.missing && <Chip tone="error" label={t('skills.panel.missing')} />}
          {a.check?.status === 'passed' && <Chip tone="ok" icon={ShieldCheck} label={t('skills.chip.passed', { date: a.check.date.slice(0, 10) })} className="check" />}
          {a.check?.status === 'allowed' && <Chip tone="degraded" icon={ShieldAlert} label={t('skills.chip.allowed')} className="check" />}
          {markers.map((m) => (
            <MarkerChip key={m.kind} kind={m.kind} label={m.label} />
          ))}
          {a.needsTools.length > 0 && <MarkerChip kind="needsTools" label={t('skills.tree.needsTools')} />}
        </div>
        <span className="rp-tokens muted">{t('skills.panel.tokens', { count: formatNumber(a.tokenEstimate) })}</span>
      </div>
      <Tooltip label={t('skills.panel.disconnect', { skill: a.name })} placement="top">
        <button type="button" className="icon-btn" aria-label={t('skills.panel.disconnect', { skill: a.name })} disabled={busy || closed} onClick={onDisconnect}>
          <X />
        </button>
      </Tooltip>
    </li>
  );
}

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
    if (readOnly) return;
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
    if (readOnly) return;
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
    if (!clash) return;
    const value = clash.value.trim();
    if (!useOrgs && !isSkillName(value)) {
      setClash({ ...clash, error: t('skills.err.badName') });
      return;
    }
    await connect(clash.candidate, useOrgs ? { sourceId: `org:${orgId}`, name: clash.name } : { targetName: value });
  };

  // ---- drift ----
  const fixDrift = async () => {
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

  return (
    <Modal open onClose={onClose} label={title}>
      <div className="role-panel skills-connect">
        <header className="rp-head">
          <LooksContext.Provider value={{ orgId, openLook: null }}>
            <LookAvatar look={info?.look ?? null} name={name} size={28} plain target={info?.isCos ? { kind: 'cos' } : { kind: 'department', id: roleId }} />
          </LooksContext.Provider>
          <h2>{title}</h2>
        </header>

        {!org?.skills || !role || !info ? (
          <p className="muted">{t('skills.loading')}</p>
        ) : (
          <>
            {closed && <p className="skills-plate attention" role="status">{t('skills.panel.closed')}</p>}
            {fileProblem && (
              <p className="skills-plate attention" role="alert">
                {t('skills.panel.problems', { text: t(`skills.fileProblem.${fileProblem}`) })}
              </p>
            )}
            {drift.length > 0 && (
              <div className="skills-plate attention rp-drift" role="status">
                <strong>{t('skills.panel.drift')}</strong>
                <span>{driftDetail(drift)}</span>
                <div className="row">
                  <Button disabled={busy === 'drift' || readOnly} onClick={() => void fixDrift()}>
                    {t('skills.panel.drift.fix')}
                  </Button>
                  <Button
                    onClick={() => void sendToCos(t('cos.msg.skillDrift', { department: codeSpan(name), agent: codeSpan(agent), detail: codeSpan(driftDetail(drift)) }), false)}
                  >
                    {t('skills.panel.drift.ask')}
                  </Button>
                </div>
              </div>
            )}

            {control.kind === 'cos' ? (
              <p className="muted rp-modenote">{t('skills.panel.mode.cos')}</p>
            ) : (
              <fieldset className="rp-mode" role="radiogroup" aria-label={t('skills.panel.mode', { name })}>
                <legend className="skills-h3">{t('skills.panel.mode', { name })}</legend>
                <div className="rp-option">
                  <label className="radio">
                    <input type="radio" name="role-mode" checked={mode === 'assigned-plus-on-demand'} disabled={control.kind !== 'choice' || readOnly || busy === 'mode'} onChange={() => void setMode('assigned-plus-on-demand')} />
                    <span className="radio-text">
                      <span>{t('skills.panel.mode.plus')}</span>
                      <span className="radio-hint">{t('skills.panel.mode.plus.hint', { name })}</span>
                    </span>
                  </label>
                  {control.kind === 'ask' && (
                    <Button className="rp-ask" onClick={() => void askForTool()}>
                      {t('skills.panel.mode.ask')}
                    </Button>
                  )}
                </div>
                <label className="radio">
                  <input type="radio" name="role-mode" checked={mode === 'only-assigned'} disabled={control.kind !== 'choice' || readOnly || busy === 'mode'} onChange={() => void setMode('only-assigned')} />
                  <span className="radio-text">
                    <span>{t('skills.panel.mode.only')}</span>
                    <span className="radio-hint">{t('skills.panel.mode.only.hint', { name })}</span>
                  </span>
                </label>
                {control.kind === 'ask' && <p className="muted rp-modenote">{t('skills.panel.mode.askNote', { name })}</p>}
                {control.kind === 'own' && <p className="muted rp-modenote">{t('skills.panel.mode.own')}</p>}
              </fieldset>
            )}

            <section aria-labelledby="rp-assigned">
              <div className="skills-section-head">
                <h3 id="rp-assigned" className="skills-h3">{t('skills.panel.list')}</h3>
                <span className="muted rp-count" data-full={full || undefined}>{t('skills.panel.countOf', { count, max: MAX_SKILLS_PER_ROLE })}</span>
              </div>
              {count === 0 ? (
                <p className="muted rp-empty">{emptyText(name, control.kind === 'cos' ? 'assigned-plus-on-demand' : mode)}</p>
              ) : (
                <ul className="rp-list" aria-labelledby="rp-assigned">
                  {role.skills.map((a) => (
                    <AssignedRow key={a.ref} a={a} busy={busy === `d|${a.ref}`} closed={readOnly} onDisconnect={() => void disconnect(a)} />
                  ))}
                </ul>
              )}
              {count > 0 && <p className="muted rp-total">{t('skills.panel.total', { count: formatNumber(role.tokenEstimate), name })}</p>}
              {isHeavy(role) && <p className="rp-heavy">{t('skills.panel.heavy', { name })}</p>}
            </section>

            <section aria-labelledby="rp-add">
              <h3 id="rp-add" className="skills-h3">{t('skills.panel.add')}</h3>
              <input className="input" type="search" aria-label={t('skills.panel.add.search')} placeholder={t('skills.panel.add.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
              {clash && (
                <div className="skills-plate attention" role="alert">
                  <p>{t('skills.clash.text', { name: clash.name, suggested: clash.suggested })}</p>
                  <input className="input" aria-label={t('skills.clash.name')} value={clash.value} onChange={(e) => setClash({ ...clash, value: e.target.value, error: undefined })} />
                  {clash.error && <p className="error-text">{clash.error}</p>}
                  <div className="row end">
                    <Button disabled={!!busy} onClick={() => void resolveClash(true)}>{t('skills.clash.use')}</Button>
                    <Button disabled={!!busy} onClick={() => void resolveClash(false)}>{t('skills.clash.copy', { name: clash.value.trim() || clash.suggested })}</Button>
                  </div>
                </div>
              )}
              {large && (
                <div className="skills-plate attention" role="alert">
                  <p>{t('skills.large.ask', { size: sizeText(large.item.skill.sizeBytes) })}</p>
                  <div className="row end">
                    <Button onClick={() => setLarge(null)}>{t('skills.cancel')}</Button>
                    <Button disabled={!!busy} onClick={() => void connect(large, { confirmLarge: true })}>{t('skills.apply.continue')}</Button>
                  </div>
                </div>
              )}
              {candidates.length === 0 ? (
                <p className="muted rp-empty">{query.trim() ? t('skills.empty.noMatch') : t('skills.panel.add.none')}</p>
              ) : (
                <ul className="rp-list rp-candidates" aria-labelledby="rp-add">
                  {candidates.map((c) => (
                    <li key={c.item.key} className="rp-row">
                      <div className="rp-main">
                        <div className="rp-line">
                          <span className="rp-name">{c.item.skill.name}</span>
                          <Chip label={c.item.source.label} className="source" />
                          {c.suggestion && <span className="skills-note outline">{c.suggestion}</span>}
                        </div>
                        {c.blocked ? (
                          <span className="rp-reason">{t('skills.err.blocked')}</span>
                        ) : c.problem ? (
                          <span className="rp-reason">{t('skills.err.problems')}</span>
                        ) : (
                          <span className="rp-tokens muted">{c.item.skill.description}</span>
                        )}
                      </div>
                      {c.blocked ? (
                        <Button onClick={() => onOpenSkill(c.item.key, { check: true })}>{t('skills.checkFirst')}</Button>
                      ) : c.problem ? (
                        <Button onClick={() => onOpenSkill(c.item.key)}>{t('skills.panel.seeProblem')}</Button>
                      ) : full ? (
                        <span className="muted rp-full">{t('skills.panel.full')}</span>
                      ) : null}
                      {!c.blocked && !c.problem && (
                        <Button aria-label={t('skills.panel.connect', { skill: c.item.skill.name, name })} disabled={full || readOnly || busy === `c|${c.item.key}`} loading={busy === `c|${c.item.key}`} loadingLabel={t('skills.panel.connecting')} onClick={() => void connect(c)}>
                          {t('skills.suggest.connect')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {error && <p className="error-text" role="alert">{error}</p>}
            <p className="muted skills-connect-note">{t('skills.panel.note')}</p>
            <div className="row end">
              <Button onClick={onClose}>{t('skills.panel.close')}</Button>
            </div>
          </>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {announce}
        </div>
      </div>
    </Modal>
  );
}
