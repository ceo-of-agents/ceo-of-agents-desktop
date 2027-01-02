import { Banner, PrereqBanner as ShellPrereqBanner, type PrereqCheck } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { PluginActionState, PrereqFixStates, PrereqStatus, SignInState } from '../shared/types';
import { useClaudeUpdateRun } from './claude-update-run';
import { Details, OpenLinks } from './command-box';
import { isBlocking } from './logic';
import { prereqChecklist } from './prereq-checklist';
import { IDLE_FIXES } from './prereq-fix-view';
import { PrereqFixProgress } from './PrereqFixProgress';
import { SignInHelp } from './SignInHelp';

interface Props {
  orgId: string;
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  /** The installs of Claude Code and Git. */
  fixes?: PrereqFixStates;
  /** Claude Code is being updated from somewhere else (the top bar, Settings). */
  updateRunning?: boolean;
  /** The app's one "Update for me" run, shared with the notice above the composer; its own when absent. */
  update?: ReturnType<typeof useClaudeUpdateRun>;
  onRecheck(): void;
}

/** "Work is paused" is said only when a check that pauses it fails (a failing Python does not). */
export const bannerTitleKey = (p: PrereqStatus): string => (isBlocking(p) ? 'prereq.banner.title' : 'prereq.banner.python.title');

/**
 * Shown at the top of an org whose checks passed before and now fail: the org stays in view, sending is paused.
 * Each failing check says the same thing as the Get ready screen (same row builder).
 */
export function PrereqBanner({ orgId, prereq, signIn, pluginAction, fixes = IDLE_FIXES, updateRunning, update: shared, onRecheck }: Props) {
  const own = useClaudeUpdateRun(onRecheck);
  const update = shared ?? own;
  const { checks: failed, installs } = prereqChecklist({ orgId, prereq, signIn, pluginAction, fixes, update: { running: update.updating || !!updateRunning, run: update.run } });
  const failing = new Set<string>(failed.map((c) => c.id));
  const checks: PrereqCheck[] = failed.map(({ id, text, action }) => ({
    id,
    text,
    ...(action ? { actionLabel: action.label, actionLoadingLabel: action.loadingLabel, actionLoading: action.loading, onAction: action.run } : {}),
  }));
  return (
    <OpenLinks>
      <div className="prereq-banner">
        <ShellPrereqBanner title={t(bannerTitleKey(prereq))} checks={checks} checkAgainLabel={t('prereq.checkAgain')} onCheckAgain={onRecheck} />
        {failing.has('signin') && <SignInHelp signIn={signIn} />}
        {failing.has('python') && prereq.python ? <Details detail={prereq.python.detail} /> : null}
        {installs.map(({ id, view }) => (
          <PrereqFixProgress key={id} view={view} heading={t(`prereqFix.${id}.failed`)} withActions />
        ))}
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
