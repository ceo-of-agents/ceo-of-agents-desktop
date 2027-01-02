import { useContext, useEffect, useRef, useState } from 'react';
import {
  Disclosure,
  Icon,
  HealthPopover,
  TopBar as ShellTopBar,
  UsageChip,
  type AppUpdate,
  type HealthPopoverProps,
  type HealthState,
  type PluginStatus as ShellPluginStatus,
  type UsageTone,
} from '@ceo-of-agents/design-system';
import type { AppUpdateStatus, ClaudeUpdateStatus, HealthStatus, PlanUsage, PluginActionState, PluginStatus } from '../shared/types';
import { panelShortcutText } from './panel-logic';
import { t, tn } from '../shared/strings';
import { api } from './api';
import { claudeUpdateView, type ClaudeUpdateView } from './claude-update-view';
import { ClaudeInstallControls, ManualClaude, useClaudeInstall } from './ClaudeFix';
import { BlockedContext } from './blocked-context';
import { stripMarkdown } from './markdown-safety';
import { appUpdateView, broadRulesCounts, fixRulesMessage, healthLabel, ignoredRulesCounts, leftoverOnly, leftoverStartedLabel, pluginActions, pluginBadgeView, pluginInstallRetry, pluginLabel, shortDateTime } from './logic';
import { downloadAppAction } from './prereq-fix-view';
import { usageView } from './usage-view';
import { isMac } from './platform';

const HEALTH_STATES: Record<HealthStatus['color'], HealthState> = { green: 'ok', yellow: 'attention', orange: 'local', red: 'problem' };

/** Busy per org: the popover is the same component for every org. */
function useBusyOrg(orgId: string): [boolean, (id: string, on: boolean) => void] {
  const [busy, setBusy] = useState<readonly string[]>([]);
  const set = (id: string, on: boolean) => setBusy((ids) => (on ? [...ids, id] : ids.filter((x) => x !== id)));
  return [busy.includes(orgId), set];
}

/** What the health popover shows, from the hq's health: the lead sentence, sync lines, actions, ignored rules and leftover processes. Null until the health is known. */
function useHealthProps(
  orgId: string,
  health: HealthStatus | null,
  cosName: string,
  askFixPending: boolean,
  onAskFix: () => void,
  onAskRules: (message: string) => void,
  open: boolean,
  setOpen: (open: boolean) => void,
  plugin: PluginStatus | null,
  pluginAction: PluginActionState | null,
): HealthPopoverProps | null {
  const blocked = useContext(BlockedContext);
  const [retrying, setRetrying] = useBusyOrg(orgId);
  // By org: the popover is the same component for every org.
  const [failedAgain, setFailedAgain] = useState<string | null>(null);
  const [starting, setStarting] = useBusyOrg(orgId);
  const [historyFailed, setHistoryFailed] = useState<{ orgId: string; reason: 'nested' | 'home' | 'root' | 'failed' } | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [cleanFailed, setCleanFailed] = useState(false);
  const [stopping, setStopping] = useState<number | null>(null);
  const [stopFailed, setStopFailed] = useState<number | null>(null);
  if (!health) return null;

  const syncing = health.syncing;
  const label = syncing ? t('health.label.syncing') : leftoverOnly(health) ? t('health.label.leftover') : healthLabel(health.color);
  const needsSync = health.color === 'yellow' && !leftoverOnly(health);
  const name = t('health.aria', { label });
  const state: HealthState = syncing ? 'syncing' : needsSync ? 'sync' : HEALTH_STATES[health.color];

  const signIn = health.githubSignIn;
  const problem = health.syncProblem;
  const history = historyFailed?.orgId === orgId ? historyFailed.reason : null;
  const syncLines = health.noHistory
    ? [history ? t(`health.history.${history}`) : t('health.history.what')]
    : [
        ...(health.hasRemote ? [tn('health.ahead', health.ahead), tn('health.behind', health.behind)] : []),
        health.lastSyncAt ? t('health.lastSync', { time: shortDateTime(health.lastSyncAt) }) : t('health.neverSynced'),
      ];
  if (signIn?.running) syncLines.push(signIn.code ? t('health.github.code', { code: signIn.code }) : t(signIn.sending ? 'health.github.sending' : 'health.github.waiting'));
  else if (signIn?.error && problem) syncLines.push(t(`health.github.${signIn.error}`));
  else if (failedAgain === orgId && problem && !retrying) syncLines.push(t('health.stillFailing'));

  // "Try again": the automatic push where it is failing, else a sync (which also checks that GitHub answers).
  const tryAgain = (variant: 'primary' | 'quiet') => ({
    id: 'retry',
    label: t('health.tryAgain'),
    loadingLabel: t('health.tryingAgain'),
    loading: retrying,
    variant,
    onClick: () => {
      setRetrying(orgId, true);
      setFailedAgain(null);
      const attempt = health.autoPushFailing && health.color !== 'red' ? api().retryPush(orgId) : api().sync(orgId);
      void attempt
        .then((ok) => setFailedAgain(ok === false ? orgId : null))
        .catch(() => setFailedAgain(orgId))
        .finally(() => setRetrying(orgId, false));
    },
  });
  const ask = () => ({
    id: 'ask',
    label: t('health.askCos', { cosName }),
    loadingLabel: t('waiting.sent', { cosName }),
    loading: askFixPending,
    variant: 'primary' as const,
    onClick: () => {
      setOpen(false);
      onAskFix();
    },
  });

  const actions: NonNullable<HealthPopoverProps['actions']> = [];
  // A problem with the add-on has its own button.
  const addOn = addOnAction(orgId, health, plugin, pluginAction, {
    cosName,
    pending: askFixPending,
    ask: blocked?.askCos && ((message) => {
      setOpen(false);
      blocked.askCos(message);
    }),
  });
  if (health.noHistory) {
    actions.push({
      id: 'history',
      label: history ? t('health.tryAgain') : t('health.history.start'),
      loadingLabel: t('health.history.starting'),
      loading: starting,
      variant: 'primary',
      onClick: () => {
        setStarting(orgId, true);
        setHistoryFailed(null);
        void api()
          .startHistory(orgId)
          .then((r) => setHistoryFailed(r.ok ? null : { orgId, reason: r.reason }))
          .catch(() => setHistoryFailed({ orgId, reason: 'failed' }))
          .finally(() => setStarting(orgId, false));
      },
    });
  } else if (signIn?.running) {
    const code = signIn.code;
    if (code) {
      actions.push({
        id: 'copy',
        label: t(copiedCode === code ? 'health.github.copied' : 'copy.code'),
        variant: 'primary',
        onClick: () => void navigator.clipboard.writeText(code).then(() => setCopiedCode(code), () => undefined),
      });
    }
    if (!signIn.sending) actions.push({ id: 'cancel', label: t('health.github.cancel'), variant: 'quiet', onClick: () => void api().cancelGithubSignIn() });
  } else if (health.conflict) {
    // A conflict needs hands: a retry cannot fix it, so the action asks the chief of staff.
    // Disabled while the request is queued or its turn runs, so a second click cannot send it twice.
    if (needsSync) actions.push({ id: 'sync', label: t('health.sync'), loadingLabel: t('health.syncing'), loading: health.syncing, variant: 'quiet', onClick: () => void api().sync(orgId) });
    actions.push(ask());
  } else if (problem === 'signIn' || problem === 'permission') {
    // A retry alone cannot fix these: sign in where the app can, else ask.
    if (problem === 'signIn' && health.signInOffered) {
      actions.push({ id: 'github', label: t('health.github.signIn'), variant: 'primary', onClick: () => void api().signInGithub(orgId) });
    } else {
      actions.push(ask());
    }
    actions.push(tryAgain('quiet'));
  } else if (problem || health.autoPushFailing) {
    // Sync stays beside a failing push, quiet: it also gets what is on GitHub.
    if (needsSync && health.autoPushFailing) actions.push({ id: 'sync', label: t('health.sync'), loadingLabel: t('health.syncing'), loading: health.syncing, variant: 'quiet', onClick: () => void api().sync(orgId) });
    actions.push(tryAgain('primary'));
  } else if (needsSync) {
    actions.push({ id: 'sync', label: t('health.sync'), loadingLabel: t('health.syncing'), loading: health.syncing, variant: 'primary', onClick: () => void api().sync(orgId) });
  }
  // One primary at most: while the add-on's button is there it is the one, and every other button is quiet.
  if (addOn) {
    for (const a of actions) a.variant = 'quiet';
    actions.push(addOn);
  }

  // Saved permission rules that are too broad for the app to pass on (Claude Code may still apply them): informational, it never changes the indicator.
  const ignored = ignoredRulesCounts(health);
  const broad = broadRulesCounts(health);
  const local = ignored.local + broad.local; // what Clean up removes
  const dropped = health.droppedRules ?? { local: [], project: [] };
  const broadRules = health.broadRules ?? { local: [], project: [] };
  const groups: NonNullable<HealthPopoverProps['rules']>['groups'] = [];
  if (broad.local > 0) groups.push({ heading: t('health.rules.broad.local'), note: t('health.rules.broad.localNote'), rules: broadRules.local });
  if (broad.project > 0) groups.push({ heading: t('health.rules.broad.project'), note: t('health.rules.broad.projectNote', { cosName }), rules: broadRules.project });
  if (ignored.local > 0) groups.push({ heading: t('health.rules.local'), note: t('health.rules.localNote', { cleanUp: t('health.rules.cleanUp') }), rules: dropped.local });
  if (ignored.project > 0) groups.push({ heading: t('health.rules.project'), note: t('health.rules.projectNote', { cosName }), rules: dropped.project });
  if (broadRules.project.length > 0 && broad.project > 0) {
    // The app never edits the committed file: the chief of staff is asked to.
    actions.push({
      id: 'ask-rules',
      label: tn('health.rules.ask', broad.project, { cosName }),
      loadingLabel: t('waiting.sent', { cosName }),
      loading: askFixPending,
      variant: 'quiet',
      onClick: () => {
        setOpen(false);
        onAskRules(fixRulesMessage(broadRules.project));
      },
    });
  }
  const rules: HealthPopoverProps['rules'] =
    ignored.total + broad.total === 0
      ? undefined
      : {
          summary: ignored.total > 0 ? tn('health.rules.line', ignored.total) : tn('health.rules.broad.line', broad.total),
          warning: broad.total > 0 && ignored.total > 0 ? tn('health.rules.broad.line', broad.total) : undefined,
          showLabel: t('health.rules.show'),
          hideLabel: t('health.rules.hide'),
          groups,
          cleanUpLabel: local > 0 ? t('health.rules.cleanUp') : undefined,
          confirmQuestion: tn('health.rules.confirm', local),
          confirmLabel: t('health.rules.confirmYes'),
          confirmingLabel: t('health.rules.removing'),
          cancelLabel: t('health.rules.confirmNo'),
          cleaning,
          error: cleanFailed ? t('health.rules.error') : undefined,
          onCleanUp: () => {
            setCleaning(true);
            setCleanFailed(false);
            api()
              .cleanUpIgnoredRules(orgId)
              .catch(() => setCleanFailed(true))
              .finally(() => setCleaning(false));
          },
        };

  // `claude -p` processes an earlier run of the app left running: one line each with a Stop button (the main process checks the pid again).
  const processes: HealthPopoverProps['processes'] = (health.leftoverProcesses ?? []).map((p) => ({
    id: String(p.pid),
    text: t('health.leftover.line', { pid: String(p.pid), time: leftoverStartedLabel(p.startedAt) }),
    stopLabel: t('health.leftover.stop'),
    stoppingLabel: t('health.leftover.stopping'),
    stopping: stopping === p.pid,
    error: stopFailed === p.pid ? t('health.leftover.error', { pid: String(p.pid) }) : undefined,
    onStop: () => {
      setStopping(p.pid);
      setStopFailed(null);
      api()
        .stopLeftoverProcess(orgId, p.pid)
        .then((ok) => {
          if (!ok) setStopFailed(p.pid);
        })
        .catch(() => setStopFailed(p.pid))
        .finally(() => setStopping(null));
    },
  }));

  return { state, label, name, lead: health.sentence, syncLines, actions, rules, processes, open, onOpenChange: setOpen };
}

/**
 * The button of a health problem that is the add-on's: install it when it is missing; update the org when it is too old,
 * or, with no update the app can run (`updateOrg` would do nothing), ask the chief of staff.
 */
function addOnAction(orgId: string, health: HealthStatus, plugin: PluginStatus | null, action: PluginActionState | null, cos: { cosName: string; pending: boolean; ask?: (message: string) => void }): NonNullable<HealthPopoverProps['actions']>[number] | null {
  const running = (kind: 'install' | 'update') => !!action?.running && action.action === kind;
  if (health.cause === 'pluginMissing') {
    return { id: 'addon', label: t('prereq.plugin.install'), loadingLabel: t('prereq.plugin.installing'), loading: running('install'), variant: 'primary', onClick: () => void api().installPlugin(orgId) };
  }
  if (health.cause !== 'pluginOld') return null;
  if (running('update') || (!!plugin && !plugin.dev && plugin.updateAvailable)) {
    return { id: 'addon', label: t('plugin.update'), loadingLabel: t('plugin.updating'), loading: running('update'), variant: 'primary', onClick: () => void api().updateOrg(orgId) };
  }
  if (!cos.ask) return null;
  const ask = cos.ask;
  return { id: 'addon', label: t('health.askCos', { cosName: cos.cosName }), loadingLabel: t('waiting.sent', { cosName: cos.cosName }), loading: cos.pending, variant: 'primary', onClick: () => ask(t('cos.msg.fixPluginOld', { minimum: plugin?.minimum ?? '?' })) };
}

const TONES: Record<'ok' | 'warn' | 'full', UsageTone> = { ok: 'normal', warn: 'warning', full: 'full' };

/** Plan usage (5-hour window, weekly limits) as Claude Code last reported it; reset times and the age of the reading in
 * the tooltip. A click reads `/usage` now (a local Claude Code command: no model call). */
export function Usage({ usage }: { usage: PlanUsage | null }) {
  const [now, setNow] = useState(() => new Date());
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The age and the countdowns move on their own while nothing new arrives.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    setNow(new Date());
    setNote(null);
  }, [usage]);
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    setNote(null);
    api()
      .refreshUsage()
      .then((r) => setNote(r === 'failed' || r === 'off' ? t('usage.refreshFailed') : r === 'unavailable' ? t('usage.refreshUnavailable') : null))
      .catch(() => setNote(t('usage.refreshFailed')))
      .finally(() => {
        setRefreshing(false);
        setNow(new Date());
      });
  };
  const v = usageView(usage, now, refreshing);
  const rows = note ? [...v.rows, note] : v.rows;
  return (
    <UsageChip
      windows={v.chips.map((c) => ({ id: c.key, text: c.text, shortText: c.shortText, tone: TONES[c.level] }))}
      unknownText={t('usage.unknown')}
      label={v.aria}
      tooltip={
        <>
          {rows.map((r) => (
            <div key={r}>{r}</div>
          ))}
        </>
      }
      busy={refreshing}
      stale={v.stale}
      onClick={refresh}
    />
  );
}

const DONE_MS = 1200;

/** The add-on label, its running step or failure, and the one button that applies (Update, Retry the install, Retry the check). Undefined when there is nothing to show. */
function usePluginProps(orgId: string, plugin: PluginStatus | null, action: PluginActionState | null, cosName: string, onRetry: () => void): ShellPluginStatus | undefined {
  // "Updated" shows for a moment after a run ends well; an action that was already finished when this mounted does not flash.
  const [showDone, setShowDone] = useState(false);
  const seen = useRef(action);
  useEffect(() => {
    if (seen.current === action) return;
    seen.current = action;
    if (!action?.done) {
      setShowDone(false);
      return;
    }
    setShowDone(true);
    const id = setTimeout(() => setShowDone(false), DONE_MS);
    return () => clearTimeout(id);
  }, [action]);
  if (!plugin && !(action?.recheck && action.error)) return undefined;
  const show = pluginActions(plugin);
  const installing = !!action?.running && action.action === 'install';
  const updating = !!action?.running && action.action === 'update';
  const view = pluginBadgeView(plugin, action, cosName, showDone);

  let button: ShellPluginStatus['action'];
  if (show.update || updating) {
    button = { label: action?.error ? t('plugin.retry') : t('plugin.update'), loadingLabel: t('plugin.updating'), onClick: () => void api().updateOrg(orgId) };
  } else if (pluginInstallRetry(plugin, action)) {
    button = { label: t('plugin.retry'), loadingLabel: t('prereq.plugin.installing'), onClick: () => void api().installPlugin(orgId) };
  } else if (show.retry || (!!action?.recheck && !!action.error)) {
    button = { label: t('plugin.retry'), onClick: onRetry };
  }
  const busy = updating || installing;

  if (view.kind === 'error') {
    return { text: view.text, state: 'error', details: view.detail ? { label: t('plugin.details'), text: view.detail } : undefined, action: button };
  }
  if (view.kind === 'done') return { text: view.text, state: 'updated', action: button };
  if (view.kind === 'step') {
    const label = plugin ? pluginLabel(plugin) : '';
    return label ? { text: label, step: view.text, state: 'updating', action: button } : { text: view.text, state: 'updating', action: button };
  }
  return { text: view.text, state: busy ? 'updating' : 'idle', action: button };
}

/** The app's own update: the button, the download text and a failure. Undefined while there is nothing to offer. */
function appUpdateProps(status: AppUpdateStatus | null): AppUpdate | undefined {
  const view = appUpdateView(status);
  if (!view || !status) return undefined;
  const state: AppUpdate['state'] = view.error !== null ? 'error' : view.busy ? 'downloading' : status.state === 'ready' ? 'ready' : 'available';
  const onClick = view.download ? downloadAppAction('app-update').onClick : () => void api().updateApp();
  return { state, label: view.button, text: view.error ?? view.label, tooltip: view.title, onClick };
}

/** An install the app cannot update: the installer's button, and the command for that copy behind "Show details". */
function ClaudeManualBody({ command }: { command: string }) {
  const install = useClaudeInstall();
  return (
    <div className="claude-manual">
      <p className="claude-manual-text">{t('claudeUpdate.manual')}</p>
      <ClaudeInstallControls view={install} primary command={command} />
      <Disclosure label={t('req.plugin.showDetails')}>
        <ManualClaude command={command} />
      </Disclosure>
    </div>
  );
}

/** Claude Code's update in the same slot. `popover` is there only for an install the app cannot update. */
function claudeUpdateProps(bar: ClaudeUpdateView['bar'], status: ClaudeUpdateStatus | null, popover: AppUpdate['popover']): AppUpdate | undefined {
  if (!status) return undefined;
  const onClick = () => void api().updateClaude().catch(() => undefined);
  // As for the app's own update: the status text is what shows (and is announced), the busy button draws only its spinner.
  if (bar === 'running') return { state: 'downloading', label: t('claudeUpdate.running'), text: t('claudeUpdate.running') };
  if (bar === 'failed') return { state: 'error', text: t('claudeUpdate.failed'), label: t('claudeUpdate.retry'), tooltip: status.error ? t('claudeUpdate.failedReason', { reason: status.error }) : undefined, onClick };
  const available = () => t('claudeUpdate.available', { latest: status.latest ?? '', current: status.current ?? '' });
  if (bar === 'update') return { state: 'available', label: t('claudeUpdate.action'), tooltip: available(), onClick };
  if (bar === 'manual') return { state: 'available', label: t('claudeUpdate.action'), tooltip: available(), popover };
  return undefined;
}

interface Props {
  orgId: string;
  name: string;
  health: HealthStatus | null;
  plugin: PluginStatus | null;
  /** The app's own update (app-wide), null until read. */
  appUpdate: AppUpdateStatus | null;
  /** The update of Claude Code itself; it shows only when the app's own shows nothing. */
  claudeUpdate?: ClaudeUpdateStatus | null;
  pluginAction: PluginActionState | null;
  /** App-wide plan usage, null when not known yet. */
  usage: PlanUsage | null;
  cosName: string;
  onRetryPlugin(): void;
  /** The whole side panel is hidden. */
  panelHidden: boolean;
  /** Items waiting on the user: shown as a badge on the toggle while the panel is hidden. */
  waitingCount: number;
  onTogglePanel(): void;
  /** Send the chief of staff the request to fix a conflict between the hq and GitHub (and show that tab). */
  onAskFix(): void;
  /** Sends the chief of staff the request to remove permission rules that are too broad. */
  onAskRules(message: string): void;
  /** That request was sent and its chief of staff turn has not ended yet. */
  askFixPending: boolean;
  /** The Org chart is shown in place of the thread. */
  chartOpen: boolean;
  onToggleChart(): void;
  /** The Scheduled view's toggle; absent when the app does not have the section. */
  scheduled?: { open: boolean; onToggle(): void };
}

/** The usage indicator alone, at the top right, where a screen has no top bar (welcome, loading, requirements). */
export function UsageSlot({ usage }: { usage: PlanUsage | null }) {
  return (
    <div className="topbar-solo">
      <Usage usage={usage} />
    </div>
  );
}

/** The top bar while an org loads: the name (when known) and nothing else. */
export function LoadingTopBar({ name }: { name?: string }) {
  return <ShellTopBar orgName={name ? stripMarkdown(name) : ''} windowButtonsInset={isMac()} />;
}

/** The top bar: the design system's `TopBar` fed with the org's name, add-on, update, usage and health. */
export function TopBar({ orgId, name, health, plugin, appUpdate, claudeUpdate = null, pluginAction, usage, cosName, onRetryPlugin, panelHidden, waitingCount, onTogglePanel, onAskFix, onAskRules, askFixPending, chartOpen, onToggleChart, scheduled }: Props) {
  const [healthOpen, setHealthOpen] = useState(false);
  const healthProps = useHealthProps(orgId, health, cosName, askFixPending, onAskFix, onAskRules, healthOpen, setHealthOpen, plugin, pluginAction);
  const pluginProps = usePluginProps(orgId, plugin, pluginAction, cosName, onRetryPlugin);
  // One update at a time: the app's own comes first, it can change which Claude Code versions are supported.
  const ownUpdate = appUpdateProps(appUpdate);
  const claudeBar = ownUpdate ? null : claudeUpdateView(claudeUpdate).bar;
  const manualPopover: AppUpdate['popover'] = claudeBar === 'manual' && claudeUpdate ? { title: t('claudeUpdate.action'), children: <ClaudeManualBody command={claudeUpdate.command} /> } : undefined;
  return (
    <ShellTopBar
      windowButtonsInset={isMac()}
      orgName={stripMarkdown(name)}
      plugin={pluginProps}
      appUpdate={ownUpdate ?? claudeUpdateProps(claudeBar, claudeUpdate, manualPopover)}
      usage={<Usage usage={usage} />}
      health={healthProps ? <HealthPopover {...healthProps} /> : undefined}
      scheduled={scheduled && { label: t('scheduled.open'), icon: <Icon name="clock" size={16} />, pressed: scheduled.open, onClick: scheduled.onToggle }}
      orgChart={{ label: t('orgchart.open'), icon: <Icon name="org-chart" size={16} />, pressed: chartOpen, onClick: onToggleChart }}
      sidePanel={{
        label: t(panelHidden ? 'panel.show' : 'panel.hide'),
        shortcut: panelShortcutText(),
        icon: <Icon name="side-panel" size={16} />,
        expanded: !panelHidden,
        controls: 'side-panel',
        waiting: waitingCount,
        waitingLabel: t('sidebar.waiting', { count: waitingCount }),
        onClick: onTogglePanel,
      }}
    />
  );
}
