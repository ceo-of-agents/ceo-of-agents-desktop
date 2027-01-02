// "Install or update Claude Code" where a person is blocked by it. The install is the one of Get ready (prereq-fix.ts); a
// native copy that is too old is updated with "Update for me". One button, with its progress, failure and retry.
import { useContext, useEffect, useRef, useState } from 'react';
import { Banner, Button, CommandBox, Disclosure } from '@ceo-of-agents/design-system';
import { removedByInstall } from '../shared/claude-update';
import { t } from '../shared/strings';
import type { ClaudeNeed, ClaudeUpdateStatus } from '../shared/types';
import { api } from './api';
import { BlockedContext } from './blocked-context';
import { useClaudeManualCheck } from './claude-manual';
import { useClaudeUpdateRun } from './claude-update-run';
import { commandBox, Details } from './command-box';
import { isWindows } from './platform';
import { IDLE_FIXES, prereqFixView, type FixView } from './prereq-fix-view';
import { PrereqFixProgress } from './PrereqFixProgress';

/** The app's one install of Claude Code, as this place shows it. */
export function useClaudeInstall(installKey = 'req.claude.installLatest'): FixView {
  const b = useContext(BlockedContext);
  return prereqFixView({ id: 'claude', state: (b?.fixes ?? IDLE_FIXES).claude, installKey, windows: isWindows(), held: !!b && (b.updateRunning || b.update.updating) });
}

/** Calls `onEnded` when an install that was running here ends well. */
export function useInstallEnded(view: FixView, onEnded?: () => void): void {
  const was = useRef(view.running);
  const call = useRef(onEnded);
  call.current = onEnded;
  useEffect(() => {
    if (was.current && view.succeeded) call.current?.();
    was.current = view.running;
  }, [view.running, view.succeeded]);
}

/** The button, the progress and the failure of the install. After a failure the next step takes the button's place. */
export function ClaudeInstallControls({ view, primary, command }: { view: FixView; primary?: boolean; /** Updates the copy the app cannot update, where there is one. */ command?: string }) {
  const action = view.failure ? undefined : view.actions[0];
  return (
    <>
      <PrereqFixProgress view={view} heading={t('prereqFix.claude.failed')} withActions />
      {!view.running && command && removedByInstall(command) ? <p className="claude-manual-text">{t('claudeUpdate.replaces')}</p> : null}
      {action ? (
        <div>
          <Button size="sm" variant={primary ? 'primary' : undefined} loading={action.loading} onClick={action.onClick}>
            {action.loading && action.loadingLabel ? action.loadingLabel : action.label}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** For a copy the app cannot update: the command for someone who wants to keep that copy, and "Check again". Goes behind "Show details". */
export function ManualClaude({ command }: { command: string }) {
  const { checking, still, check } = useClaudeManualCheck(true);
  return (
    <div className="claude-manual">
      <p className="claude-manual-text">{t('claudeUpdate.command')}</p>
      <CommandBox {...commandBox(command, isWindows())} />
      <p className="claude-manual-text" aria-live="polite">{still ? t('claudeUpdate.still', { current: still }) : ''}</p>
      <div>
        <Button size="sm" variant="quiet" loading={checking} onClick={check}>
          {t('claudeUpdate.checkAgain')}
        </Button>
      </div>
    </div>
  );
}

interface Props {
  need: ClaudeNeed;
  primary?: boolean;
  /** Claude Code is installed or updated: the place can try again. */
  onDone?(): void;
}

export function ClaudeFix({ need, primary, onDone }: Props) {
  const b = useContext(BlockedContext);
  const install = useClaudeInstall(need === 'missing' ? 'req.claude.install' : 'req.claude.installLatest');
  useInstallEnded(install, onDone);
  const [status, setStatus] = useState<ClaudeUpdateStatus | null>(null);
  const update = useClaudeUpdateRun(() => onDone?.());
  useEffect(() => {
    if (need !== 'old') return;
    let live = true;
    void api()
      .getClaudeUpdate()
      .then((s) => live && setStatus(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [need]);
  // Nothing newer to update to: the place is still blocked, unless the version changed meanwhile (updated elsewhere).
  const [noneYet, setNoneYet] = useState(false);
  const had = status?.current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!update.failure) return;
    let live = true;
    void api()
      .getClaudeUpdate()
      .then((s) => {
        if (!live || s.state !== 'upToDate') return;
        if (had && s.current !== had) done.current?.();
        else setNoneYet(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [update.failure, had]);

  // Which button depends on how Claude Code was installed: nothing is offered before that is known.
  if (need === 'old' && !status) return null;
  if (need === 'old' && status!.native) {
    const running = update.updating || !!b?.updateRunning;
    return (
      <div className="claude-fix">
        {noneYet && !running ? (
          <Banner tone="danger" role="alert">{t('claudeUpdate.noneYet')}</Banner>
        ) : update.failure ? (
          <>
            <Banner tone="danger" role="alert">{update.failure.error}</Banner>
            {update.failure.detail ? <Details detail={update.failure.detail} /> : null}
          </>
        ) : null}
        <div>
          <Button size="sm" variant={primary ? 'primary' : undefined} loading={running} onClick={update.run}>
            {t(running ? 'req.claude.updating' : 'req.claude.updateForMe')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="claude-fix">
      <ClaudeInstallControls view={install} primary={primary} command={need === 'old' ? status!.command : undefined} />
      {need === 'old' ? (
        <Disclosure label={t('req.plugin.showDetails')}>
          <ManualClaude command={status!.command} />
        </Disclosure>
      ) : null}
    </div>
  );
}
