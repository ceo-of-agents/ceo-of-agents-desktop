import { Banner, Button, Link, PrereqBanner as ShellPrereqBanner, type PrereqCheck } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { PluginActionState, PrereqStatus, SignInState } from '../shared/types';
import { api } from './api';
import { useClaudeUpdateRun } from './claude-update-run';
import { commandBox, Details, OpenLinks } from './command-box';
import { gitFixCommand } from './git-fix';
import { prereqChecks } from './logic';
import { isWindows } from './platform';
import { requirementRows, signInKey } from './requirements-logic';
import { SignInCode } from './SignInCode';

interface Props {
  orgId: string;
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  /** Claude Code is being updated from somewhere else (the top bar, Settings). */
  updateRunning?: boolean;
  onRecheck(): void;
}

/**
 * Shown at the top of an org whose checks passed before and now fail: the org stays in view, sending is paused.
 * Each failing check says the same thing as the Get ready screen (same row builder).
 */
export function PrereqBanner({ orgId, prereq, signIn, pluginAction, updateRunning, onRecheck }: Props) {
  const update = useClaudeUpdateRun(onRecheck);
  const windows = isWindows();
  const failing = new Set<string>(prereqChecks(prereq).filter((c) => c.ok === false).map((c) => c.id));
  const rows = requirementRows({ prereq, signIn, pluginAction, rechecking: false, windows }).filter((r) => failing.has(r.id));
  const checks: PrereqCheck[] = rows.map((r) => {
    const gitCommand = r.id === 'git' ? gitFixCommand(prereq.git) : null;
    const command = gitCommand ?? (r.id === 'claude' ? r.update?.command ?? null : null);
    const check: PrereqCheck = {
      id: r.id,
      text: t(r.textKey, r.textVars),
      command: command ? commandBox(command, windows) : undefined,
      linkLabel: r.link ? t(r.link.labelKey) : undefined,
      linkHref: r.link?.url,
    };
    if (r.canRun) {
      return { ...check, actionLabel: t('req.claude.updateForMe'), actionLoadingLabel: t('req.claude.updating'), actionLoading: update.updating || updateRunning, onAction: update.run };
    }
    if (r.id === 'signin' && !signIn.running) {
      return { ...check, actionLabel: t(signInKey(signIn)), onAction: () => void api().signIn() };
    }
    if (r.id === 'plugin' && prereq.plugin && prereq.plugin.state !== 'ok') {
      return {
        ...check,
        actionLabel: t('prereq.plugin.install'),
        actionLoadingLabel: t('prereq.plugin.installing'),
        actionLoading: !!pluginAction?.running && pluginAction.action === 'install',
        onAction: () => void api().installPlugin(orgId),
      };
    }
    return check;
  });
  return (
    <OpenLinks>
      <div className="prereq-banner">
        <ShellPrereqBanner title={t('prereq.banner.title')} checks={checks} checkAgainLabel={t('prereq.checkAgain')} onCheckAgain={onRecheck} />
        {failing.has('signin') && signIn.running && (
          <div className="signin-running">
            <p>{signIn.url ? t('prereq.signIn.link') : t('prereq.signIn.starting')}</p>
            <div className="signin-running__actions">
              <Button size="sm" variant="ghost" onClick={() => void api().cancelSignIn()}>
                {t('prereq.cancel')}
              </Button>
              {signIn.url && (
                <Link href={signIn.url} external>
                  {t('prereq.signIn.openPage')}
                </Link>
              )}
            </div>
            {signIn.codeReady && <SignInCode status={signIn.codeStatus} />}
          </div>
        )}
        {failing.has('signin') && !signIn.running && signIn.error && <Banner tone="danger" role="alert">{signIn.error}</Banner>}
        {update.failure && failing.has('claude') && (
          <>
            <Banner tone="danger" role="alert">{update.failure.error}</Banner>
            {update.failure.detail ? <Details detail={update.failure.detail} /> : null}
          </>
        )}
      </div>
    </OpenLinks>
  );
}
