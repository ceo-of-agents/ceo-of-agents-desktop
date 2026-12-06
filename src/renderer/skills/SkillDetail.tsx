import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { SkillDetail as SkillDetailData, SkillFileRead } from '../../shared/skills-api';
import { CLAUDE_AI_SKILLS_URL } from '../../shared/skills';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { isWindows } from '../platform';
import { Markdown } from '../Markdown';
import { safeHref } from '../markdown-safety';
import { ChevronDown, ChevronRight, ExternalLink, FileCode, File as FileIcon, Folder, Hourglass, TriangleAlert, X } from '../icons';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Tooltip } from '../ui/Tooltip';
import { SkillEditor } from './SkillEditor';
import { CopyIntoOrgDialog } from './CopyIntoOrgDialog';
import { Chip, OrgTile, RoleAvatar, SkillChips } from './parts';
import {
  blocksConnect,
  canRunCheck,
  checkChip,
  checkErrorText,
  checkReasonTexts,
  copyStateText,
  fileTree,
  forkMarkers,
  isConnectable,
  originLabel,
  reasonText,
  reconnectSource,
  roleName,
  rolesOf,
  shortFingerprint,
  sizeText,
  suggestionsFor,
  toolNeeds,
  tokensText,
  whenText,
  type Connection,
  type FileNode,
  type Notify,
  type OrgData,
  type SkillItem,
} from './skills-logic';
import type { SkillsData } from './useSkillsData';

export const CHECK_SECTION_ID = 'skill-check';

export interface DetailProps {
  item: SkillItem;
  data: SkillsData;
  /** Scroll to the Check section on opening ("Check first"). */
  focusCheck: boolean;
  onBack(): void;
  onConnect(item: SkillItem): void;
  onNotify: Notify;
}

const cosNameOf = (org: OrgData | undefined): string => org?.chart?.cos.displayName || t('cos.role');

export function SkillDetail({ item, data, focusCheck, onBack, onConnect, onNotify }: DetailProps) {
  const { orgs } = data;
  const [detail, setDetail] = useState<SkillDetailData | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const checkRef = useRef<HTMLHeadingElement>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [allowOpen, setAllowOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmPending, setConfirmPending] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [required, setRequired] = useState<string[] | null>(null);

  useEffect(() => {
    let live = true;
    setDetail(undefined);
    api()
      .getSkill(item.source.id, item.folder)
      .then((d) => live && setDetail(d))
      .catch(() => live && setDetail(null));
    return () => {
      live = false;
    };
  }, [item.source.id, item.folder, item.skill.hash]);

  useEffect(() => {
    if (focusCheck) {
      checkRef.current?.scrollIntoView?.({ block: 'start' });
      checkRef.current?.focus();
    }
  }, [focusCheck, detail]);

  useEffect(() => {
    if (item.source.kind !== 'plugin') return;
    let live = true;
    setRequired(null);
    api()
      .getRequiredPlugins()
      .then((ids) => live && setRequired(Array.isArray(ids) ? ids : []))
      .catch(() => live && setRequired([]));
    return () => {
      live = false;
    };
  }, [item.source.kind, item.source.id]);

  const skill = item.skill;
  const connectable = isConnectable(item.source);
  const blocked = connectable && blocksConnect(item);
  const org = item.source.orgId ? orgs.find((o) => o.id === item.source.orgId) : undefined;
  const isDraft = item.source.kind === 'org-draft';
  const problems = skill.problems;
  const openAccount = () => void api().openExternal(CLAUDE_AI_SKILLS_URL);

  const sendToCos = (orgId: string, text: string) =>
    api()
      .send(orgId, 'cos', text)
      .then(() => onNotify(t('settings.connectors.sent', { cosName: cosNameOf(orgs.find((o) => o.id === orgId)) })))
      .catch((e: unknown) => onNotify(t('settings.connectors.sendFailed', { reason: ipcReason(e) })));

  const addToOrg = async () => {
    if (!item.source.orgId) return;
    setBusy('add');
    try {
      const r = await api().addDraftToOrg(item.source.orgId, item.folder);
      if (r.ok) {
        onNotify(t('skills.draft.added', { skill: skill.name, org: org?.name ?? '' }));
        onBack();
      } else onNotify(reasonText(r.reason));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };
  const deleteDraft = async () => {
    if (!item.source.orgId) return;
    setBusy('delete');
    try {
      const r = await api().deleteDraftFromOrg(item.source.orgId, item.folder);
      setConfirmDelete(false);
      if (r.ok) {
        onNotify(t('skills.draft.deleted', { skill: skill.name, org: org?.name ?? '' }));
        onBack();
      } else onNotify(reasonText(r.reason));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  const deletePending = async () => {
    setBusy('deletePending');
    try {
      const r = await api().deletePendingSkill(item.folder);
      setConfirmPending(false);
      if (r.ok) {
        onNotify(t('skills.pending.deleted', { skill: skill.name }));
        data.reload();
        onBack();
      } else onNotify(reasonText(r.reason));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  const reveal = async () => {
    setBusy('reveal');
    try {
      const r = await api().revealSkill(item.source.id, item.folder);
      if (!r.ok) onNotify(reasonText(r.reason));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  const pluginOn = item.source.pluginEnabled !== false;
  const pluginName = skill.provenance?.plugin ?? item.source.pluginId ?? '';
  const pluginRequired = !!item.source.pluginId && !!required?.includes(item.source.pluginId);
  const togglePlugin = async () => {
    if (!item.source.pluginId) return;
    setBusy('plugin');
    try {
      const r = await api().setPluginEnabled(item.source.pluginId, !pluginOn);
      if (r.ok) {
        onNotify(t(r.enabled ? 'skills.plugin.turnedOn' : 'skills.plugin.turnedOff', { plugin: pluginName }));
        data.reload();
      } else onNotify(reasonText(r.reason));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  // "Turn off in this org": the app writes nothing; the org's chief of staff does it. An org skill belongs to one org; a plugin skill is offered for each org that has it assigned.
  const turnOffOrgs: OrgData[] =
    item.source.kind === 'org' && org
      ? [org]
      : item.source.kind === 'plugin'
        ? orgs.filter((o) => item.connections.some((c) => c.orgId === o.id && c.copyName === null))
        : [];
  const turnOffName = item.source.kind === 'plugin' ? `${pluginName}:${item.folder}` : item.folder;

  const disconnect = async (c: Connection) => {
    const names = roleName(orgs, c.orgId, c.roleId);
    setBusy(`disc|${c.orgId}|${c.roleId}|${c.ref}`);
    try {
      const r = await api().disconnectSkill({ orgId: c.orgId, roleId: c.roleId, ref: c.ref });
      if (!r.ok) {
        onNotify(reasonText(r.reason));
        return;
      }
      const draft = r.movedToDraft;
      const text = draft ? t('skills.undo.draft', { org: names.org, skill: skill.name }) : t('skills.undo.disconnected', { skill: skill.name, role: names.role, org: names.org });
      onNotify(text, {
        label: t('skills.undo'),
        run: () => {
          void (async () => {
            if (draft) await api().addDraftToOrg(c.orgId, draft);
            const src = reconnectSource(c.orgId, { ref: c.ref, kind: c.copyName ? 'org' : 'plugin' }, data.items);
            if (src) await api().connectSkill({ orgId: c.orgId, roleId: c.roleId, sourceId: src.sourceId, name: src.name });
          })().catch(() => undefined);
        },
      });
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  // ---- the check (the app reads a copy of the skill with the user's account; it is never run) ----
  const runCheck = async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const r = await api().runSkillCheck(item.source.id, item.folder);
      if (r.ok) onNotify(t(r.record.status === 'passed' ? 'skills.check.done.passed' : 'skills.check.done.failed'));
      else setCheckError(t('skills.check.error', { reason: checkErrorText(r.reason) }));
      data.reloadSource(item.source.id);
    } catch (e) {
      setCheckError(t('skills.check.error', { reason: ipcReason(e) }));
    } finally {
      setChecking(false);
    }
  };
  const allowAnyway = async () => {
    setBusy('allow');
    try {
      const r = await api().allowSkillAnyway(item.source.id, item.folder);
      setAllowOpen(false);
      if (r.ok) {
        onNotify(t('skills.check.done.allowed'));
        data.reloadSource(item.source.id);
      } else onNotify(t('skills.check.error', { reason: checkErrorText(r.reason) }));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  const connectSuggestion = async (orgId: string, roleId: string) => {
    const names = roleName(orgs, orgId, roleId);
    setBusy(`sug|${orgId}|${roleId}`);
    try {
      const r = await api().connectSkill({ orgId, roleId, sourceId: item.source.id, name: item.folder });
      if (!r.ok) {
        onNotify(r.reason === 'clash' || r.reason === 'large' ? t('skills.suggest.useDialog') : reasonText(r.reason));
        return;
      }
      onNotify(t('skills.connected.toast', { skill: skill.name, role: names.role, org: names.org }), {
        label: t('skills.undo'),
        run: () => void api().disconnectSkill({ orgId, roleId, ref: r.ref }).catch(() => undefined),
      });
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setBusy(null);
    }
  };

  // ---- connections, grouped by org ----
  const orgsWithCopies = orgs.filter((o) => item.connections.some((c) => c.orgId === o.id) || item.madeCopies.some((m) => m.orgId === o.id));
  const suggestions = connectable && !isDraft ? suggestionsFor(item, orgs) : [];
  const needs = toolNeeds(item);
  const running = checking || skill.check.status === 'running';
  const chip = checkChip(running ? { ...item, skill: { ...skill, check: { ...skill.check, status: 'running' } } } : item);
  const rec = skill.check.record;
  const runnable = canRunCheck(item);
  const showCheck = connectable && (skill.check.reasons.length > 0 || !!item.copy?.check);

  const editable = ['org', 'org-draft', 'personal-pending'].includes(item.source.kind);
  if (editing) {
    return (
      <SkillEditor
        item={item}
        onNotify={onNotify}
        onClose={() => setEditing(false)}
        onSaved={() => {
          data.reloadSource(item.source.id);
          if (item.source.orgId) data.reloadOrg(item.source.orgId);
        }}
      />
    );
  }

  return (
    <article className="skills-detail" aria-labelledby="skill-title">
      <header className="skills-detail-head">
        <h1 id="skill-title">{skill.name}</h1>
        <SkillChips item={item} />
        <p className="skills-detail-desc">{skill.description}</p>
        <div className="skills-actions">
          {editable && (
            <Button disabled={org?.skills?.closed === true} onClick={() => setEditing(true)}>
              {t('skills.edit')}
            </Button>
          )}
          {connectable && (
            <Button variant="primary" onClick={() => (blocked ? checkRef.current?.scrollIntoView?.({ block: 'start' }) : onConnect(item))} disabled={problems.length > 0}>
              {blocked ? t('skills.checkFirst') : t('skills.connect')}
            </Button>
          )}
          {isDraft && (
            <>
              <Button variant="primary" loading={busy === 'add'} disabled={busy !== null} onClick={() => void addToOrg()}>
                {t('skills.draft.add')}
              </Button>
              <Button disabled={busy !== null} onClick={() => setConfirmDelete(true)}>
                {t('skills.draft.delete')}
              </Button>
            </>
          )}
          {item.source.kind === 'personal-pending' && (
            <Button disabled={busy !== null} onClick={() => setConfirmPending(true)}>
              {t('skills.pending.delete')}
            </Button>
          )}
          {(item.source.kind === 'computer' || item.source.kind === 'org' || item.source.kind === 'org-draft') && (
            <Button disabled={busy !== null} onClick={() => void reveal()}>
              {t(isWindows() ? 'skills.reveal.win' : 'skills.reveal.mac')}
            </Button>
          )}
          {item.source.kind === 'plugin' && !!item.source.pluginId && (
            <>
              <Button disabled={busy !== null || pluginRequired || (pluginOn && required === null)} loading={busy === 'plugin'} onClick={() => void togglePlugin()}>
                {t(pluginOn ? 'skills.plugin.off' : 'skills.plugin.on')}
              </Button>
              <Button disabled={busy !== null} onClick={() => setCopyOpen(true)}>
                {t('skills.copyInto')}
              </Button>
            </>
          )}
          {turnOffOrgs.map((o) => (
            <Button key={o.id} aria-label={turnOffOrgs.length > 1 ? t('skills.turnOff.label', { skill: skill.name, org: o.name }) : undefined} disabled={o.skills?.closed === true} onClick={() => void sendToCos(o.id, t('cos.msg.skillOff', { skill: `\`${turnOffName}\`` }))}>
              {t('skills.turnOff')}
            </Button>
          ))}
          {(item.source.kind === 'personal' || item.source.kind === 'personal-pending') && (
            <Button icon={<ExternalLink size={14} />} onClick={openAccount}>
              {t('skills.account.open')}
            </Button>
          )}
        </div>
        {item.source.kind === 'plugin' && !!item.source.pluginId && (
          <p className="muted">
            {pluginRequired ? `${t('skills.plugin.required')} ` : ''}
            {t('skills.plugin.note')}
          </p>
        )}
      </header>

      {(problems.length > 0 || item.copy?.fork?.needsPluginFiles) && (
        <section className="skills-plate attention" aria-labelledby="skill-problems">
          <h2 id="skill-problems" className="skills-h2">
            <TriangleAlert size={14} /> {t('skills.problems')}
          </h2>
          <ul>
            {problems.map((p) => (
              <li key={p}>{t(`skills.problem.${p}`)}</li>
            ))}
            {item.copy?.fork?.needsPluginFiles && <li>{t('skills.problem.pluginFiles')}</li>}
          </ul>
          {problems.length > 0 && item.source.kind === 'personal' && (
            <Button onClick={openAccount}>{t('skills.problems.fixAccount')}</Button>
          )}
          {problems.length > 0 && item.source.orgId && (
            <Button onClick={() => void sendToCos(item.source.orgId!, t('cos.msg.skillFix', { skill: `\`${item.folder}\`` }))}>{t('skills.problems.askFix')}</Button>
          )}
        </section>
      )}

      <section aria-labelledby="skill-when">
        <h2 id="skill-when" className="skills-h2">
          {t('skills.section.when')}
        </h2>
        <p>{whenText(skill)}</p>
      </section>

      {connectable && (
        <section aria-labelledby="skill-connected">
          <h2 id="skill-connected" className="skills-h2">
            {t('skills.section.connected')}
          </h2>
          {orgsWithCopies.length === 0 ? (
            <p className="muted">{t('skills.connected.none')}</p>
          ) : (
            <div className="skills-conn">
              {orgsWithCopies.map((o) => {
                const conns = item.connections.filter((c) => c.orgId === o.id);
                const unused = item.madeCopies.filter((m) => m.orgId === o.id && !conns.some((c) => c.copyName === m.copy.name));
                return (
                  <div key={o.id} className="skills-conn-org" role="group" aria-label={o.name}>
                    <div className="skills-conn-head">
                      <OrgTile org={o} />
                      <span>{o.name}</span>
                    </div>
                    <ul className="skills-conn-roles">
                      {conns.map((c) => {
                        const role = rolesOf(o).find((r) => r.roleId === c.roleId);
                        const names = roleName(orgs, c.orgId, c.roleId);
                        const key = `disc|${c.orgId}|${c.roleId}|${c.ref}`;
                        return (
                          <li key={`${c.roleId}|${c.ref}`} className="skills-conn-role">
                            {role && <RoleAvatar role={role} />}
                            <span className="skills-conn-name">{names.role}</span>
                            {item.source.kind !== 'org' && c.copyName && <span className="muted">{copyStateText(c.fork)}</span>}
                            <Tooltip label={t('skills.disconnect.label', { role: names.role, org: names.org })} placement="top">
                              <button type="button" className="icon-btn" aria-label={t('skills.disconnect.label', { role: names.role, org: names.org })} disabled={busy === key || o.skills?.closed === true} onClick={() => void disconnect(c)}>
                                <X />
                              </button>
                            </Tooltip>
                          </li>
                        );
                      })}
                      {unused.map((m) => (
                        <li key={`copy|${m.copy.name}`} className="skills-conn-role">
                          <span className="skills-conn-name muted">{t('skills.conn.unused', { name: m.copy.name })}</span>
                          <span className="muted">{copyStateText(m.copy.fork)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {item.copy && (
        <section aria-labelledby="skill-origin">
          <h2 id="skill-origin" className="skills-h2">
            {t('skills.section.origin')}
          </h2>
          <p>{t('skills.origin.copied', { origin: originLabel(item.copy.origin.ref), date: item.copy.copied })}</p>
          {item.copy.origin.version && <p className="muted">{t('skills.origin.version', { version: item.copy.origin.version })}</p>}
          <div className="skills-chips">
            {forkMarkers(item.copy.fork).length === 0 && item.copy.fork?.originalAvailable !== false && <span>{t('skills.fork.same')}</span>}
            {item.copy.fork?.originalAvailable === false && <span className="muted">{t('skills.fork.unavailable')}</span>}
          </div>
          {forkMarkers(item.copy.fork).length > 0 && (
            <ul className="skills-plain-list">
              {forkMarkers(item.copy.fork).map((m) => (
                <li key={m.kind}>{m.label}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {suggestions.length > 0 && (
        <section aria-labelledby="skill-suggested">
          <h2 id="skill-suggested" className="skills-h2">
            {t('skills.section.suggested')}
          </h2>
          <ul className="skills-suggest">
            {suggestions.map((s) => {
              const names = roleName(orgs, s.orgId, s.roleId);
              const o = orgs.find((x) => x.id === s.orgId);
              const role = o ? rolesOf(o).find((r) => r.roleId === s.roleId) : undefined;
              return (
                <li key={`${s.orgId}|${s.roleId}`} className="skills-suggest-row">
                  {role && <RoleAvatar role={role} />}
                  <span className="skills-suggest-text">
                    <span>{t('skills.roleIn', { role: names.role, org: names.org })}</span>
                    <span className="muted">{s.reason}</span>
                  </span>
                  {blocked ? (
                    <Button onClick={() => checkRef.current?.scrollIntoView?.({ block: 'start' })}>{t('skills.checkFirst')}</Button>
                  ) : (
                    <Button aria-label={t('skills.suggest.connectLabel', { role: names.role, org: names.org })} loading={busy === `sug|${s.orgId}|${s.roleId}`} disabled={busy !== null} onClick={() => void connectSuggestion(s.orgId, s.roleId)}>
                      {t('skills.suggest.connect')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {showCheck && (
        <section aria-labelledby={CHECK_SECTION_ID}>
          <h2 id={CHECK_SECTION_ID} className="skills-h2" tabIndex={-1} ref={checkRef}>
            {t('skills.section.check')}
          </h2>
          {chip && <Chip tone={chip.tone} label={chip.label} />}
          {running && (
            <p className="skills-checking" role="status">
              <Hourglass size={14} /> {t('skills.check.running')}. {t('skills.check.runningNote')}
            </p>
          )}
          {rec ? (
            <div className="skills-check-record">
              <p className="muted">{t(rec.by === 'user' ? 'skills.check.by.user' : 'skills.check.by.app', { date: rec.date.slice(0, 10) })}</p>
              {rec.summary && (
                <>
                  <h3 className="skills-h3">{t('skills.check.summary')}</h3>
                  <p>{rec.summary}</p>
                </>
              )}
              {rec.findings && rec.findings.length > 0 && (
                <>
                  <h3 className="skills-h3">{t('skills.check.findings')}</h3>
                  <ul className="skills-plain-list">
                    {rec.findings.map((f, i) => (
                      <li key={`${i}|${f}`}>{f}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : item.copy?.check ? (
            <p className="muted">{t(item.copy.check.by === 'user' ? 'skills.check.by.user' : 'skills.check.by.app', { date: item.copy.check.date.slice(0, 10) })}</p>
          ) : (
            <>
              <p>{t('skills.check.why')}</p>
              <ul className="skills-plain-list">
                {checkReasonTexts(skill.check.reasons).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="muted">{t('skills.check.reads')}</p>
            </>
          )}
          {checkError && (
            <div className="skills-plate attention" role="alert">
              {checkError}
            </div>
          )}
          {runnable && (
            <div className="skills-actions">
              <Button variant={skill.check.status === 'needed' || skill.check.status === 'changed' ? 'primary' : 'secondary'} loading={running} loadingLabel={t('skills.check.running')} disabled={busy !== null} onClick={() => void runCheck()}>
                {skill.check.status === 'needed' || skill.check.status === 'changed' ? t('skills.check.run') : t('skills.check.runAgain')}
              </Button>
              {skill.check.status === 'failed' && !running && (
                <Button disabled={busy !== null} onClick={() => setAllowOpen(true)}>
                  {t('skills.check.allow')}
                </Button>
              )}
            </div>
          )}
          {allowOpen && (
            <Modal open onClose={() => setAllowOpen(false)} label={t('skills.check.allow.title')}>
              <h2>{t('skills.check.allow.title')}</h2>
              <p>{t('skills.check.allow.text')}</p>
              <div className="row end">
                <Button onClick={() => setAllowOpen(false)}>{t('skills.cancel')}</Button>
                <Button variant="primary" loading={busy === 'allow'} onClick={() => void allowAnyway()}>
                  {t('skills.check.allow.yes')}
                </Button>
              </div>
            </Modal>
          )}
        </section>
      )}

      {needs.length > 0 && (
        <section aria-labelledby="skill-tools">
          <h2 id="skill-tools" className="skills-h2">
            {t('skills.section.tools')}
          </h2>
          {needs.map((n) => {
            const names = roleName(orgs, n.orgId, n.roleId);
            const o = orgs.find((x) => x.id === n.orgId);
            const role = o ? rolesOf(o).find((r) => r.roleId === n.roleId) : undefined;
            return (
              <div key={`${n.orgId}|${n.roleId}`} className="skills-plate attention skills-tools">
                <span>
                  <TriangleAlert size={14} /> {t('skills.tools.needs', { tools: n.tools.join(', '), role: names.role, org: names.org })}
                </span>
                {role && !role.isCos && (
                  <Button
                    onClick={() =>
                      void sendToCos(
                        n.orgId,
                        t('cos.msg.skillTools', { skill: `\`${item.folder}\``, tools: `\`${n.tools.join(', ')}\``, department: `\`${names.role}\``, agent: `\`${role.agent ?? role.roleId}\`` }),
                      )
                    }
                  >
                    {t('skills.tools.ask')}
                  </Button>
                )}
              </div>
            );
          })}
        </section>
      )}

      <Content detail={detail} />
      <Files item={item} />

      <section aria-labelledby="skill-about">
        <h2 id="skill-about" className="skills-h2">
          {t('skills.section.about')}
        </h2>
        <dl className="skills-about">
          <dt>{t('skills.about.location')}</dt>
          <dd>{item.source.kind === 'personal' ? t('skills.about.account') : item.source.root ? `${item.source.root}/${item.folder}` : t('skills.about.account')}</dd>
          {skill.updatedAt && (
            <>
              <dt>{t('skills.about.updated')}</dt>
              <dd>{skill.updatedAt.slice(0, 10)}</dd>
            </>
          )}
          <dt>{t('skills.about.size')}</dt>
          <dd>{sizeText(skill.sizeBytes)}</dd>
          <dt>{t('skills.about.tokensLabel')}</dt>
          <dd>{tokensText(skill.tokenEstimate)}</dd>
          {skill.hash && (
            <>
              <dt>{t('skills.about.fingerprint')}</dt>
              <dd className="mono">{shortFingerprint(skill.hash)}</dd>
            </>
          )}
        </dl>
      </section>

      {copyOpen && <CopyIntoOrgDialog item={item} data={data} onClose={() => setCopyOpen(false)} onNotify={onNotify} />}

      <Modal open={confirmPending} onClose={() => setConfirmPending(false)} label={t('skills.pending.confirm', { skill: skill.name })} role="alertdialog">
        <h2>{t('skills.pending.confirm', { skill: skill.name })}</h2>
        <p className="muted">{t('skills.pending.confirm.note')}</p>
        <div className="row end">
          <Button onClick={() => setConfirmPending(false)}>{t('skills.cancel')}</Button>
          <Button variant="primary" loading={busy === 'deletePending'} onClick={() => void deletePending()}>
            {t('skills.pending.confirm.yes')}
          </Button>
        </div>
      </Modal>

      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} label={t('skills.draft.confirm', { skill: skill.name })} role="alertdialog">
        <h2>{t('skills.draft.confirm', { skill: skill.name })}</h2>
        <p className="muted">{t('skills.draft.confirm.note')}</p>
        <div className="row end">
          <Button onClick={() => setConfirmDelete(false)}>{t('skills.cancel')}</Button>
          <Button variant="primary" loading={busy === 'delete'} onClick={() => void deleteDraft()}>
            {t('skills.draft.confirm.yes')}
          </Button>
        </div>
      </Modal>
    </article>
  );
}

// ---- Content: frontmatter table, the body as markdown or as text --------------------------------------------------

function Content({ detail }: { detail: SkillDetailData | null | undefined }) {
  const [asText, setAsText] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  // Links in the content open in the browser after a confirm: the click is caught before the link's own handler.
  const onClickCapture = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    const href = safeHref(a.getAttribute('href'));
    if (href) setLink(href);
  };
  return (
    <section aria-labelledby="skill-content">
      <div className="skills-section-head">
        <h2 id="skill-content" className="skills-h2">
          {t('skills.section.content')}
        </h2>
        {detail && (
          <Button variant="quiet" aria-pressed={asText} onClick={() => setAsText((v) => !v)}>
            {t('skills.content.asText')}
          </Button>
        )}
      </div>
      {detail === undefined && <p className="muted">{t('loading')}</p>}
      {detail === null && <p className="muted">{t('skills.content.unavailable')}</p>}
      {detail && (
        <>
          {detail.frontmatter.length > 0 && (
            <dl className="skills-frontmatter" aria-label={t('skills.content.frontmatter')}>
              {detail.frontmatter.map((f) => (
                <div key={f.key} className="skills-fm-row">
                  <dt className="mono">{f.key}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {asText ? <pre className="skills-text">{detail.body}</pre> : <div className="skills-md" onClickCapture={onClickCapture}><Markdown text={detail.body} /></div>}
          {detail.bodyTruncated && <p className="muted">{t('skills.content.truncated')}</p>}
        </>
      )}
      <Modal open={link !== null} onClose={() => setLink(null)} label={t('skills.link.title')}>
        <h2>{t('skills.link.title')}</h2>
        <p className="skills-link-url">{link}</p>
        <div className="row end">
          <Button onClick={() => setLink(null)}>{t('skills.cancel')}</Button>
          <Button
            variant="primary"
            onClick={() => {
              if (link) void api().openExternal(link);
              setLink(null);
            }}
          >
            {t('skills.link.open')}
          </Button>
        </div>
      </Modal>
    </section>
  );
}

// ---- Files --------------------------------------------------------------------------------------------------------

function TreeNodes({ nodes, depth, selected, onSelect, open, onToggle }: { nodes: FileNode[]; depth: number; selected: string | null; onSelect(path: string): void; open: Record<string, boolean>; onToggle(path: string): void }) {
  return (
    <ul className="skills-files-list" role={depth === 0 ? 'tree' : 'group'} aria-label={depth === 0 ? t('skills.section.files') : undefined}>
      {nodes.map((n) => {
        const expanded = open[n.path] !== false;
        return (
          <li key={n.path} role="treeitem" aria-expanded={n.dir ? expanded : undefined} aria-selected={!n.dir ? selected === n.path : undefined}>
            {n.dir ? (
              <>
                <button type="button" className="skills-file dir" style={{ paddingInlineStart: `calc(var(--sp-3) + ${depth} * var(--sp-5))` }} onClick={() => onToggle(n.path)}>
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <Folder size={14} />
                  <span className="skills-ellipsis">{n.name}</span>
                </button>
                {expanded && <TreeNodes nodes={n.children} depth={depth + 1} selected={selected} onSelect={onSelect} open={open} onToggle={onToggle} />}
              </>
            ) : (
              <button type="button" className={`skills-file${selected === n.path ? ' selected' : ''}`} style={{ paddingInlineStart: `calc(var(--sp-3) + ${depth} * var(--sp-5))` }} onClick={() => onSelect(n.path)}>
                {n.file?.isScript ? <FileCode size={14} /> : <FileIcon size={14} />}
                <span className="skills-ellipsis">{n.name}</span>
                {n.file?.isScript && <Chip icon={null} label={t('skills.files.script')} className="script" />}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Files({ item }: { item: SkillItem }) {
  const files = item.skill.files;
  const tree = fileTree(files);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [read, setRead] = useState<SkillFileRead | 'loading' | null>(null);
  useEffect(() => {
    setSelected(null);
    setRead(null);
  }, [item.key]);
  const select = (path: string) => {
    setSelected(path);
    setRead('loading');
    api()
      .readSkillFile(item.source.id, item.folder, path)
      .then((r) => setRead(r))
      .catch(() => setRead({ ok: false, reason: 'unreadable' }));
  };
  return (
    <section aria-labelledby="skill-files">
      <h2 id="skill-files" className="skills-h2">
        {t('skills.section.files')}
      </h2>
      {files.length === 0 ? (
        <p className="muted">{t('skills.files.none')}</p>
      ) : (
        <div className="skills-files">
          <TreeNodes nodes={tree} depth={0} selected={selected} onSelect={select} open={open} onToggle={(p) => setOpen({ ...open, [p]: open[p] === false })} />
          <div className="skills-file-view" aria-live="polite">
            {read === null && <p className="muted">{t('skills.files.pick')}</p>}
            {read === 'loading' && <p className="muted">{t('loading')}</p>}
            {read && read !== 'loading' && !read.ok && <p className="muted">{t('skills.files.unreadable')}</p>}
            {read && read !== 'loading' && read.ok && (
              <>
                <p className="skills-file-name mono">
                  {read.path} <span className="muted">{sizeText(read.size)}</span>
                </p>
                {read.binary ? <p className="muted">{t('skills.files.binary', { type: read.path.includes('.') ? read.path.slice(read.path.lastIndexOf('.') + 1) : '?', size: sizeText(read.size) })}</p> : <pre className="skills-text" tabIndex={0}>{read.text}</pre>}
                {read.truncated && <p className="muted">{t('skills.files.tooLarge')}</p>}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
