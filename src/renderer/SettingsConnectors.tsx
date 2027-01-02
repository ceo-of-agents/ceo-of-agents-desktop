import { useEffect, useRef, useState } from 'react';
import {
  AddConnectorForm,
  Banner,
  Button,
  CatalogRow,
  ChatConnectorRow,
  ConnectorConfirmDialog,
  ConnectorsGroup,
  ConnectorsList,
  ConnectorsNote,
  DepartmentConnectors,
  FormField,
  LoadingView,
  LocalConnectorRow,
  PatternList,
  RequestConnectorForm,
  SettingsNote,
  TextInput,
  TurnedOffRow,
  type AddConnectorFormProps,
  type ChatConnectorAction,
} from '@ceo-of-agents/design-system';
import type { ClaudeNeed, ConnectorDepartment, ConnectorsInfo, LoadedConnector } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { fixForbiddenMessage, fixOrgYamlMessage, ipcReason } from './logic';
import { ClaudeFix } from './ClaudeFix';
import { cleanReason, connectorChips, grantMessage, offerable, REASON_MAX, removeMessage, sentNote, sourceLabel, statusLabel, type SectionProps } from './settings-logic';
import { stripMarkdown } from './markdown-safety';
import { CLAUDE_AI_CONNECTORS_URL, looksLikeSecret, redactUrl, validateWebSpec } from '../shared/connector-spec';
import { CONNECTOR_CATALOG, isCatalogConnected } from '../shared/connector-catalog';
import type { ClaudeAiAddResult, ConnectorEditResult, ConnectorSpec, LocalConnector } from '../shared/types';
import { emptyConnectorForm, formToSpec, type ConnectorForm } from './connector-form';

/**
 * Connectors of one org: what each department is granted (org.yaml), the forbidden ones and what this hq offers, read only.
 * Granting or removing is a message to the chief of staff, who prepares a decision card; the app never writes a grant.
 * It also lists what the org's chats loaded (from the init message of their processes) and what is kept from starting.
 * It loads on open, on an org switch and when an `org-chart` event (org.yaml or an agent file changed) or a `connectors`
 * event (a chat reported another list) of its org arrives. Every value shown is React text: server names are untrusted.
 */
export function SettingsConnectors({ orgId, orgName, activeOrgId, cosName, onAskFix, askFixPending }: SectionProps) {
  const [info, setInfo] = useState<ConnectorsInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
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
  }, [orgId, attempt]);

  return (
    <>
      <SettingsNote>{t('settings.connectors.note.cards', { cosName })}</SettingsNote>
      <SettingsNote>{t('settings.connectors.note.scope')}</SettingsNote>
      {failed ? (
        <Banner tone="danger" role="alert" actionLabel={t('settings.tryAgain')} onAction={() => setAttempt((n) => n + 1)}>
          {t('settings.connectors.failed', { reason: failed })}
        </Banner>
      ) : !info ? (
        <LoadingView layout="rows" label={t('settings.connectors.loading')} />
      ) : (
        <>
          {info.error && (
            <Banner tone="danger" role="alert" actionLabel={t('settings.askFix', { cosName })} actionBusy={askFixPending} onAction={() => onAskFix?.(fixOrgYamlMessage(info.error!))}>
              {t('settings.connectors.readError', { reason: info.error })}
            </Banner>
          )}
          {info.session.mcpLocked && (
            <Banner tone="warning" role="status">
              {t('settings.connectors.locked')}
            </Banner>
          )}
          <CatalogSection orgId={orgId} local={info.local} loaded={info.session.loaded} />
          <LocalConnectors orgId={orgId} cosName={cosName} local={info.local} />
          <ConnectorsGroup title={t('settings.connectors.session')} note={t('settings.connectors.note.chats')}>
            {!info.session.started ? (
              <ConnectorsNote>{t('settings.connectors.session.notStarted')}</ConnectorsNote>
            ) : info.session.loaded.length === 0 ? (
              <ConnectorsNote>{t('settings.connectors.session.none')}</ConnectorsNote>
            ) : (
              <ConnectorsList label={t('settings.connectors.session')}>
                {info.session.loaded
                  .filter((c) => c.source !== 'claudeai')
                  .map((c) => (
                    <LoadedRow key={c.name} c={c} orgId={orgId} local={info.local} />
                  ))}
              </ConnectorsList>
            )}
            <ClaudeAiBlock orgId={orgId} loaded={info.session.loaded.filter((c) => c.source === 'claudeai')} turnedOff={info.session.claudeAiTurnedOff} />
            <ConnectorsGroup level={5} title={t('settings.connectors.keptOut')} note={t('settings.connectors.keptOut.note')}>
              {info.session.keptOut.length === 0 && !info.session.claudeAiOff && <ConnectorsNote>{t('settings.connectors.keptOut.none')}</ConnectorsNote>}
              {info.session.keptOut.length > 0 && <PatternList label={t('settings.connectors.keptOut')} patterns={info.session.keptOut} emptyText="" />}
              {info.session.claudeAiOff && <ConnectorsNote>{t('settings.connectors.claudeAiOff')}</ConnectorsNote>}
            </ConnectorsGroup>
          </ConnectorsGroup>
          <ConnectorsGroup title={t('settings.connectors.departments')}>
            {info.departments.length === 0 ? (
              <ConnectorsNote>{t('settings.connectors.noDepartments')}</ConnectorsNote>
            ) : (
              info.departments.map((d, i) => <DepartmentBlock key={`${i}|${d.id}`} orgId={orgId} orgName={orgName} activeOrgId={activeOrgId} cosName={cosName} dept={d} info={info} />)
            )}
          </ConnectorsGroup>
          <ConnectorsGroup title={t('settings.connectors.forbidden')} note={t('settings.connectors.forbidden.note')}>
            <PatternList label={t('settings.connectors.forbidden')} patterns={info.forbidden} emptyText={t('settings.connectors.forbidden.none')} />
            <ConnectorsGroup level={5} title={t('settings.connectors.forbidden.local')}>
              <PatternList label={t('settings.connectors.forbidden.local')} patterns={info.forbiddenLocal} emptyText={t('settings.connectors.forbidden.none')} />
            </ConnectorsGroup>
            {info.forbiddenProblems.map((p, i) => (
              <ConnectorsNote key={`${i}|${p}`} role="alert">
                {t('settings.connectors.forbidden.problem', { reason: p })}
              </ConnectorsNote>
            ))}
            {info.forbiddenProblems.length > 0 && (
              <div>
                <Button size="sm" loading={askFixPending} onClick={() => onAskFix?.(fixForbiddenMessage(info.forbiddenProblems))}>
                  {t('settings.askFix', { cosName })}
                </Button>
              </div>
            )}
            {info.forbiddenWarnings.length > 0 && (
              <ConnectorsGroup level={5} title={t('settings.connectors.forbidden.warnings')}>
                {info.forbiddenWarnings.map((w, i) => (
                  <ConnectorsNote key={`${i}|${w}`}>{w}</ConnectorsNote>
                ))}
              </ConnectorsGroup>
            )}
          </ConnectorsGroup>
          <ConnectorsGroup title={t('settings.connectors.available')} note={t('settings.connectors.available.note')}>
            <PatternList label={t('settings.connectors.available')} patterns={info.available.map((a) => a.pattern)} emptyText={t('settings.connectors.available.none')} />
            {info.notGrantable.length > 0 && <ConnectorsNote>{t('settings.connectors.notGrantable', { names: info.notGrantable.join(', ') })}</ConnectorsNote>}
          </ConnectorsGroup>
        </>
      )}
    </>
  );
}

/** One loaded connector: name, status, the chats that loaded it, how the deny rules cut it, and its quiet actions. */
function LoadedRow({ c, orgId, local }: { c: LoadedConnector; orgId: string; local: LocalConnector[] }) {
  const source = sourceLabel(c.source);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hosted, setHosted] = useState(false);
  const [need, setNeed] = useState<ClaudeNeed>();
  // Set by a failed sign-in only: whether the same button can work again.
  const [retry, setRetry] = useState<boolean | undefined>(undefined);
  const [offBusy, setOffBusy] = useState(false);
  const claudeAi = c.source === 'claudeai';
  // `claude mcp login` is for HTTP and SSE servers: a server known to be a command (stdio) never gets the button.
  const isCommand = local.some((l) => l.name === c.name && l.transport === 'stdio');
  const signIn = () => {
    setBusy(true);
    setError(null);
    setHosted(false);
    setRetry(undefined);
    setNeed(undefined);
    api()
      .signInConnector(orgId, c.name)
      .then((r) => {
        if (r.ok) return;
        setError(r.error);
        setHosted(r.connectOnClaudeAi === true);
        setRetry(r.retry);
        setNeed(r.claude);
      })
      .catch((e: unknown) => setError(ipcReason(e)))
      .finally(() => setBusy(false));
  };
  const actions: ChatConnectorAction[] = [];
  if (c.status === 'needs-auth' && !isCommand && !hosted && retry !== false) {
    const label = busy ? t('settings.connectors.signIn.working') : retry ? t('settings.tryAgain') : t('settings.connectors.signIn');
    actions.push({ id: 'sign-in', label, loading: busy, onAction: signIn });
  }
  if (hosted) {
    actions.push({ id: 'connect', label: t('settings.connectors.claudeAi.connect'), onAction: () => void api().openExternal(CLAUDE_AI_CONNECTORS_URL) });
  }
  if (claudeAi) {
    actions.push({ id: 'off', label: t('settings.connectors.claudeAi.off'), loading: offBusy, onAction: () => !busy && setOff(orgId, c.name, true, setOffBusy, setError) });
    actions.push({ id: 'remove', label: t('settings.connectors.claudeAiLink'), onAction: () => void api().openExternal(CLAUDE_AI_CONNECTORS_URL) });
  }
  const meta = [source ? t('settings.connectors.session.source', { source }) : '', t('settings.connectors.session.chats', { chats: c.chats.join(', ') })].filter(Boolean).join(', ');
  const row = (
    <ChatConnectorRow
      name={c.name}
      status={{ label: statusLabel(c.status), tone: c.status === 'failed' ? 'danger' : c.status === 'needs-auth' ? 'warning' : c.status === 'connected' ? 'success' : undefined }}
      blocks={c.block ? [t(c.block.kind === 'all' ? 'settings.connectors.block.all' : 'settings.connectors.block.some')] : undefined}
      meta={meta}
      rule={c.block ? t('settings.connectors.block.rule', { rule: c.block.rule }) : undefined}
      actions={actions}
      waitingNote={busy ? t('settings.connectors.signIn.note') : hosted && retry === undefined ? t('settings.connectors.claudeAi.connect.note') : undefined}
      error={error ?? undefined}
    />
  );
  return (
    <>
      {row}
      {need ? <ClaudeFix need={need} onDone={() => (setNeed(undefined), setError(null))} /> : null}
    </>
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

type Outcome = { kind: 'sent' } | { kind: 'error'; text: string } | null;

/** One department: its connectors (each with "Request removal"), the advisory note and the request form. */
function DepartmentBlock({ orgId, orgName, activeOrgId, cosName, dept, info }: { orgId: string; orgName: string; activeOrgId: string | null; cosName: string; dept: ConnectorDepartment; info: ConnectorsInfo }) {
  const chips = connectorChips(dept);
  const options = offerable(info.available, dept);
  const [form, setForm] = useState<{ pattern: string; reason: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const name = stripMarkdown(dept.displayName);

  const send = (text: string, key: string, done?: () => void) => {
    if (busy !== null) return;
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

  const formNode = form ? (
    options.length === 0 ? (
      <>
        <ConnectorsNote>{t('settings.connectors.form.none')}</ConnectorsNote>
        <div>
          <Button size="sm" variant="ghost" onClick={() => setForm(null)}>
            {t('settings.connectors.form.cancel')}
          </Button>
        </div>
      </>
    ) : (
      <RequestConnectorForm
        connectorLabel={t('settings.connectors.form.pattern')}
        connectors={options.map((o) => o.pattern)}
        connector={pattern}
        reasonLabel={t('settings.connectors.form.reason')}
        reasonPlaceholder={t('settings.connectors.form.reasonPlaceholder', { department: name })}
        reason={form.reason.slice(0, REASON_MAX)}
        sendLabel={t('settings.connectors.form.send', { cosName })}
        sendingLabel={t('settings.connectors.form.sending')}
        sending={busy === 'grant'}
        cancelLabel={t('settings.connectors.form.cancel')}
        onChange={(field, value) => setForm({ ...form, [field === 'connector' ? 'pattern' : 'reason']: value })}
        onSend={() => {
          if (reason && busy === null) send(grantMessage(dept, pattern, reason), 'grant', () => setForm(null));
        }}
        onCancel={() => busy !== 'grant' && setForm(null)}
      />
    )
  ) : undefined;

  return (
    <DepartmentConnectors
      name={name}
      agentText={t('settings.connectors.agentLine', { agent: dept.agent })}
      locked={dept.mcpLock !== null ? { chip: t('settings.connectors.deptLocked'), text: t(dept.mcpLock === 'all-tools' ? 'settings.connectors.lockedAllTools' : 'settings.connectors.lockedNoToolsLine') } : undefined}
      advisoryNote={dept.advisory ? t('settings.connectors.advisory') : undefined}
      granted={chips.map((c) => ({
        pattern: c.pattern,
        mismatch: [c.notInAgentFile ? t('settings.connectors.notInAgentFile') : '', c.notInOrgYaml ? t('settings.connectors.notInOrgYaml') : ''].filter(Boolean).join(', ') || undefined,
        removeLabel: t('settings.connectors.removeRequest'),
        removeAriaLabel: t('settings.connectors.removeRequestLabel', { pattern: c.pattern, department: name }),
        onRemove: () => send(removeMessage(dept, c.pattern), `remove|${c.pattern}`),
      }))}
      emptyText={t('settings.connectors.none')}
      requestLabel={t('settings.connectors.request')}
      onRequest={open}
      form={formNode}
      sent={outcome?.kind === 'sent' ? sentNote({ cosName, orgName, orgId, activeOrgId }) : undefined}
      failed={outcome?.kind === 'error' ? outcome.text : undefined}
    />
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
  const need = outcome && !outcome.ok ? outcome.claude : undefined;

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

  const formValues: AddConnectorFormProps['values'] | null = form && { name: form.name, type: form.transport, command: form.command, args: form.args, env: form.env, address: form.url, headers: form.headers };
  const changeField: NonNullable<AddConnectorFormProps['onChange']> = (field, value) => {
    if (!form) return;
    if (field === 'type') setForm({ ...form, transport: value as ConnectorForm['transport'] });
    else if (field === 'address') setForm({ ...form, url: value });
    else setForm({ ...form, [field]: value });
  };

  return (
    <ConnectorsGroup title={t('settings.connectors.edit')}>
      <ConnectorsNote>{t('settings.connectors.edit.note')}</ConnectorsNote>
      <ConnectorsNote>{t('settings.connectors.edit.decision', { cosName })}</ConnectorsNote>
      {local.length === 0 ? (
        <ConnectorsNote>{t('settings.connectors.edit.none')}</ConnectorsNote>
      ) : (
        <ConnectorsList label={t('settings.connectors.edit')}>
          {local.map((c) => (
            <LocalConnectorRow
              key={c.name}
              name={c.name}
              typeLabel={typeLabel(c.transport)}
              target={c.target ?? ''}
              removeLabel={t('settings.connectors.edit.remove')}
              removeAriaLabel={t('settings.connectors.edit.removeLabel', { name: c.name })}
              onRemove={() => !busy && askRemove(c)}
            />
          ))}
        </ConnectorsList>
      )}
      {form && formValues ? (
        <AddConnectorForm
          kind={form.transport === 'stdio' ? 'command' : 'remote'}
          labels={{
            name: t('settings.connectors.edit.name'),
            type: t('settings.connectors.edit.type'),
            typeOptions: (['stdio', 'http', 'sse'] as const).map((k) => ({ value: k, label: typeLabel(k) })),
            command: t('settings.connectors.edit.command'),
            args: t('settings.connectors.edit.args'),
            env: t('settings.connectors.edit.env'),
            address: t('settings.connectors.edit.url'),
            headers: t('settings.connectors.edit.headers'),
            review: t('settings.connectors.edit.review'),
            cancel: t('settings.connectors.edit.cancel'),
          }}
          values={formValues}
          onChange={changeField}
          secretWarning={form.transport === 'stdio' && looksLikeSecret(form.command, form.args.split(/\r?\n/)) ? t('settings.connectors.edit.secretWarning') : undefined}
          error={formError ?? undefined}
          onReview={() => !busy && review()}
          onCancel={() => {
            setForm(null);
            setFormError(null);
          }}
        />
      ) : (
        <div>
          <Button
            size="sm"
            variant="ghost"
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
      {outcome?.ok && <ConnectorsNote role="status">{t(`settings.connectors.edit.done.${outcome.restart}`)}</ConnectorsNote>}
      {outcome && !outcome.ok && !confirm && !formError && <ConnectorsNote role="alert">{outcome.error}</ConnectorsNote>}
      {need && <ClaudeFix need={need} onDone={() => (setOutcome(null), setFormError(null))} />}
      <ConnectorConfirmDialog
        open={confirm !== null}
        kind={body?.kind ?? 'add'}
        title={body?.kind === 'remove' ? t('settings.connectors.confirm.removeTitle', { name: body.connector.name }) : t('settings.connectors.confirm.addTitle')}
        facts={
          body
            ? (body.kind === 'remove'
                ? [t('settings.connectors.confirm.name', { name: body.connector.name }), t('settings.connectors.confirm.type', { type: typeLabel(body.connector.transport) }), body.connector.target ?? '']
                : addSummary(body.spec)
              ).filter((x) => x)
            : []
        }
        note={body?.kind === 'remove' ? t('settings.connectors.confirm.removeBody') : t('settings.connectors.confirm.addBody')}
        cancelLabel={t('settings.connectors.edit.cancel')}
        confirmLabel={body?.kind === 'remove' ? t('settings.connectors.confirm.remove') : t('settings.connectors.confirm.add')}
        busy={busy}
        busyLabel={t('settings.connectors.confirm.working')}
        onConfirm={go}
        onCancel={() => !busy && setConfirm(null)}
      />
    </ConnectorsGroup>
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
    <ConnectorsGroup title={t('settings.connectors.catalog')} note={t('settings.connectors.catalog.note')}>
      <ConnectorsList label={t('settings.connectors.catalog')}>
        {CONNECTOR_CATALOG.map((e) => {
          const mine = outcome?.id === e.id ? outcome.result : null;
          const failure = mine && !mine.ok ? mine : null;
          const elsewhere = failure?.connectOnClaudeAi === true;
          const again = failure?.retry === true;
          // A failed or running sign-in leaves the server added: that alone is not "Connected".
          const unsigned = failure?.retry !== undefined || busyId === e.id;
          return (
            <CatalogRow
              key={e.id}
              name={e.name}
              blurb={t(e.blurbKey)}
              connected={isCatalogConnected(e, unsigned ? [] : local, loaded)}
              connectedLabel={t('settings.connectors.catalog.connected')}
              connectLabel={t(elsewhere ? 'settings.connectors.claudeAi.connect' : again ? 'settings.tryAgain' : 'settings.connectors.catalog.connect')}
              connectAriaLabel={t(elsewhere ? 'settings.connectors.claudeAi.connect.label' : again ? 'settings.connectors.catalog.retry.label' : 'settings.connectors.catalog.connect.label', { name: e.name })}
              waiting={busyId === e.id}
              waitingLabel={t('settings.connectors.catalog.working')}
              disabled={busyId !== null || (failure?.retry === false && !elsewhere)}
              error={failure?.error}
              progress={mine?.ok ? t(`settings.connectors.edit.done.${mine.restart}`) : undefined}
              onConnect={() => (elsewhere ? void api().openExternal(CLAUDE_AI_CONNECTORS_URL) : connect(e.id))}
            />
          );
        })}
      </ConnectorsList>
      {outcome && !outcome.result.ok && outcome.result.claude && <ClaudeFix need={outcome.result.claude} onDone={() => setOutcome(null)} />}
    </ConnectorsGroup>
  );
}

/**
 * claude.ai connectors in this org's chats: sign in, turn off for this org, remove on claude.ai; the ones turned off for this org
 * with "Turn on"; and a form that adds a connector to the claude.ai account (behind a confirmation: it reaches every app of the account).
 */
function ClaudeAiBlock({ orgId, loaded, turnedOff }: { orgId: string; loaded: LoadedConnector[]; turnedOff: string[] }) {
  const [form, setForm] = useState({ name: '', url: '' });
  const [formError, setFormError] = useState<string | null>(null);
  // The refusal is one that only claude.ai can solve.
  const [onSite, setOnSite] = useState(false);
  const [confirm, setConfirm] = useState<{ name: string; url: string } | null>(null);
  const [need, setNeed] = useState<ClaudeNeed>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Extract<ClaudeAiAddResult, { ok: true }> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const review = () => {
    const v = validateWebSpec(form);
    if (!v.ok) return setFormError(v.error);
    setFormError(null);
    setOnSite(false);
    setPending(null);
    setNeed(undefined);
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
        } else {
          setFormError(r.error);
          setNeed(r.claude);
          setOnSite(r.connectOnClaudeAi === true);
        }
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
    <ConnectorsGroup level={5} title={t('settings.connectors.claudeAiBlock')} note={t('settings.connectors.claudeAiBlock.note')}>
      {loaded.length === 0 ? (
        <ConnectorsNote>{t('settings.connectors.claudeAiBlock.none')}</ConnectorsNote>
      ) : (
        <ConnectorsList label={t('settings.connectors.claudeAiBlock')}>
          {loaded.map((c) => (
            <LoadedRow key={c.name} c={c} orgId={orgId} local={[]} />
          ))}
        </ConnectorsList>
      )}
      <ConnectorsGroup level={5} title={t('settings.connectors.claudeAi.turnedOff')}>
        {turnedOff.length === 0 ? (
          <ConnectorsNote>{t('settings.connectors.claudeAi.turnedOff.none')}</ConnectorsNote>
        ) : (
          <ConnectorsList label={t('settings.connectors.claudeAi.turnedOff')}>
            {turnedOff.map((n) => (
              <TurnedOff key={n} orgId={orgId} name={n} />
            ))}
          </ConnectorsList>
        )}
      </ConnectorsGroup>
      <ConnectorsGroup level={5} title={t('settings.connectors.claudeAiAdd')} note={t('settings.connectors.claudeAiAdd.note')}>
        <form
          className="conn-form"
          onSubmit={(e) => {
            e.preventDefault();
            review();
          }}
        >
          <FormField label={t('settings.connectors.claudeAiAdd.name')}>
            {(control) => <TextInput {...control} maxLength={64} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
          </FormField>
          <FormField label={t('settings.connectors.claudeAiAdd.url')} error={formError ?? undefined}>
            {(control) => <TextInput {...control} variant="code" spellCheck={false} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />}
          </FormField>
          <div className="conn-actions">
            <Button type="submit" variant="primary" disabled={busy || !form.name.trim() || !form.url.trim()}>
              {t('settings.connectors.claudeAiAdd')}
            </Button>
            {onSite && (
              <Button onClick={() => void api().openExternal(CLAUDE_AI_CONNECTORS_URL)}>{t('settings.connectors.openClaudeAi')}</Button>
            )}
          </div>
        </form>
        {need && <ClaudeFix need={need} onDone={() => (setNeed(undefined), setFormError(null))} />}
        {pending && (
          <div role="status" className="conn-form">
            <ConnectorsNote>{t(pending.confirmUrl ? 'settings.connectors.claudeAiAdd.pending' : 'settings.connectors.claudeAiAdd.pendingNoLink', { check: t('settings.connectors.claudeAiAdd.again') })}</ConnectorsNote>
            <div className="conn-actions">
              <Button size="sm" loading={checking} onClick={check}>
                {checking ? t('settings.connectors.claudeAiAdd.checking') : t('settings.connectors.claudeAiAdd.again')}
              </Button>
              {pending.confirmUrl && (
                <Button size="sm" variant="ghost" onClick={() => void api().openExternal(pending.confirmUrl as string)}>
                  {t('settings.connectors.claudeAiAdd.reopen')}
                </Button>
              )}
            </div>
            {checkError && <ConnectorsNote role="alert">{checkError}</ConnectorsNote>}
          </div>
        )}
      </ConnectorsGroup>
      <ConnectorConfirmDialog
        open={confirm !== null}
        kind="add"
        title={t('settings.connectors.claudeAiAdd.confirmTitle', { name: confirm?.name ?? '' })}
        facts={confirm ? [t('settings.connectors.confirm.name', { name: confirm.name }), t('settings.connectors.confirm.url', { url: redactUrl(confirm.url) })] : []}
        note={t('settings.connectors.claudeAiAdd.confirmBody')}
        cancelLabel={t('settings.connectors.edit.cancel')}
        confirmLabel={t('settings.connectors.claudeAiAdd.confirm')}
        busy={busy}
        busyLabel={t('settings.connectors.claudeAiAdd.working')}
        onConfirm={go}
        onCancel={() => !busy && setConfirm(null)}
      />
    </ConnectorsGroup>
  );
}

/** A claude.ai connector turned off for this org, with "Turn on". */
function TurnedOff({ orgId, name }: { orgId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <TurnedOffRow name={name} turnOnLabel={t('settings.connectors.claudeAi.on')} turnOnAriaLabel={t('settings.connectors.claudeAi.on.label', { name })} onTurnOn={() => !busy && setOff(orgId, name, false, setBusy, setError)} />
      {error && (
        <li>
          <ConnectorsNote role="alert">{error}</ConnectorsNote>
        </li>
      )}
    </>
  );
}
