import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ClaudeUpdateResult, PluginActionState, PrereqStatus, SignInState } from '../shared/types';
import { t, tn } from '../shared/strings';
import { api } from './api';
import { writeClipboard } from './copy-logic';
import { Check, X } from './icons';
import { isWindows } from './platform';
import { type PrereqMark } from './panel-logic';
import { APP_DOWNLOAD_URL, requirementRows, requirementsLeft, type PluginReady, type Requirement } from './requirements-logic';
import { Button } from './ui/Button';
import { Spinner } from './ui/Spinner';
import { CommandFix } from './CommandFix';
import { gitFixCommand } from './git-fix';

interface Props {
  /** The open org, or null before one exists (the create wizard). */
  orgId: string | null;
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  onRecheck(): void;
  /** The wizard's add-on row: runs the same check as "Check again". */
  onRetry?(): void;
  /** Without an org: whether the plugin's catalog could be read (null while it is being read). Absent: the open org's plugin status is used. */
  pluginReady?: PluginReady | null;
  title?: string;
  subtitle?: string;
}

/** Longest wait for a recheck before the rows stop saying "Checking…" (a failed check never changes the status). */
const RECHECK_MAX_MS = 8000;

type Shown = PrereqMark | 'optional';

/** The 20 px status mark of a row (5.14). Pops in (240 ms) when a row turns done; never on the first paint. */
function Mark({ mark }: { mark: Shown }) {
  const before = useRef<Shown | null>(null);
  const pop = mark === 'done' && before.current !== null && before.current !== 'done';
  useEffect(() => {
    before.current = mark;
  }, [mark]);
  return (
    <span className={`mark20 ${mark}${pop ? ' pop' : ''}`} key={mark} role="img" aria-label={t(`prereq.status.${mark}`)}>
      {mark === 'done' && <Check size={12} strokeWidth={3} />}
      {mark === 'action' && <span className="bang">!</span>}
      {mark === 'failed' && <X size={12} strokeWidth={3} />}
      {mark === 'checking' && <Spinner delay={0} className="lg" />}
    </span>
  );
}

function Row({ mark, words, purpose, children, actions }: { mark: Shown; words: string; purpose: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <li>
      <Mark mark={mark} />
      <div className="check-body">
        <div className="check-purpose">{purpose}</div>
        {children}
        <div className={`check-state ${mark}`}>{words}</div>
      </div>
      {actions}
    </li>
  );
}

/** The text of a failed install, for "Copy details". */
const failureText = (a: PluginActionState): string => [a.error, a.detail].filter(Boolean).join('\n');

/** A failed add-on row without an org: what is wrong, "Try again", "Copy details" and the raw reason behind "Show details". */
export function PluginFailure({ message, detail, download, onRetry }: { message: string; detail: string | null; download?: boolean; onRetry?(): void }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <>
      <div>{message}</div>
      <div className="check-actions">
        {onRetry && <Button variant="primary" small onClick={onRetry}>{t('prereq.plugin.tryAgain')}</Button>}
        {detail && (
          <Button small variant="quiet" onClick={() => void writeClipboard(detail).then((ok) => setCopied(ok ? 'copied' : 'failed'))}>
            {t(copied === 'copied' ? 'prereq.plugin.copied' : copied === 'failed' ? 'copy.failed' : 'prereq.plugin.copyDetails')}
          </Button>
        )}
        {download && (
          <Button small variant="quiet" onClick={() => void api().openExternal(APP_DOWNLOAD_URL)}>
            {t('req.plugin.download')}
          </Button>
        )}
      </div>
      {detail && (
        <details className="req-details">
          <summary>{t('req.plugin.showDetails')}</summary>
          <pre>{detail}</pre>
        </details>
      )}
    </>
  );
}

export function Prereqs({ orgId, prereq, signIn, pluginAction, onRecheck, onRetry, pluginReady, title, subtitle }: Props) {
  const [rechecking, setRechecking] = useState(false);
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [cmdCopied, setCmdCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [updating, setUpdating] = useState(false);
  const [updateFailure, setUpdateFailure] = useState<Extract<ClaudeUpdateResult, { ok: false }> | null>(null);
  const windows = isWindows();
  // A recheck shows "Checking…" on the rows that are not done until the new status arrives.
  useEffect(() => setRechecking(false), [prereq.checkedAt]);
  useEffect(() => {
    if (!rechecking) return;
    const id = setTimeout(() => setRechecking(false), RECHECK_MAX_MS);
    return () => clearTimeout(id);
  }, [rechecking]);
  const recheck = () => {
    setRechecking(true);
    onRecheck();
  };
  // "Update for me": main runs the update; on success the whole list is checked again.
  const updateForMe = () => {
    setUpdating(true);
    setUpdateFailure(null);
    api()
      .updateClaude()
      .then((r) => {
        if (r.ok) recheck();
        else setUpdateFailure(r);
      })
      .catch((e: unknown) => setUpdateFailure({ ok: false, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => setUpdating(false));
  };
  const installing = pluginAction?.running && pluginAction.action === 'install';
  const rows = requirementRows({ prereq, signIn, pluginAction, rechecking, windows, pluginReady });
  const left = requirementsLeft(rows).length;
  const words = (r: Requirement) => (r.statusKey ? t(r.statusKey) : r.id === 'signin' && r.mark === 'checking' && signIn.running ? t('prereq.signIn.signingIn') : t(`prereq.status.${r.mark}`));
  const text = (r: Requirement) => t(r.textKey, r.textVars);
  const linkOf = (r: Requirement) =>
    r.link && (
      <a
        href={r.link.url}
        className="link"
        onClick={(e) => {
          e.preventDefault();
          void api().openExternal(r.link?.url as string);
        }}
      >
        {t(r.link.labelKey)}
      </a>
    );
  const copy = (text: string) => void writeClipboard(text).then((ok) => setCopied(ok ? 'copied' : 'failed'));

  const rowFor = (r: Requirement) => {
    if (r.id === 'claude' && r.update) {
      return (
        <Row key={r.id} mark={r.mark} words={words(r)} purpose={t(r.purposeKey)}>
          <div>{text(r)}</div>
          <div className="hint">{t('req.claude.updateStep')}</div>
          <code className="req-command">{r.update.command}</code>
          <div className="check-actions">
            {r.update.native && (
              <Button variant="primary" small loading={updating} loadingLabel={t('req.claude.updating')} onClick={updateForMe}>{t('req.claude.updateForMe')}</Button>
            )}
            <Button small onClick={() => void writeClipboard(r.update?.command ?? '').then((ok) => setCmdCopied(ok ? 'copied' : 'failed'))}>
              {t(cmdCopied === 'copied' ? 'prereq.plugin.copied' : cmdCopied === 'failed' ? 'copy.failed' : 'req.claude.copyCommand')}
            </Button>
            <Button small variant="quiet" onClick={() => void api().openTerminal()}>{t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal')}</Button>
          </div>
          {updateFailure && (
            <>
              <div className="error-text">{updateFailure.error}</div>
              {updateFailure.detail && (
                <div className="check-actions">
                  <Button small variant="quiet" onClick={() => copy(updateFailure.detail ?? '')}>
                    {t(copied === 'copied' ? 'prereq.plugin.copied' : copied === 'failed' ? 'copy.failed' : 'prereq.plugin.copyDetails')}
                  </Button>
                </div>
              )}
            </>
          )}
          {linkOf(r)}
        </Row>
      );
    }
    if (r.id === 'signin') {
      return (
        <Row
          key={r.id}
          mark={r.mark}
          words={words(r)}
          purpose={t(r.purposeKey)}
          actions={
            signIn.running ? (
              <div className="check-actions">
                <Button small onClick={() => void api().openTerminal()}>{t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal')}</Button>
                <Button small variant="quiet" onClick={() => void api().cancelSignIn()}>{t('prereq.cancel')}</Button>
              </div>
            ) : (
              prereq.signedIn === false && (
                <Button variant="primary" small onClick={() => void api().signIn()}>{t(signIn.error ? 'prereq.signIn.again' : 'prereq.signIn')}</Button>
              )
            )
          }
        >
          {signIn.running ? (
            <>
              {signIn.url ? (
                <a
                  href={signIn.url}
                  className="link"
                  onClick={(e) => {
                    e.preventDefault();
                    void api().openExternal(signIn.url as string);
                  }}
                >
                  {signIn.url}
                </a>
              ) : (
                <span className="muted">{t('prereq.signIn.starting')}</span>
              )}
              <p className="hint">{t(windows ? 'signin.pasteCodeHintWindows' : 'signin.pasteCodeHint')}</p>
            </>
          ) : (
            <>
              <div>{text(r)}</div>
              {signIn.error && <div className="error-text">{signIn.error}</div>}
            </>
          )}
        </Row>
      );
    }
    if (r.id === 'plugin') {
      const failed = pluginAction?.error && !pluginAction.background ? pluginAction : null;
      const plugin = prereq.plugin;
      return (
        <Row
          key={r.id}
          mark={r.mark}
          words={words(r)}
          purpose={t(r.purposeKey)}
          actions={
            orgId &&
            plugin &&
            plugin.state !== 'ok' && (
              <div className="check-actions">
                <Button variant="primary" small loading={installing} loadingLabel={t('prereq.plugin.installing')} onClick={() => void api().installPlugin(orgId)}>
                  {t(failed ? 'prereq.plugin.tryAgain' : 'prereq.plugin.install')}
                </Button>
              </div>
            )
          }
        >
          {r.retry ? <PluginFailure message={text(r)} detail={r.detail ?? null} download={r.download} onRetry={onRetry ?? recheck} /> : <div>{text(r)}</div>}
          {plugin?.installed && <div className="hint">{t('prereq.plugin.version', { version: plugin.installed })}</div>}
          {plugin?.belowMinimum && <div className="hint">{t('prereq.plugin.minimum', { minimum: plugin.minimum })}</div>}
          {failed && (
            <>
              <div className="error-text">{failed.error}</div>
              <div className="check-actions">
                <Button small variant="quiet" onClick={() => copy(failureText(failed))}>
                  {t(copied === 'copied' ? 'prereq.plugin.copied' : copied === 'failed' ? 'copy.failed' : 'prereq.plugin.copyDetails')}
                </Button>
              </div>
            </>
          )}
        </Row>
      );
    }
    const gitCommand = r.id === 'git' ? gitFixCommand(prereq.git) : null;
    return (
      <Row key={r.id} mark={r.mark} words={r.optional ? t('prereq.status.optional') : words(r)} purpose={t(r.purposeKey)}>
        <div>{text(r)}</div>
        {gitCommand && <CommandFix command={gitCommand} />}
        {linkOf(r)}
      </Row>
    );
  };

  return (
    <div className="prereqs">
      <h1>{title ?? t('prereq.title')}</h1>
      <p className="muted">{subtitle ?? t('prereq.subtitle')}</p>
      <ul className="checklist">{rows.map(rowFor)}</ul>
      {/* One "Check again" for the whole list: the rows that need you carry their own primary (Sign in, Install). */}
      <div className="prereqs-foot">
        <span className="muted check-left" role="status">
          {left > 0 ? tn('req.left', left) : t('req.allReady')}
        </span>
        <Button onClick={recheck}>{t('prereq.checkAgain')}</Button>
      </div>
    </div>
  );
}
