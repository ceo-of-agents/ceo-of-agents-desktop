import { useEffect, useState, type ReactNode } from 'react';
import { Banner, GetReadyScreen, type ReadyAction, type ReadyRow, type ReadyTone } from '@ceo-of-agents/design-system';
import type { PluginActionState, PrereqFixStates, PrereqStatus, SignInState } from '../shared/types';
import { checkAgainVars } from '../shared/button-labels';
import { t, tn } from '../shared/strings';
import { api } from './api';
import { useClaudeUpdateRun } from './claude-update-run';
import { Details, OpenLinks } from './command-box';
import { isLinux, isWindows } from './platform';
import { downloadAppAction, fixRunning, IDLE_FIXES, prereqFixView } from './prereq-fix-view';
import { PrereqFixProgress } from './PrereqFixProgress';
import { requirementRows, requirementsLeft, signInKey, type PluginReady, type Requirement } from './requirements-logic';

interface Props {
  /** The open org, or null before one exists (the create wizard). */
  orgId: string | null;
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  /** The installs of Claude Code and Git. */
  fixes?: PrereqFixStates;
  /** Claude Code is being updated from somewhere else (the top bar, Settings). */
  updateRunning?: boolean;
  onRecheck(): void;
  /** The wizard's add-on row: runs the same check as "Check again". */
  onRetry?(): void;
  /** Without an org: whether the plugin's catalog could be read (null while it is being read). Absent: the open org's plugin status is used. */
  pluginReady?: PluginReady | null;
  title?: string;
  subtitle?: string;
  /** Inside the wizard: the screen drops its page frame. */
  embedded?: boolean;
}

/** Longest wait for a recheck before the rows stop saying "Checking…" (a failed check never changes the status). */
const RECHECK_MAX_MS = 8000;

/** The actions of a failed add-on row without an org: "Try again", and "Download the app" when the download is the fix. */
function pluginFailureActions(download: boolean | undefined, onRetry: (() => void) | undefined): ReadyAction[] {
  return [
    ...(onRetry ? [{ id: 'retry', label: t('prereq.plugin.tryAgain'), onClick: onRetry }] : []),
    ...(download ? [{ ...downloadAppAction('download'), ghost: true }] : []),
  ];
}

/** The text of a failed install, for "Copy details". */
const failureText = (a: PluginActionState): string => [a.error, a.detail].filter(Boolean).join('\n');

/** The wizard's Get ready when the check itself failed before any status came back: one failed add-on row and "Check again". */
export function GetReadyFailure({ message, detail, onRetry, title, subtitle, embedded }: { message: string; detail: string; onRetry(): void; title: string; subtitle: string; embedded?: boolean }) {
  const row: ReadyRow = {
    id: 'plugin',
    tone: 'failed',
    purpose: t('req.plugin.purpose'),
    text: message,
    stateWord: t('prereq.status.failed'),
    actions: pluginFailureActions(false, onRetry),
    children: <Details detail={detail} />,
  };
  return (
    <OpenLinks>
      <GetReadyScreen title={title} subtitle={subtitle} rows={[row]} status="" checkAgainLabel={t('prereq.checkAgain')} onCheckAgain={onRetry} embedded={embedded} />
    </OpenLinks>
  );
}

/** The wizard's Get ready while the first check runs: skeleton rows (a failed check becomes a failed row, never an endless skeleton). */
export function GetReadyLoading({ title, subtitle, embedded }: { title: string; subtitle: string; embedded?: boolean }) {
  return <GetReadyScreen title={title} subtitle={subtitle} rows={[]} status="" checkAgainLabel={t('prereq.checkAgain')} loading loadingLabel={t('createOrg.loading')} embedded={embedded} />;
}

export function Prereqs({ orgId, prereq, signIn, pluginAction, fixes = IDLE_FIXES, updateRunning, onRecheck, onRetry, pluginReady, title, subtitle, embedded }: Props) {
  const [rechecking, setRechecking] = useState(false);
  const windows = isWindows();
  const linux = isLinux();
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
  // "Update for me": on success the whole list is checked again.
  const update = useClaudeUpdateRun(recheck);
  const installing = pluginAction?.running && pluginAction.action === 'install';
  const failedAction = pluginAction?.error && !pluginAction.background ? pluginAction : null;
  const installKey = failedAction ? 'prereq.plugin.tryAgain' : 'prereq.plugin.install';
  const reqs = requirementRows({ prereq, signIn, pluginAction, rechecking, windows, linux, pluginReady, installKey });
  const left = requirementsLeft(reqs).length;
  const words = (r: Requirement) => (r.statusKey ? t(r.statusKey) : r.id === 'signin' && r.mark === 'checking' && signIn.running ? t('prereq.signIn.signingIn') : t(`prereq.status.${r.mark}`));
  const toneOf = (r: Requirement): ReadyTone => (r.id === 'signin' && signIn.running ? 'signing-in' : r.mark);
  const text = (r: Requirement) => t(r.textKey, r.textVars);
  /** A failed update or install: what went wrong, and the raw reason behind "Show details". */
  const failure = (message: string, detail: string | null | undefined): ReactNode => (
    <>
      <Banner tone="danger">{message}</Banner>
      {detail ? <Details detail={detail} /> : null}
    </>
  );

  const rowFor = (r: Requirement): ReadyRow => {
    const base = { id: r.id, tone: toneOf(r), purpose: t(r.purposeKey), stateWord: r.optional ? t('prereq.status.optional') : words(r) };
    if (r.id === 'claude' || r.id === 'git') {
      const claude = r.id === 'claude';
      const state = fixes[r.id === 'git' ? 'git' : 'claude'];
      const running = fixRunning(state);
      // A finished row says nothing about an install that failed earlier.
      const view = running || (r.fix && r.mark !== 'done') ? prereqFixView({ id: claude ? 'claude' : 'git', state, installKey: r.fixKey, windows, held: claude && (update.updating || updateRunning) }) : null;
      const actions: ReadyAction[] = [
        ...(view?.actions ?? []),
        ...(r.canRun && !running ? [{ id: 'update', label: t('req.claude.updateForMe'), loadingLabel: t('req.claude.updating'), loading: update.updating || updateRunning, onClick: update.run }] : []),
        ...(r.download && !running ? [downloadAppAction('download-claude')] : []),
      ];
      // What the button does is said only while that button is there to click.
      const offered = r.canRun ? !running : !!view?.actions.length && !running && !view.failure;
      const raw = r.command ?? r.detail;
      return {
        ...base,
        tone: running ? 'checking' : base.tone,
        stateWord: view?.stateWordKey ? t(view.stateWordKey) : base.stateWord,
        text: text(r),
        hints: offered ? r.hintKeys?.map((k) => t(k, r.textVars)) : undefined,
        actions: actions.length ? actions : undefined,
        children: (
          <>
            {view ? <PrereqFixProgress view={view} /> : null}
            {claude && update.failure && !running ? failure(update.failure.error, update.failure.detail) : null}
            {raw && !view?.failure && !(claude && update.failure) ? <Details detail={raw} /> : null}
          </>
        ),
      };
    }
    if (r.id === 'signin') {
      if (signIn.running) {
        return {
          ...base,
          text: signIn.url ? t('prereq.signIn.link') : t('prereq.signIn.starting'),
          hints: [t(windows ? 'signin.pasteCodeHintWindows' : 'signin.pasteCodeHint', { open: t('prereq.signIn.openTerminalWindows') })],
          link: signIn.url ? { label: signIn.url, href: signIn.url } : undefined,
          actions: [
            { id: 'terminal', label: t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal'), onClick: () => void api().openTerminal() },
            { id: 'cancel', label: t('prereq.cancel'), ghost: true, onClick: () => void api().cancelSignIn() },
          ],
        };
      }
      return {
        ...base,
        text: text(r),
        actions: prereq.signedIn === false ? [{ id: 'signin', label: t(signInKey(signIn)), onClick: () => void api().signIn() }] : undefined,
        children: signIn.error ? <Banner tone="danger">{signIn.error}</Banner> : undefined,
      };
    }
    if (r.id === 'plugin') {
      const plugin = prereq.plugin;
      const hints = [plugin?.installed ? t('prereq.plugin.version', { version: plugin.installed }) : '', plugin?.belowMinimum ? t('prereq.plugin.minimum', { minimum: plugin.minimum }) : ''].filter(Boolean);
      const own: ReadyAction[] =
        orgId && plugin && plugin.state !== 'ok'
          ? [{ id: 'install', label: t(installKey), loadingLabel: t('prereq.plugin.installing'), loading: installing, onClick: () => void api().installPlugin(orgId) }]
          : [];
      // An install that failed also offers a fresh copy of the app.
      if (own.length && failedAction?.action === 'install') own.push({ ...downloadAppAction('download'), ghost: true });
      const actions = r.retry ? pluginFailureActions(r.download, onRetry ?? recheck) : own;
      return {
        ...base,
        text: text(r),
        hints: hints.length ? hints : undefined,
        actions: actions.length ? actions : undefined,
        children: r.retry ? (r.detail ? <Details detail={r.detail} /> : undefined) : failedAction ? failure(failedAction.error ?? '', failureText(failedAction)) : undefined,
      };
    }
    if (r.id === 'python') {
      return { ...base, text: text(r), actions: [downloadAppAction('download-python')], children: r.detail ? <Details detail={r.detail} /> : undefined };
    }
    return { ...base, text: text(r) };
  };

  return (
    <OpenLinks>
      <GetReadyScreen
        title={title ?? t('prereq.title')}
        subtitle={subtitle ?? t('prereq.subtitle', checkAgainVars())}
        rows={reqs.map(rowFor)}
        // One "Check again" for the whole list: the first row that needs you carries the screen's one primary (Sign in, Install, Update for me, Try again).
        status={left > 0 ? tn('req.left', left) : t('req.allReady')}
        checkAgainLabel={t('prereq.checkAgain')}
        onCheckAgain={recheck}
        checkingAgain={rechecking}
        embedded={embedded}
      />
    </OpenLinks>
  );
}
