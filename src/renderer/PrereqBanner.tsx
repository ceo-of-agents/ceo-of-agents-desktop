import { Banner, PrereqBanner as ShellPrereqBanner, type PrereqCheck } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { PluginActionState, PrereqFixStates, PrereqStatus, SignInState } from '../shared/types';
import { api } from './api';
import { useClaudeUpdateRun } from './claude-update-run';
import { Details, OpenLinks } from './command-box';
import { isBlocking, prereqChecks } from './logic';
import { isLinux, isWindows } from './platform';
import { downloadAppAction, fixRunning, IDLE_FIXES, prereqFixView, type FixView } from './prereq-fix-view';
import { PrereqFixProgress } from './PrereqFixProgress';
import { requirementRows, signInKey } from './requirements-logic';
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
  onRecheck(): void;
}

/** "Work is paused" is said only when a check that pauses it fails (a failing Python does not). */
export const bannerTitleKey = (p: PrereqStatus): string => (isBlocking(p) ? 'prereq.banner.title' : 'prereq.banner.python.title');

/**
 * Shown at the top of an org whose checks passed before and now fail: the org stays in view, sending is paused.
 * Each failing check says the same thing as the Get ready screen (same row builder).
 */
export function PrereqBanner({ orgId, prereq, signIn, pluginAction, fixes = IDLE_FIXES, updateRunning, onRecheck }: Props) {
  const update = useClaudeUpdateRun(onRecheck);
  const windows = isWindows();
  const failing = new Set<string>(prereqChecks(prereq).filter((c) => c.ok === false).map((c) => c.id));
  const rows = requirementRows({ prereq, signIn, pluginAction, rechecking: false, windows, linux: isLinux() }).filter((r) => failing.has(r.id));
  const installs: { id: 'claude' | 'git'; view: FixView }[] = [];
  const checks: PrereqCheck[] = rows.map((r) => {
    const id = r.id === 'claude' || r.id === 'git' ? r.id : null;
    const state = id ? fixes[id] : null;
    const running = !!state && fixRunning(state);
    const claudeUpdating = update.updating || !!updateRunning;
    const view = id && state && (running || r.fix) ? prereqFixView({ id, state, installKey: r.fixKey, windows, held: id === 'claude' && claudeUpdating }) : null;
    if (id && view) installs.push({ id, view });
    // The button is said only while it is there; after a failure its place is taken by the next step, under the checks.
    const offered = r.canRun ? !running : !!view?.actions.length && !running && !view.failure;
    const check: PrereqCheck = { id: r.id, text: [t(r.textKey, r.textVars), ...(offered ? (r.hintKeys ?? []).map((k) => t(k, r.textVars)) : [])].join(' ') };
    const main = view && !view.failure ? view.actions[0] : undefined;
    if (main) return { ...check, actionLabel: main.label, actionLoadingLabel: main.loadingLabel, actionLoading: main.loading, onAction: main.onClick };
    if (r.canRun && !running) {
      return { ...check, actionLabel: t('req.claude.updateForMe'), actionLoadingLabel: t('req.claude.updating'), actionLoading: claudeUpdating, onAction: update.run };
    }
    if (r.download && !running) {
      const app = downloadAppAction('download-claude');
      return { ...check, actionLabel: app.label, onAction: app.onClick };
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
