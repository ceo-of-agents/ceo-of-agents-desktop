import { useEffect, useRef, useState } from 'react';
import type { ConnectorDepartment, ConnectorsInfo, LoadedConnector } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { ipcReason } from './logic';
import { cleanReason, connectorChips, grantMessage, offerable, REASON_MAX, removeMessage, sentNote, sourceLabel, statusLabel, type SectionProps } from './settings-logic';
import { stripMarkdown } from './markdown-safety';
import { ChevronRight } from './icons';
import { CLAUDE_AI_CONNECTORS_URL, looksLikeSecret, redactUrl, validateWebSpec } from '../shared/connector-spec';
import { CONNECTOR_CATALOG, isCatalogConnected } from '../shared/connector-catalog';
import type { ClaudeAiAddResult, ConnectorEditResult, ConnectorSpec, LocalConnector } from '../shared/types';
import { emptyConnectorForm, formToSpec, type ConnectorForm } from './connector-form';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';

/**
 * Connectors of one org: what each department is granted (org.yaml), the forbidden ones and what this hq offers, read only.
 * Granting or removing is a message to the chief of staff, who prepares a decision card; the app never writes a grant.
 * It also lists what the org's chats loaded (from the init message of their processes) and what is kept from starting.
 * It loads on open, on an org switch and when an `org-chart` event (org.yaml or an agent file changed) or a `connectors`
 * event (a chat reported another list) of its org arrives. Every value shown is React text: server names are untrusted.
 */
export function SettingsConnectors({ orgId, orgName, activeOrgId, cosName }: SectionProps) {
  const [info, setInfo] = useState<ConnectorsInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    let live = true;
    const load = () => {
      const mine = ++seq.current;
      api()
        .getConnectors(orgId)
        .then((r) => {
          if (live && mine === seq.current) {
            setInfo(r);
            setFailed(null);
          }
        })
        .catch((e: unknown) => live && mine === seq.current && setFailed(ipcReason(e)));
    };
    setInfo(null);
    setFailed(null);
    load();
    const off = api().onEvent((e) => {
      if ((e.type === 'org-chart' || e.type === 'connectors') && e.orgId === orgId) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [orgId]);

  return (
    <>
      <div className="settings-notes">
        <p className="setting-note muted">{t('settings.connectors.note.cards', { cosName })}</p>
        <p className="setting-note muted">{t('settings.connectors.note.scope')}</p>
      </div>
      {failed ? (
        <div className="settings-group">
          <p className="error-text">{t('settings.connectors.failed', { reason: failed })}</p>
        </div>
      ) : !info ? (
        <div className="settings-group">
          <p className="muted">{t('settings.connectors.loading')}</p>
        </div>
      ) : (
        <>
          {info.error && (
            <div className="settings-group">
              <p className="error-text">{t('settings.connectors.readError', { reason: info.error })}</p>
            </div>
          )}
          {info.session.mcpLocked && (
            <div className="settings-group">
              <p className="error-text" role="status">
                {t('settings.connectors.locked')}
              </p>
            </div>
          )}
          <CatalogSection orgId={orgId} local={info.local} loaded={info.session.loaded} />
          <LocalConnectors orgId={orgId} cosName={cosName} local={info.local} />
          <section className="settings-group" aria-labelledby="conn-session">
            <h4 className="setting-label" id="conn-session">
              {t('settings.connectors.session')}
            </h4>
            <p className="setting-note muted">{t('settings.connectors.note.chats')}</p>
            {!info.session.started ? (
              <p className="rule-empty muted">{t('settings.connectors.session.notStarted')}</p>
            ) : info.session.loaded.length === 0 ? (
              <p className="rule-empty muted">{t('settings.connectors.session.none')}</p>
            ) : (
              <ul className="rule-list">
                {info.session.loaded
                  .filter((c) => c.source !== 'claudeai')
                  .map((c) => (
                    <LoadedRow key={c.name} c={c} orgId={orgId} local={info.local} />
                  ))}
              </ul>
            )}
            <ClaudeAiBlock orgId={orgId} loaded={info.session.loaded.filter((c) => c.source === 'claudeai')} turnedOff={info.session.claudeAiTurnedOff} />
            <h5 className="setting-sublabel">{t('settings.connectors.keptOut')}</h5>
            <p className="setting-note muted">{t('settings.connectors.keptOut.note')}</p>
            {info.session.keptOut.length === 0 && !info.session.claudeAiOff && <p className="rule-empty muted">{t('settings.connectors.keptOut.none')}</p>}
            {info.session.keptOut.length > 0 && <PatternList items={info.session.keptOut} empty="" />}
            {info.session.claudeAiOff && <p className="setting-note">{t('settings.connectors.claudeAiOff')}</p>}
          </section>
          <section className="settings-group" aria-labelledby="conn-departments">
            <h4 className="setting-label" id="conn-departments">
              {t('settings.connectors.departments')}
            </h4>
            {info.departments.length === 0 ? (
              <p className="rule-empty muted">{t('settings.connectors.noDepartments')}</p>
            ) : (
              <div className="conn-depts">
                {info.departments.map((d, i) => (
                  <DepartmentBlock key={`${i}|${d.id}`} orgId={orgId} orgName={orgName} activeOrgId={activeOrgId} cosName={cosName} dept={d} info={info} />
                ))}
              </div>
            )}
          </section>
          <section className="settings-group" aria-labelledby="conn-forbidden">
            <h4 className="setting-label" id="conn-forbidden">
              {t('settings.connectors.forbidden')}
            </h4>
            <p className="setting-note muted">{t('settings.connectors.forbidden.note')}</p>
            <PatternList items={info.forbidden} empty={t('settings.connectors.forbidden.none')} />
            <h5 className="setting-sublabel">{t('settings.connectors.forbidden.local')}</h5>
            <PatternList items={info.forbiddenLocal} empty={t('settings.connectors.forbidden.none')} />
            {info.forbiddenProblems.map((p, i) => (
              <p key={`${i}|${p}`} className="error-text">
                {t('settings.connectors.forbidden.problem', { reason: p })}
              </p>
            ))}
            {info.forbiddenWarnings.length > 0 && <h5 className="setting-sublabel">{t('settings.connectors.forbidden.warnings')}</h5>}
            {info.forbiddenWarnings.map((w, i) => (
              <p key={`${i}|${w}`} className="setting-note">
                {w}
              </p>
            ))}
          </section>
          <section className="settings-group" aria-labelledby="conn-available">
            <h4 className="setting-label" id="conn-available">
              {t('settings.connectors.available')}
            </h4>
            <p className="setting-note muted">{t('settings.connectors.available.note')}</p>
            <PatternList items={info.available.map((a) => a.pattern)} empty={t('settings.connectors.available.none')} />
            {info.notGrantable.length > 0 && <p className="setting-note muted">{t('settings.connectors.notGrantable', { names: info.notGrantable.join(', ') })}</p>}
          </section>
        </>
      )}
    </>
  );
}

/** One loaded connector: name, source, status, the chats that loaded it and how the deny rules cut it. */
function LoadedRow({ c, orgId, local }: { c: LoadedConnector; orgId: string; local: LocalConnector[] }) {
  const source = sourceLabel(c.source);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hosted, setHosted] = useState(false);
  const [offBusy, setOffBusy] = useState(false);
  const claudeAi = c.source === 'claudeai';
  // `claude mcp login` is for HTTP and SSE servers: a server known to be a command (stdio) never gets the button.
  const isCommand = local.some((l) => l.name === c.name && l.transport === 'stdio');
  const signIn = () => {
    setBusy(true);
    setError(null);
    setHosted(false);
    api()
      .signInConnector(orgId, c.name)
      .then((r) => {
        if (r.ok) return;
        setError(r.error);
        setHosted(r.connectOnClaudeAi === true);
      })
      .catch((e: unknown) => setError(ipcReason(e)))
      .finally(() => setBusy(false));
  };
  return (
    <li className="rule-row conn-loaded">
      <div className="conn-loaded-main">
        <span className="conn-loaded-name">
          <code className="rule-text">{c.name}</code>
          <span className={`rule-chip${c.status === 'failed' || c.status === 'needs-auth' ? ' conn-bad' : ''}`}>{statusLabel(c.status)}</span>
          {c.block && (
            <span className="rule-chip conn-blocked">
              {t(c.block.kind === 'all' ? 'settings.connectors.block.all' : 'settings.connectors.block.some')}
            </span>
          )}
        </span>
        <span className="setting-note muted">
          {source ? `${t('settings.connectors.session.source', { source })} · ` : ''}
          {t('settings.connectors.session.chats', { chats: c.chats.join(', ') })}
        </span>
        {c.block && <span className="setting-note muted">{t('settings.connectors.block.rule', { rule: c.block.rule })}</span>}
        {busy && <span className="setting-note muted">{t('settings.connectors.signIn.note')}</span>}
        {hosted && <span className="setting-note muted">{t('settings.connectors.claudeAi.connect.note')}</span>}
        {error && (
          <span className="error-text" role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="conn-row-actions">
        {c.status === 'needs-auth' && !isCommand && !hosted && (
          <Button small variant="primary" loading={busy} loadingLabel={t('settings.connectors.signIn.working')} aria-label={t('settings.connectors.signIn.label', { name: c.name })} onClick={signIn}>
            {t('settings.connectors.signIn')}
          </Button>
        )}
        {claudeAi && hosted && (
          <Button small variant="primary" aria-label={t('settings.connectors.claudeAi.connect.label', { name: c.name })} onClick={() => void api().openExternal(CLAUDE_AI_CONNECTORS_URL)}>
            {t('settings.connectors.claudeAi.connect')}
          </Button>
        )}
        {claudeAi && (
          <>
            <Button small variant="quiet" loading={offBusy} disabled={busy} aria-label={t('settings.connectors.claudeAi.off.label', { name: c.name })} onClick={() => setOff(orgId, c.name, true, setOffBusy, setError)}>
              {t('settings.connectors.claudeAi.off')}
            </Button>
            <Button small variant="quiet" aria-label={t('settings.connectors.claudeAiLink.label', { name: c.name })} onClick={() => void api().openExternal(CLAUDE_AI_CONNECTORS_URL)}>
              {t('settings.connectors.claudeAiLink')}
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/** Turns a claude.ai connector off or on for this org (main writes `deniedMcpServers` in the org's local settings). */
function setOff(orgId: string, name: string, off: boolean, busy: (b: boolean) => void, fail: (text: string | null) => void): void {
  busy(true);
  fail(null);
  api()
    .setClaudeAiConnectorOff(orgId, name, off)
    .then((r) => !r.ok && fail(r.error))
    .catch((e: unknown) => fail(ipcReason(e)))
    .finally(() => busy(false));
}

function PatternList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="rule-empty muted">{empty}</p>;
  return (
    <ul className="rule-list">
      {items.map((p) => (
        <li key={p} className="rule-row">
          <code className="rule-text">{p}</code>
        </li>
      ))}
    </ul>
  );
}

type Outcome = { kind: 'sent' } | { kind: 'error'; text: string } | null;

/** One department: its connectors as chips (each with "Request removal"), the advisory note and the request form. */
function DepartmentBlock({ orgId, orgName, activeOrgId, cosName, dept, info }: { orgId: string; orgName: string; activeOrgId: string | null; cosName: string; dept: ConnectorDepartment; info: ConnectorsInfo }) {
  const chips = connectorChips(dept);
  const options = offerable(info.available, dept);
  const [form, setForm] = useState<{ pattern: string; reason: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const name = stripMarkdown(dept.displayName);

  const send = (text: string, key: string, done?: () => void) => {
    setBusy(key);
    setOutcome(null);
    api()
      .send(orgId, 'cos', text)
      .then(() => {
        setOutcome({ kind: 'sent' });
        done?.();
      })
      .catch((e: unknown) => setOutcome({ kind: 'error', text: t('settings.connectors.sendFailed', { reason: ipcReason(e) }) }))
      .finally(() => setBusy(null));
  };

  const open = () => {
    setOutcome(null);
    setForm({ pattern: options[0]?.pattern ?? '', reason: '' });
  };
  const reason = form ? cleanReason(form.reason) : '';
  // The offered list can change under an open form (a refetch): never send a pattern that is no longer offered.
  const pattern = form && options.some((o) => o.pattern === form.pattern) ? form.pattern : (options[0]?.pattern ?? '');

  return (
    <div className="conn-dept" role="group" aria-label={name}>
      <div className="conn-head">
        <span className="conn-name">{name}</span>
        <span className="muted conn-agent">{t('settings.connectors.agentLine', { agent: dept.agent })}</span>
        {dept.mcpLock !== null && <span className="conn-lock">{t('settings.connectors.deptLocked')}</span>}
      </div>
      {dept.advisory && <p className="setting-note muted">{t('settings.connectors.advisory')}</p>}
      {dept.mcpLock !== null && <p className="setting-note">{t(dept.mcpLock === 'all-tools' ? 'settings.connectors.lockedAllTools' : 'settings.connectors.lockedNoToolsLine')}</p>}
      {chips.length === 0 ? (
        <p className="rule-empty muted">{t('settings.connectors.none')}</p>
      ) : (
        <ul className="rule-list">
          {chips.map((c) => (
            <li key={c.pattern} className="rule-row">
              <code className="rule-text">{c.pattern}</code>
              {c.notInAgentFile && <span className="rule-source muted">{t('settings.connectors.notInAgentFile')}</span>}
              {c.notInOrgYaml && <span className="rule-source muted">{t('settings.connectors.notInOrgYaml')}</span>}
              <Button
                small
                variant="quiet"
                loading={busy === `remove|${c.pattern}`}
                disabled={busy !== null}
                aria-label={t('settings.connectors.removeRequestLabel', { pattern: c.pattern, department: name })}
                onClick={() => send(removeMessage(dept, c.pattern), `remove|${c.pattern}`)}
              >
                {t('settings.connectors.removeRequest')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {form ? (
        options.length === 0 ? (
          <div className="conn-form">
            <p className="setting-note muted">{t('settings.connectors.form.none')}</p>
            <div className="conn-actions">
              <Button small variant="quiet" onClick={() => setForm(null)}>
                {t('settings.connectors.form.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="conn-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason && busy === null) send(grantMessage(dept, pattern, reason), 'grant', () => setForm(null));
            }}
          >
            <label className="conn-field">
              <span className="setting-note muted">{t('settings.connectors.form.pattern')}</span>
              <span className="select-wrap">
                <select className="input mono-input" value={pattern} onChange={(e) => setForm({ ...form, pattern: e.target.value })}>
                  {options.map((o) => (
                    <option key={o.pattern} value={o.pattern}>
                      {o.pattern}
                    </option>
                  ))}
                </select>
                <ChevronRight size={12} className="select-chev" />
              </span>
            </label>
            <label className="conn-field">
              <span className="setting-note muted">{t('settings.connectors.form.reason')}</span>
              <input
                className="input"
                type="text"
                maxLength={REASON_MAX}
                value={form.reason}
                placeholder={t('settings.connectors.form.reasonPlaceholder', { department: name })}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                autoFocus
              />
            </label>
            <div className="conn-actions">
              <Button small variant="primary" type="submit" disabled={!reason} loading={busy === 'grant'} loadingLabel={t('settings.connectors.form.sending')}>
                {t('settings.connectors.form.send', { cosName })}
              </Button>
              <Button small variant="quiet" type="button" disabled={busy === 'grant'} onClick={() => setForm(null)}>
                {t('settings.connectors.form.cancel')}
              </Button>
            </div>
          </form>
        )
      ) : (
        <div className="conn-actions">
          <Button small variant="quiet" disabled={busy !== null} onClick={open}>
            {t('settings.connectors.request')}
          </Button>
        </div>
      )}
      {outcome?.kind === 'sent' && (
        <p className="setting-note muted" role="status">
          {sentNote({ cosName, orgName, orgId, activeOrgId })}
        </p>
      )}
      {outcome?.kind === 'error' && (
        <p className="error-text" role="alert">
          {outcome.text}
        </p>
      )}
    </div>
  );
}

type Confirm = { kind: 'add'; spec: ConnectorSpec } | { kind: 'remove'; connector: LocalConnector };

const typeLabel = (transport: string): string => (transport === 'stdio' || transport === 'http' || transport === 'sse' ? t(`settings.connectors.edit.type.${transport}`) : transport);

/** What the confirmation shows for an add: the command or address in full, and only the names of env variables and headers. */
function addSummary(spec: ConnectorSpec): string[] {
  const out = [t('settings.connectors.confirm.name', { name: spec.name }), t('settings.connectors.confirm.type', { type: typeLabel(spec.transport) })];
  if (spec.transport === 'stdio') {
    out.push(t('settings.connectors.confirm.command', { command: [spec.command ?? '', ...(spec.args ?? [])].join(' ') }));
    if (spec.env?.length) out.push(t('settings.connectors.confirm.envNames', { names: spec.env.map((e) => e.key).join(', ') }));
  } else {
    out.push(t('settings.connectors.confirm.url', { url: redactUrl(spec.url ?? '') }));
    if (spec.headers?.length) out.push(t('settings.connectors.confirm.headerNames', { names: spec.headers.map((h) => h.name).join(', ') }));
  }
  return out;
}

/**
 * Add and remove servers at local scope (this computer only), each behind a confirmation. The work is done in main
 * (`claude mcp add|remove --scope local`); the chats of the org restart after it. It never edits a department's tools.
 */
function LocalConnectors({ orgId, cosName, local }: { orgId: string; cosName: string; local: LocalConnector[] }) {
  const [form, setForm] = useState<ConnectorForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [shown, setShown] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ConnectorEditResult | null>(null);
  const update = (patch: Partial<ConnectorForm>) => form && setForm({ ...form, ...patch });

  const review = () => {
    if (!form) return;
    const r = formToSpec(form);
    if (!r.ok) return setFormError(r.error);
    setFormError(null);
    setOutcome(null);
    setShown({ kind: 'add', spec: r.spec });
    setConfirm({ kind: 'add', spec: r.spec });
  };
  const askRemove = (connector: LocalConnector) => {
    setOutcome(null);
    setShown({ kind: 'remove', connector });
    setConfirm({ kind: 'remove', connector });
  };
  const go = () => {
    if (!confirm || busy) return;
    const c = confirm;
    setBusy(true);
    (c.kind === 'add' ? api().addConnector(orgId, c.spec) : api().removeConnector(orgId, c.connector.name))
      .then((r) => {
        setOutcome(r);
        if (r.ok) {
          setConfirm(null);
          if (c.kind === 'add') setForm(null);
        } else if (c.kind === 'add') {
          setConfirm(null);
          setFormError(r.error);
        }
      })
      .catch((e: unknown) => setOutcome({ ok: false, error: ipcReason(e) }))
      .finally(() => setBusy(false));
  };
  const body = shown;

  return (
    <section className="settings-group" aria-labelledby="conn-local">
      <h4 className="setting-label" id="conn-local">
        {t('settings.connectors.edit')}
      </h4>
      <p className="setting-note muted">{t('settings.connectors.edit.note')}</p>
      <p className="setting-note muted">{t('settings.connectors.edit.decision', { cosName })}</p>
      {local.length === 0 ? (
        <p className="rule-empty muted">{t('settings.connectors.edit.none')}</p>
      ) : (
        <ul className="rule-list">
          {local.map((c) => (
            <li key={c.name} className="rule-row">
              <code className="rule-text">{c.name}</code>
              <span className="rule-chip">{typeLabel(c.transport)}</span>
              {c.target && <span className="rule-source muted">{c.target}</span>}
              <Button small variant="quiet" disabled={busy} aria-label={t('settings.connectors.edit.removeLabel', { name: c.name })} onClick={() => askRemove(c)}>
                {t('settings.connectors.edit.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {form ? (
        <form
          className="conn-form"
          onSubmit={(e) => {
            e.preventDefault();
            review();
          }}
        >
          <label className="conn-field">
            <span className="setting-note muted">{t('settings.connectors.edit.name')}</span>
            <input className="input mono-input" type="text" maxLength={64} value={form.name} onChange={(e) => update({ name: e.target.value })} autoFocus />
          </label>
          <label className="conn-field">
            <span className="setting-note muted">{t('settings.connectors.edit.type')}</span>
            <span className="select-wrap">
              <select className="input" value={form.transport} onChange={(e) => update({ transport: e.target.value as ConnectorForm['transport'] })}>
                {(['stdio', 'http', 'sse'] as const).map((k) => (
                  <option key={k} value={k}>
                    {typeLabel(k)}
                  </option>
                ))}
              </select>
              <ChevronRight size={12} className="select-chev" />
            </span>
          </label>
          {form.transport === 'stdio' ? (
            <>
              <label className="conn-field">
                <span className="setting-note muted">{t('settings.connectors.edit.command')}</span>
                <input className="input mono-input" type="text" value={form.command} onChange={(e) => update({ command: e.target.value })} spellCheck={false} />
              </label>
              <label className="conn-field">
                <span className="setting-note muted">{t('settings.connectors.edit.args')}</span>
                <textarea className="input mono-input" rows={3} value={form.args} onChange={(e) => update({ args: e.target.value })} spellCheck={false} />
              </label>
              {looksLikeSecret(form.command, form.args.split(/\r?\n/)) && (
                <p className="setting-note conn-secret-warning" role="alert">
                  {t('settings.connectors.edit.secretWarning')}
                </p>
              )}
              <label className="conn-field">
                <span className="setting-note muted">{t('settings.connectors.edit.env')}</span>
                <textarea className="input mono-input" rows={2} value={form.env} onChange={(e) => update({ env: e.target.value })} spellCheck={false} autoComplete="off" />
              </label>
            </>
          ) : (
            <>
              <label className="conn-field">
                <span className="setting-note muted">{t('settings.connectors.edit.url')}</span>
                {/* eslint-disable-next-line no-restricted-syntax -- a URL scheme as a hint, not language text */}
                <input className="input mono-input" type="text" value={form.url} onChange={(e) => update({ url: e.target.value })} spellCheck={false} placeholder="https://" />
              </label>
              <label className="conn-field">
                <span className="setting-note muted">{t('settings.connectors.edit.headers')}</span>
                <textarea className="input mono-input" rows={2} value={form.headers} onChange={(e) => update({ headers: e.target.value })} spellCheck={false} autoComplete="off" />
              </label>
            </>
          )}
          {formError && (
            <p className="error-text" role="alert">
              {formError}
            </p>
          )}
          <div className="conn-actions">
            <Button small variant="primary" type="submit" disabled={busy}>
              {t('settings.connectors.edit.review')}
            </Button>
            <Button
              small
              variant="quiet"
              type="button"
              onClick={() => {
                setForm(null);
                setFormError(null);
              }}
            >
              {t('settings.connectors.edit.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="conn-actions">
          <Button
            small
            variant="quiet"
            disabled={busy}
            onClick={() => {
              setOutcome(null);
              setForm(emptyConnectorForm());
            }}
          >
            {t('settings.connectors.edit.add')}
          </Button>
        </div>
      )}
      {outcome?.ok && (
        <p className="setting-note muted" role="status">
          {t(`settings.connectors.edit.done.${outcome.restart}`)}
        </p>
      )}
      {outcome && !outcome.ok && !confirm && !formError && (
        <p className="error-text" role="alert">
          {outcome.error}
        </p>
      )}
      <Modal open={confirm !== null} onClose={() => !busy && setConfirm(null)} label={body?.kind === 'remove' ? t('settings.connectors.confirm.removeTitle', { name: body.connector.name }) : t('settings.connectors.confirm.addTitle')} role="alertdialog" describedBy="conn-confirm-body">
        {body && (
          <div id="conn-confirm-body" className="conn-confirm">
            <h2>{body.kind === 'remove' ? t('settings.connectors.confirm.removeTitle', { name: body.connector.name }) : t('settings.connectors.confirm.addTitle')}</h2>
            <ul className="conn-confirm-list">
              {(body.kind === 'remove'
                ? [t('settings.connectors.confirm.name', { name: body.connector.name }), t('settings.connectors.confirm.type', { type: typeLabel(body.connector.transport) }), body.connector.target]
                : addSummary(body.spec)
              )
                .filter((x) => x)
                .map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
            </ul>
            <p className="setting-note muted">{body.kind === 'remove' ? t('settings.connectors.confirm.removeBody') : t('settings.connectors.confirm.addBody')}</p>
            <div className="row end">
              <Button variant="quiet" disabled={busy} onClick={() => setConfirm(null)}>
                {t('settings.connectors.edit.cancel')}
              </Button>
              <Button variant="primary" loading={busy} loadingLabel={t('settings.connectors.confirm.working')} onClick={go}>
                {body.kind === 'remove' ? t('settings.connectors.confirm.remove') : t('settings.connectors.confirm.add')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}


/** "Connect a service": well-known services in one step (added at local scope in main, then the sign-in page opens). One at a time. */
function CatalogSection({ orgId, local, loaded }: { orgId: string; local: LocalConnector[]; loaded: LoadedConnector[] }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ id: string; result: ConnectorEditResult } | null>(null);
  const connect = (id: string) => {
    if (busyId) return;
    setBusyId(id);
    setOutcome(null);
    api()
      .connectCatalog(orgId, id)
      .then((result) => setOutcome({ id, result }))
      .catch((e: unknown) => setOutcome({ id, result: { ok: false, error: ipcReason(e) } }))
      .finally(() => setBusyId(null));
  };
  return (
    <section className="settings-group" aria-labelledby="conn-catalog">
      <h4 className="setting-label" id="conn-catalog">
        {t('settings.connectors.catalog')}
      </h4>
      <p className="setting-note muted">{t('settings.connectors.catalog.note')}</p>
      <ul className="conn-catalog">
        {CONNECTOR_CATALOG.map((e) => {
          const connected = isCatalogConnected(e, local, loaded);
          const mine = outcome?.id === e.id ? outcome.result : null;
          return (
            <li key={e.id} className="conn-catalog-item">
              <div className="conn-catalog-text">
                <span className="conn-name">{e.name}</span>
                <span className="setting-note muted">{t(e.blurbKey)}</span>
                {mine && !mine.ok && (
                  <span className="error-text" role="alert">
                    {mine.error}
                  </span>
                )}
              </div>
              {connected ? (
                <span className="rule-chip">{t('settings.connectors.catalog.connected')}</span>
              ) : (
                <Button small variant="primary" loading={busyId === e.id} loadingLabel={t('settings.connectors.catalog.working')} disabled={busyId !== null} aria-label={t('settings.connectors.catalog.connect.label', { name: e.name })} onClick={() => connect(e.id)}>
                  {t('settings.connectors.catalog.connect')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {outcome?.result.ok && (
        <p className="setting-note muted" role="status">
          {t(`settings.connectors.edit.done.${outcome.result.restart}`)}
        </p>
      )}
    </section>
  );
}

/**
 * claude.ai connectors in this org's chats: sign in, turn off for this org, remove on claude.ai; the ones turned off for this org
 * with "Turn on"; and a form that adds a connector to the claude.ai account (behind a confirmation: it reaches every app of the account).
 */
function ClaudeAiBlock({ orgId, loaded, turnedOff }: { orgId: string; loaded: LoadedConnector[]; turnedOff: string[] }) {
  const [form, setForm] = useState({ name: '', url: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ name: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Extract<ClaudeAiAddResult, { ok: true }> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const review = () => {
    const v = validateWebSpec(form);
    if (!v.ok) return setFormError(v.error);
    setFormError(null);
    setPending(null);
    setConfirm({ name: v.name, url: v.url });
  };
  const go = () => {
    if (!confirm || busy) return;
    setBusy(true);
    api()
      .addConnectorToClaudeAi(orgId, confirm)
      .then((r) => {
        setConfirm(null);
        if (r.ok) {
          setPending(r);
          setForm({ name: '', url: '' });
        } else setFormError(r.error);
      })
      .catch((e: unknown) => {
        setConfirm(null);
        setFormError(ipcReason(e));
      })
      .finally(() => setBusy(false));
  };
  const check = () => {
    setChecking(true);
    setCheckError(null);
    api()
      .refreshConnectors(orgId)
      .then((r) => (r.ok ? setPending(null) : setCheckError(r.error)))
      .catch((e: unknown) => setCheckError(ipcReason(e)))
      .finally(() => setChecking(false));
  };

  return (
    <div className="conn-claudeai">
      <h5 className="setting-sublabel">{t('settings.connectors.claudeAiBlock')}</h5>
      <p className="setting-note muted">{t('settings.connectors.claudeAiBlock.note')}</p>
      {loaded.length === 0 ? (
        <p className="rule-empty muted">{t('settings.connectors.claudeAiBlock.none')}</p>
      ) : (
        <ul className="rule-list">
          {loaded.map((c) => (
            <LoadedRow key={c.name} c={c} orgId={orgId} local={[]} />
          ))}
        </ul>
      )}
      <h5 className="setting-sublabel">{t('settings.connectors.claudeAi.turnedOff')}</h5>
      {turnedOff.length === 0 ? (
        <p className="rule-empty muted">{t('settings.connectors.claudeAi.turnedOff.none')}</p>
      ) : (
        <ul className="rule-list">
          {turnedOff.map((n) => (
            <TurnedOffRow key={n} orgId={orgId} name={n} />
          ))}
        </ul>
      )}
      <h5 className="setting-sublabel">{t('settings.connectors.claudeAiAdd')}</h5>
      <p className="setting-note muted">{t('settings.connectors.claudeAiAdd.note')}</p>
      <form
        className="conn-form"
        onSubmit={(e) => {
          e.preventDefault();
          review();
        }}
      >
        <label className="conn-field">
          <span className="setting-note muted">{t('settings.connectors.claudeAiAdd.name')}</span>
          <input className="input" type="text" maxLength={64} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="conn-field">
          <span className="setting-note muted">{t('settings.connectors.claudeAiAdd.url')}</span>
          {/* eslint-disable-next-line no-restricted-syntax -- a URL scheme as a hint, not language text */}
          <input className="input mono-input" type="text" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} spellCheck={false} placeholder="https://" />
        </label>
        {formError && (
          <p className="error-text" role="alert">
            {formError}
          </p>
        )}
        <div className="conn-actions">
          <Button small variant="primary" type="submit" disabled={busy || !form.name.trim() || !form.url.trim()}>
            {t('settings.connectors.claudeAiAdd')}
          </Button>
        </div>
      </form>
      {pending && (
        <div className="conn-pending" role="status">
          <p className="setting-note">{t(pending.confirmUrl ? 'settings.connectors.claudeAiAdd.pending' : 'settings.connectors.claudeAiAdd.pendingNoLink')}</p>
          <div className="conn-actions">
            <Button small variant="primary" loading={checking} loadingLabel={t('settings.connectors.claudeAiAdd.checking')} onClick={check}>
              {t('settings.connectors.claudeAiAdd.again')}
            </Button>
            {pending.confirmUrl && (
              <Button small variant="quiet" onClick={() => void api().openExternal(pending.confirmUrl as string)}>
                {t('settings.connectors.claudeAiAdd.reopen')}
              </Button>
            )}
          </div>
          {checkError && (
            <p className="error-text" role="alert">
              {checkError}
            </p>
          )}
        </div>
      )}
      <Modal open={confirm !== null} onClose={() => !busy && setConfirm(null)} label={t('settings.connectors.claudeAiAdd.confirmTitle', { name: confirm?.name ?? '' })} role="alertdialog" describedBy="conn-claudeai-confirm-body">
        {confirm && (
          <div id="conn-claudeai-confirm-body" className="conn-confirm">
            <h2>{t('settings.connectors.claudeAiAdd.confirmTitle', { name: confirm.name })}</h2>
            <ul className="conn-confirm-list">
              <li>{t('settings.connectors.confirm.name', { name: confirm.name })}</li>
              <li>{t('settings.connectors.confirm.url', { url: redactUrl(confirm.url) })}</li>
            </ul>
            <p className="setting-note muted">{t('settings.connectors.claudeAiAdd.confirmBody')}</p>
            <div className="row end">
              <Button variant="quiet" disabled={busy} onClick={() => setConfirm(null)}>
                {t('settings.connectors.edit.cancel')}
              </Button>
              <Button variant="primary" loading={busy} loadingLabel={t('settings.connectors.claudeAiAdd.working')} onClick={go}>
                {t('settings.connectors.claudeAiAdd.confirm')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** A claude.ai connector turned off for this org, with "Turn on". */
function TurnedOffRow({ orgId, name }: { orgId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="rule-row conn-loaded">
      <div className="conn-loaded-main">
        <code className="rule-text">{name}</code>
        {error && (
          <span className="error-text" role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="conn-row-actions">
        <Button small variant="quiet" loading={busy} aria-label={t('settings.connectors.claudeAi.on.label', { name })} onClick={() => setOff(orgId, name, false, setBusy, setError)}>
          {t('settings.connectors.claudeAi.on')}
        </Button>
      </div>
    </li>
  );
}
