import { useEffect, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  Icon,
  IconButton,
  LoadingView,
  MarkdownBody,
  SkillCheck,
  SkillContent,
  SkillDetail as DsSkillDetail,
  SkillFacts,
  SkillFiles,
  SkillSection,
  SkillSuggestions,
  type FileTreeNode,
} from '@ceo-of-agents/design-system';
import type { SkillDetail as SkillDetailData, SkillFileRead } from '../../shared/skills-api';
import { CLAUDE_AI_SKILLS_URL } from '../../shared/skills';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { isWindows } from '../platform';
import { Markdown } from '../Markdown';
import { safeHref } from '../markdown-safety';
import { Tooltip } from '../ui/Tooltip';
import { SkillEditor } from './SkillEditor';
import { CopyIntoOrgDialog } from './CopyIntoOrgDialog';
import { OrgTile, RoleAvatar, skillChips } from './parts';
import {
  blocksConnect,
  canRunCheck,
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
  stampText,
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
import { SignInNotice } from '../SignInNotice';

export const CHECK_SECTION_ID = 'skill-check';

export interface DetailProps {
  item: SkillItem;
  data: SkillsData;
  /** Scroll to the Check section on opening ("Check first"). */
  focusCheck: boolean;
  onBack(): void;
  onConnect(item: SkillItem): void;
  onNotify: Notify;
  /** The editor is open (the view's top strip then reads "Back to the skill"). */
  editing: boolean;
  onEditingChange(editing: boolean): void;
  /** The editor puts its "leave" here: the top strip calls it, and it asks first when there are unsaved edits. */
  leaveEditorRef: MutableRefObject<(() => void) | null>;
}

const cosNameOf = (org: OrgData | undefined): string => org?.chart?.cos.displayName || t('cos.role');

export function SkillDetail({ item, data, focusCheck, onBack, onConnect, onNotify, editing, onEditingChange, leaveEditorRef }: DetailProps) {
  const { orgs } = data;
  const [detail, setDetail] = useState<SkillDetailData | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const checkRef = useRef<HTMLDivElement>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  /** The check found no sign-in: its reason is said with the button. */
  const [checkSignedOut, setCheckSignedOut] = useState(false);
  const [allowOpen, setAllowOpen] = useState(false);
  const [confirmPending, setConfirmPending] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [required, setRequired] = useState<string[] | null>(null);

  // Leaving the detail (back to the list, or the skill is gone) ends the edit state of the view's strip.
  useEffect(() => () => onEditingChange(false), [onEditingChange]);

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
    setCheckSignedOut(false);
    try {
      const r = await api().runSkillCheck(item.source.id, item.folder);
      if (r.ok) onNotify(t(r.record.status === 'passed' ? 'skills.check.done.passed' : 'skills.check.done.failed'));
      else if (r.reason === 'notSignedIn') setCheckSignedOut(true);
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
        onNotify(r.reason === 'clash' || r.reason === 'large' ? t('skills.suggest.useDialog', { connect: t('skills.connect') }) : reasonText(r.reason));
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
  const rec = skill.check.record;
  const runnable = canRunCheck(item);
  const showCheck = connectable && (skill.check.reasons.length > 0 || !!item.copy?.check);
  const runPrimary = skill.check.status === 'needed' || skill.check.status === 'changed';

  const editable = ['org', 'org-draft', 'personal-pending'].includes(item.source.kind);
  if (editing) {
    return (
      <SkillEditor
        item={item}
        onNotify={onNotify}
        leaveRef={leaveEditorRef}
        onClose={() => onEditingChange(false)}
        onSaved={() => {
          data.reloadSource(item.source.id);
          if (item.source.orgId) data.reloadOrg(item.source.orgId);
        }}
      />
    );
  }

  // One filled button per state: Connect when clean, "Add to this org" for a draft; a blocked skill steps Connect down to "Check first" and Run check is the one.
  const connectPrimary = connectable && !blocked;
  const checkByLine = (by: string, date: string) => t(by === 'user' ? 'skills.check.by.user' : 'skills.check.by.app', { date: date.slice(0, 10) });
  const markers = forkMarkers(item.copy?.fork);
  const problemAction = problems.length > 0 && item.source.kind === 'personal' ? { label: t('skills.problems.fixAccount'), run: openAccount } : problems.length > 0 && item.source.orgId ? { label: t('skills.problems.askFix'), run: () => void sendToCos(item.source.orgId!, t('cos.msg.skillFix', { skill: `\`${item.folder}\``, skills: t('sidebar.skills') })) } : null;

  return (
    <>
      <DsSkillDetail
        title={skill.name}
        chips={skillChips(item)}
        description={skill.description}
        actions={
          <>
            {editable && (
              <Button disabled={org?.skills?.closed === true} onClick={() => onEditingChange(true)}>
                {t('skills.edit')}
              </Button>
            )}
            {connectable && !blocked && (
              <Button variant={connectPrimary ? 'primary' : 'quiet'} onClick={() => onConnect(item)} disabled={problems.length > 0}>
                {t('skills.connect')}
              </Button>
            )}
            {connectable && blocked && (
              <Tooltip label={t('skills.connect.blocked')} placement="top">
                <span className="skills-blocked" tabIndex={0}>
                  <Button variant="quiet" disabled aria-label={t('skills.connect.blockedLabel', { name: skill.name })}>
                    {t('skills.connect')}
                  </Button>
                </span>
              </Tooltip>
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
              <Button leadingIcon={<Icon name="external-link" size={16} />} onClick={openAccount}>
                {t('skills.account.open')}
              </Button>
            )}
          </>
        }
      >
        {item.source.kind === 'plugin' && !!item.source.pluginId && (
          <p className="skills-note-line">
            {pluginRequired ? `${t('skills.plugin.required')} ` : ''}
            {t('skills.plugin.note')}
          </p>
        )}

        {(problems.length > 0 || item.copy?.fork?.needsPluginFiles) && (
          <Banner tone="warning" heading={t('skills.problems')} actionLabel={problemAction?.label} onAction={problemAction?.run}>
            <ul>
              {problems.map((p) => (
                <li key={p}>{t(`skills.problem.${p}`)}</li>
              ))}
              {item.copy?.fork?.needsPluginFiles && <li>{t('skills.problem.pluginFiles')}</li>}
            </ul>
          </Banner>
        )}

        <SkillSection title={t('skills.section.when')}>
          <p>{whenText(skill)}</p>
        </SkillSection>

        {connectable && (
          <SkillSection title={t('skills.section.connected')}>
            {orgsWithCopies.length === 0 ? (
              <p>{t('skills.connected.none')}</p>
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
                              {item.source.kind !== 'org' && c.copyName && <span className="skills-note-line">{copyStateText(c.fork)}</span>}
                              <IconButton size="sm" label={t('skills.disconnect.label', { role: names.role, org: names.org })} disabled={busy === key || o.skills?.closed === true} onClick={() => void disconnect(c)}>
                                <Icon name="close" size={16} />
                              </IconButton>
                            </li>
                          );
                        })}
                        {unused.map((m) => (
                          <li key={`copy|${m.copy.name}`} className="skills-conn-role">
                            <span className="skills-conn-name skills-note-line">{t('skills.conn.unused', { name: m.copy.name })}</span>
                            <span className="skills-note-line">{copyStateText(m.copy.fork)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </SkillSection>
        )}

        {item.copy && (
          <SkillSection title={t('skills.section.origin')}>
            <p title={item.copy.copied}>{t('skills.origin.copied', { origin: originLabel(item.copy.origin.ref), date: stampText(item.copy.copied) })}</p>
            {item.copy.origin.version && (
              <p className="skills-note-line" title={item.copy.origin.version}>
                {t('skills.origin.version', { version: stampText(item.copy.origin.version, true) })}
              </p>
            )}
            {markers.length === 0 && item.copy.fork?.originalAvailable !== false && <p>{t('skills.fork.same')}</p>}
            {item.copy.fork?.originalAvailable === false && <p className="skills-note-line">{t('skills.fork.unavailable')}</p>}
            {markers.length > 0 && (
              <ul>
                {markers.map((m) => (
                  <li key={m.kind}>{m.label}</li>
                ))}
              </ul>
            )}
          </SkillSection>
        )}

        {suggestions.length > 0 && (
          <SkillSection title={t('skills.section.suggested')}>
            <SkillSuggestions
              label={t('skills.section.suggested')}
              suggestions={suggestions.map((s) => {
                const names = roleName(orgs, s.orgId, s.roleId);
                const o = orgs.find((x) => x.id === s.orgId);
                const role = o ? rolesOf(o).find((r) => r.roleId === s.roleId) : undefined;
                return {
                  id: `${s.orgId}|${s.roleId}`,
                  avatar: role ? <RoleAvatar role={role} /> : undefined,
                  title: t('skills.roleIn', { role: names.role, org: names.org }),
                  reason: s.reason,
                  actionLabel: t('skills.suggest.connect'),
                  actionAriaLabel: blocked ? t('skills.connect.blockedLabel', { name: skill.name }) : t('skills.suggest.connectLabel', { role: names.role, org: names.org }),
                  onAction: () => void connectSuggestion(s.orgId, s.roleId),
                  busy: busy === `sug|${s.orgId}|${s.roleId}`,
                  disabled: blocked || busy !== null,
                };
              })}
            />
          </SkillSection>
        )}

        {showCheck && (
          <div id={CHECK_SECTION_ID} ref={checkRef} tabIndex={-1} className="skills-check-anchor">
            <SkillSection title={t('skills.section.check')}>
              {!rec && !item.copy?.check && (
                <>
                  <p>{t('skills.check.why')}</p>
                  <ul>
                    {checkReasonTexts(skill.check.reasons).map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </>
              )}
              {runnable ? (
                <SkillCheck
                  runningText={running ? `${t('skills.check.running')}. ${t('skills.check.runningNote')}` : undefined}
                  foundHeading={rec?.summary ? t('skills.check.summary') : undefined}
                  found={rec?.summary}
                  findingsHeading={t('skills.check.findings')}
                  findings={rec?.findings}
                  reads={rec ? checkByLine(rec.by, rec.date) : item.copy?.check ? checkByLine(item.copy.check.by, item.copy.check.date) : t('skills.check.reads')}
                  runLabel={runPrimary ? t('skills.check.run') : t('skills.check.runAgain')}
                  running={running}
                  primary={blocked}
                  onRun={() => !busy && void runCheck()}
                  allowLabel={skill.check.status === 'failed' && !running ? t('skills.check.allow') : undefined}
                  onAllow={() => setAllowOpen(true)}
                  error={checkError ?? undefined}
                />
              ) : (
                <>
                  {running && <p role="status">{`${t('skills.check.running')}. ${t('skills.check.runningNote')}`}</p>}
                  {rec?.summary && (
                    <>
                      <h3>{t('skills.check.summary')}</h3>
                      <p>{rec.summary}</p>
                    </>
                  )}
                  {rec?.findings && rec.findings.length > 0 && (
                    <>
                      <h3>{t('skills.check.findings')}</h3>
                      <ul>
                        {rec.findings.map((f, i) => (
                          <li key={`${i}|${f}`}>{f}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p className="skills-note-line">{rec ? checkByLine(rec.by, rec.date) : item.copy?.check ? checkByLine(item.copy.check.by, item.copy.check.date) : t('skills.check.reads')}</p>
                  {checkError && <p role="alert">{checkError}</p>}
                </>
              )}
              {checkSignedOut && (
                <SignInNotice
                  covers
                  text={t('skills.check.error', { reason: checkErrorText('notSignedIn') })}
                  onSignedIn={() => {
                    setCheckSignedOut(false);
                    data.reload();
                  }}
                />
              )}
            </SkillSection>
          </div>
        )}

        {needs.length > 0 && (
          <SkillSection title={t('skills.section.tools')}>
            {needs.map((n) => {
              const names = roleName(orgs, n.orgId, n.roleId);
              const o = orgs.find((x) => x.id === n.orgId);
              const role = o ? rolesOf(o).find((r) => r.roleId === n.roleId) : undefined;
              const ask =
                role && !role.isCos
                  ? () => void sendToCos(n.orgId, t('cos.msg.skillTools', { skill: `\`${item.folder}\``, tools: `\`${n.tools.join(', ')}\``, department: `\`${names.role}\``, agent: `\`${role.agent ?? role.roleId}\`` }))
                  : undefined;
              return (
                <Banner key={`${n.orgId}|${n.roleId}`} tone="warning" actionLabel={ask ? t('skills.tools.ask') : undefined} onAction={ask}>
                  {t('skills.tools.needs', { tools: n.tools.join(', '), role: names.role, org: names.org })}
                </Banner>
              );
            })}
          </SkillSection>
        )}

        <Content detail={detail} />
        <Files item={item} />

        <SkillSection title={t('skills.section.about')}>
          <SkillFacts
            label={t('skills.section.about')}
            facts={[
              { id: 'location', label: t('skills.about.location'), value: item.source.kind === 'personal' ? t('skills.about.account') : item.source.root ? `${item.source.root}/${item.folder}` : t('skills.about.account'), code: item.source.kind !== 'personal' && !!item.source.root },
              ...(skill.updatedAt ? [{ id: 'updated', label: t('skills.about.updated'), value: stampText(skill.updatedAt) }] : []),
              { id: 'size', label: t('skills.about.size'), value: sizeText(skill.sizeBytes) },
              { id: 'tokens', label: t('skills.about.tokensLabel'), value: tokensText(skill.tokenEstimate) },
              ...(skill.hash ? [{ id: 'fingerprint', label: t('skills.about.fingerprint'), value: shortFingerprint(skill.hash), code: true }] : []),
            ]}
          />
        </SkillSection>
      </DsSkillDetail>

      {copyOpen && <CopyIntoOrgDialog item={item} data={data} onClose={() => setCopyOpen(false)} onNotify={onNotify} />}

      <Dialog
        open={allowOpen}
        onClose={() => setAllowOpen(false)}
        role="alertdialog"
        title={t('skills.check.allow.title')}
        actions={
          <>
            <Button variant="quiet" onClick={() => setAllowOpen(false)}>
              {t('skills.cancel')}
            </Button>
            <Button variant="primary" loading={busy === 'allow'} onClick={() => void allowAnyway()}>
              {t('skills.check.allow.yes')}
            </Button>
          </>
        }
      >
        <p>{t('skills.check.allow.text')}</p>
      </Dialog>

      <ConfirmDialog
        open={confirmPending}
        variant="destructive"
        title={t('skills.pending.confirm', { skill: skill.name })}
        confirmLabel={t('skills.pending.confirm.yes')}
        cancelLabel={t('skills.cancel')}
        busy={busy === 'deletePending'}
        onConfirm={() => void deletePending()}
        onCancel={() => setConfirmPending(false)}
      >
        <p>{t('skills.pending.confirm.note')}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDelete}
        variant="destructive"
        title={t('skills.draft.confirm', { skill: skill.name })}
        confirmLabel={t('skills.draft.confirm.yes')}
        cancelLabel={t('skills.cancel')}
        busy={busy === 'delete'}
        onConfirm={() => void deleteDraft()}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>{t('skills.draft.confirm.note')}</p>
      </ConfirmDialog>
    </>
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
    <SkillSection title={t('skills.section.content')}>
      {detail === undefined && <LoadingView layout="rows" label={t('loading')} count={2} />}
      {detail === null && <p className="skills-note-line">{t('skills.content.unavailable', { action: t(isWindows() ? 'skills.reveal.win' : 'skills.reveal.mac') })}</p>}
      {detail && (
        <SkillContent
          toggleLabel={t('skills.content.asText')}
          asText={asText}
          onToggle={() => setAsText((v) => !v)}
          headerLabel={t('skills.content.frontmatter')}
          header={detail.frontmatter.map((f) => ({ id: f.key, label: f.key, value: f.value }))}
          note={detail.bodyTruncated ? t('skills.content.truncated') : undefined}
        >
          {asText ? detail.body : <MarkdownBody className="skills-md" onClickCapture={onClickCapture}><Markdown text={detail.body} /></MarkdownBody>}
        </SkillContent>
      )}
      <Dialog
        open={link !== null}
        onClose={() => setLink(null)}
        title={t('skills.link.title')}
        actions={
          <>
            <Button variant="quiet" onClick={() => setLink(null)}>
              {t('skills.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (link) void api().openExternal(link);
                setLink(null);
              }}
            >
              {t('skills.link.open')}
            </Button>
          </>
        }
      >
        <p className="skills-link-url">{link}</p>
      </Dialog>
    </SkillSection>
  );
}

// ---- Files --------------------------------------------------------------------------------------------------------

function treeNodes(nodes: FileNode[], selected: string | null, open: Record<string, boolean>): FileTreeNode[] {
  return nodes.map((n) => ({
    id: n.path,
    name: n.name,
    folder: n.dir,
    open: n.dir ? open[n.path] !== false : undefined,
    selected: !n.dir && selected === n.path,
    script: !n.dir && !!n.file?.isScript,
    children: n.dir ? treeNodes(n.children, selected, open) : undefined,
  }));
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
    <SkillSection title={t('skills.section.files')}>
      {files.length === 0 ? (
        <p className="skills-note-line">{t('skills.files.none')}</p>
      ) : (
        <SkillFiles label={t('skills.section.files')} scriptLabel={t('skills.files.script')} nodes={treeNodes(tree, selected, open)} onToggle={(p) => setOpen({ ...open, [p]: open[p] === false })} onSelect={select}>
          {read === null && <p className="skills-note-line">{t('skills.files.pick')}</p>}
          {read === 'loading' && <p className="skills-note-line">{t('loading')}</p>}
          {read && read !== 'loading' && !read.ok && <p className="skills-note-line">{t('skills.files.unreadable')}</p>}
          {read && read !== 'loading' && read.ok && (
            <>
              <p className="skills-file-name">
                {read.path} <span className="skills-note-line">{sizeText(read.size)}</span>
              </p>
              {read.binary ? <p className="skills-note-line">{t('skills.files.binary', { type: read.path.includes('.') ? read.path.slice(read.path.lastIndexOf('.') + 1) : '?', size: sizeText(read.size) })}</p> : <pre className="skills-text" tabIndex={0}>{read.text}</pre>}
              {read.truncated && <p className="skills-note-line">{t('skills.files.tooLarge')}</p>}
            </>
          )}
        </SkillFiles>
      )}
    </SkillSection>
  );
}
