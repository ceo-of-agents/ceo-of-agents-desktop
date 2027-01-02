// What each failing check says and the one thing that fixes it: one computation for the banner of an open org, the notice
// above the composer and the "Sign in" notice of other views. Pure, but for the calls its actions make.
import { t } from '../shared/strings';
import type { PluginActionState, PrereqFixStates, PrereqStatus, SignInState } from '../shared/types';
import { api } from './api';
import { prereqChecks, type PrereqId } from './logic';
import { isLinux, isWindows } from './platform';
import { downloadAppAction, fixRunning, prereqFixView, type FixView } from './prereq-fix-view';
import { requirementRows, signInKey } from './requirements-logic';

export interface CheckAction {
  label: string;
  loadingLabel?: string;
  loading?: boolean;
  run(): void;
}

export interface FailingCheck {
  id: PrereqId;
  /** What is wrong, with the lines that say what the banner's button does. */
  text: string;
  /** What is wrong, without them. */
  short: string;
  /** The banner's button. */
  action?: CheckAction;
  /** The button of a short notice: also while the fix runs (loading) and after it failed (the next step), where the banner draws them elsewhere. */
  fix?: CheckAction;
}

export interface ChecklistInput {
  orgId: string | null;
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  fixes: PrereqFixStates;
  /** `claude update` from here or from elsewhere: `running` says so, `run` is "Update for me". */
  update: { running: boolean; run(): void };
}

export function prereqChecklist({ orgId, prereq, signIn, pluginAction, fixes, update }: ChecklistInput): { checks: FailingCheck[]; installs: { id: 'claude' | 'git'; view: FixView }[] } {
  const windows = isWindows();
  const failing = new Set<string>(prereqChecks(prereq).filter((c) => c.ok === false).map((c) => c.id));
  const rows = requirementRows({ prereq, signIn, pluginAction, rechecking: false, windows, linux: isLinux() }).filter((r) => failing.has(r.id));
  const installs: { id: 'claude' | 'git'; view: FixView }[] = [];
  const checks = rows.map((r): FailingCheck => {
    const id = r.id === 'claude' || r.id === 'git' ? r.id : null;
    const state = id ? fixes[id] : null;
    const running = !!state && fixRunning(state);
    const view = id && state && (running || r.fix) ? prereqFixView({ id, state, installKey: r.fixKey, windows, held: id === 'claude' && update.running }) : null;
    if (id && view) installs.push({ id, view });
    // The button is said only while it is there; after a failure its place is taken by the next step, under the checks.
    const offered = r.canRun ? !running : !!view?.actions.length && !running && !view.failure;
    const check = {
      id: r.id as PrereqId,
      text: [t(r.textKey, r.textVars), ...(offered ? (r.hintKeys ?? []).map((k) => t(k, r.textVars)) : [])].join(' '),
      // The sign-in row's own text names its button in a second sentence.
      short: r.id === 'signin' ? t('req.signin.no.noButton') : t(r.textKey, r.textVars),
    };
    const both = (a: CheckAction): FailingCheck => ({ ...check, action: a, fix: a });
    const step = view?.actions[0];
    if (step) {
      const a: CheckAction = { label: step.label, loadingLabel: step.loadingLabel, loading: step.loading, run: step.onClick };
      return view.failure ? { ...check, fix: a } : both(a);
    }
    if (r.canRun && !running) {
      return both({ label: t('req.claude.updateForMe'), loadingLabel: t('req.claude.updating'), loading: update.running, run: update.run });
    }
    if (r.download && !running) {
      const app = downloadAppAction('download-claude');
      return both({ label: app.label, run: app.onClick });
    }
    if (r.id === 'signin') {
      const a: CheckAction = { label: t(signInKey(signIn)), run: () => void api().signIn() };
      return signIn.running ? { ...check, fix: { ...a, loadingLabel: t('prereq.signIn.signingIn'), loading: true } } : both(a);
    }
    if (r.id === 'plugin' && orgId && prereq.plugin && prereq.plugin.state !== 'ok') {
      return both({
        label: t('prereq.plugin.install'),
        loadingLabel: t('prereq.plugin.installing'),
        loading: !!pluginAction?.running && pluginAction.action === 'install',
        run: () => void api().installPlugin(orgId),
      });
    }
    return check;
  });
  return { checks, installs };
}
