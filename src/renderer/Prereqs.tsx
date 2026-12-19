import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { Banner, CommandBox, Disclosure, GetReadyScreen, type CommandBoxProps, type ReadyAction, type ReadyRow, type ReadyTone } from '@ceo-of-agents/design-system';
import type { ClaudeUpdateResult, PluginActionState, PrereqStatus, SignInState } from '../shared/types';
import { t, tn } from '../shared/strings';
import { api } from './api';
import { writeClipboard } from './copy-logic';
import { isWindows } from './platform';
import { APP_DOWNLOAD_URL, requirementRows, requirementsLeft, type PluginReady, type Requirement } from './requirements-logic';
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
  /** Inside the wizard: the screen drops its page frame. */
  embedded?: boolean;
}

/** Longest wait for a recheck before the rows stop saying "Checking…" (a failed check never changes the status). */
const RECHECK_MAX_MS = 8000;

/** The app's windows deny new windows, so a link of the screen is opened in the browser through the app instead. */
function OpenLinks({ children }: { children: ReactNode }) {
  const open = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest('a[href]')?.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    void api().openExternal(href);
  };
  return <div onClick={open}>{children}</div>;
}

const commandBox = (command: string, windows: boolean): CommandBoxProps => ({
  command,
  copyLabel: t('req.claude.copyCommand'),
  copiedLabel: t('prereq.plugin.copied'),
  copyFailedLabel: t('copy.failed'),
  terminalLabel: t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal'),
  onOpenTerminal: () => void api().openTerminal(),
  onCopy: writeClipboard,
});

/** The raw reason behind "Show details": a code block with its own copy button. */
function Details({ detail }: { detail: string }) {
  return (
    <Disclosure label={t('req.plugin.showDetails')}>
      <CommandBox command={detail} copyLabel={t('prereq.plugin.copyDetails')} copiedLabel={t('prereq.plugin.copied')} copyFailedLabel={t('copy.failed')} onCopy={writeClipboard} />
    </Disclosure>
  );
}

/** The actions of a failed add-on row without an org: "Try again", and "Download the app" when the download is the fix. */
function pluginFailureActions(download: boolean | undefined, onRetry: (() => void) | undefined): ReadyAction[] {
  return [
    ...(onRetry ? [{ id: 'retry', label: t('prereq.plugin.tryAgain'), onClick: onRetry }] : []),
    ...(download ? [{ id: 'download', label: t('req.plugin.download'), ghost: true, onClick: () => void api().openExternal(APP_DOWNLOAD_URL) }] : []),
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

export function Prereqs({ orgId, prereq, signIn, pluginAction, onRecheck, onRetry, pluginReady, title, subtitle, embedded }: Props) {
  const [rechecking, setRechecking] = useState(false);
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
  const reqs = requirementRows({ prereq, signIn, pluginAction, rechecking, windows, pluginReady });
  const left = requirementsLeft(reqs).length;
  const words = (r: Requirement) => (r.statusKey ? t(r.statusKey) : r.id === 'signin' && r.mark === 'checking' && signIn.running ? t('prereq.signIn.signingIn') : t(`prereq.status.${r.mark}`));
  const toneOf = (r: Requirement): ReadyTone => (r.id === 'signin' && signIn.running ? 'signing-in' : r.mark);
  const text = (r: Requirement) => t(r.textKey, r.textVars);
  const linkOf = (r: Requirement) => (r.link ? { label: t(r.link.labelKey), href: r.link.url } : undefined);
  /** A failed update or install: what went wrong, and the raw reason behind "Show details". */
  const failure = (message: string, detail: string | null | undefined): ReactNode => (
    <>
      <Banner tone="danger">{message}</Banner>
      {detail ? <Details detail={detail} /> : null}
    </>
  );

  const rowFor = (r: Requirement): ReadyRow => {
    const base = { id: r.id, tone: toneOf(r), purpose: t(r.purposeKey), stateWord: r.optional ? t('prereq.status.optional') : words(r) };
    if (r.id === 'claude' && r.update) {
      return {
        ...base,
        text: text(r),
        hints: [t('req.claude.updateStep')],
        command: commandBox(r.update.command, windows),
        actions: r.update.native ? [{ id: 'update', label: t('req.claude.updateForMe'), loadingLabel: t('req.claude.updating'), loading: updating, onClick: updateForMe }] : undefined,
        link: linkOf(r),
        children: updateFailure ? failure(updateFailure.error, updateFailure.detail) : undefined,
      };
    }
    if (r.id === 'signin') {
      if (signIn.running) {
        return {
          ...base,
          text: signIn.url ? t('prereq.signIn.link') : t('prereq.signIn.starting'),
          hints: [t(windows ? 'signin.pasteCodeHintWindows' : 'signin.pasteCodeHint')],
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
        actions: prereq.signedIn === false ? [{ id: 'signin', label: t(signIn.error ? 'prereq.signIn.again' : 'prereq.signIn'), onClick: () => void api().signIn() }] : undefined,
        children: signIn.error ? <Banner tone="danger">{signIn.error}</Banner> : undefined,
      };
    }
    if (r.id === 'plugin') {
      const failed = pluginAction?.error && !pluginAction.background ? pluginAction : null;
      const plugin = prereq.plugin;
      const hints = [plugin?.installed ? t('prereq.plugin.version', { version: plugin.installed }) : '', plugin?.belowMinimum ? t('prereq.plugin.minimum', { minimum: plugin.minimum }) : ''].filter(Boolean);
      const own: ReadyAction[] =
        orgId && plugin && plugin.state !== 'ok'
          ? [{ id: 'install', label: t(failed ? 'prereq.plugin.tryAgain' : 'prereq.plugin.install'), loadingLabel: t('prereq.plugin.installing'), loading: installing, onClick: () => void api().installPlugin(orgId) }]
          : [];
      const actions = r.retry ? pluginFailureActions(r.download, onRetry ?? recheck) : own;
      return {
        ...base,
        text: text(r),
        hints: hints.length ? hints : undefined,
        actions: actions.length ? actions : undefined,
        children: r.retry ? (r.detail ? <Details detail={r.detail} /> : undefined) : failed ? failure(failed.error ?? '', failureText(failed)) : undefined,
      };
    }
    const gitCommand = r.id === 'git' ? gitFixCommand(prereq.git) : null;
    return { ...base, text: text(r), command: gitCommand ? commandBox(gitCommand, windows) : undefined, link: linkOf(r) };
  };

  return (
    <OpenLinks>
      <GetReadyScreen
        title={title ?? t('prereq.title')}
        subtitle={subtitle ?? t('prereq.subtitle')}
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
