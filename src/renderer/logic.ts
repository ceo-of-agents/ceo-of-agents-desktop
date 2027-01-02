// Pure logic of the renderer: helpers and the reducer that folds main-process events into one state.
import type { ChatLine } from './chat-lines';
import type {
  AppUpdateStatus,
  ClaudeUpdateStatus,
  AppEvent, CoaApi, Dispatch, HealthColor, HealthStatus, OrgChart, OrgId, OrgSummary, OrgView, PermissionMode, PermissionRequest, PlanUsage, PluginActionState,
  PluginStatus, PrereqStatus, Settings, SettingsPatch, SettingSource, PrereqFixStates, SignInState, TabInfo, ThreadEntry, ThreadId, ThreadInfo, ThreadState, WaitingEntry, WaitingItem, ScheduledTrialRun } from '../shared/types';
import { initialsOf } from '../shared/looks';
import { t } from '../shared/strings';
import { clock, nextTicks } from './thread-logic';
import { isSpecificModel, modelLabel } from '../shared/model-label';
import { formatDate, formatDayMonthTime, formatTime } from '../shared/format';
import { mergeUsageWindows } from '../shared/usage';

export const threadKey = (orgId: OrgId, threadId: ThreadId | string): string => `${orgId}|${threadId}`;

// ---------- dates ----------

/** Local calendar day of an ISO time, as YYYY-MM-DD. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function shortDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : formatDate(d);
}

export function shortDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : formatDayMonthTime(d);
}

export type ThreadRow =
  | { type: 'day'; day: string; time: string }
  | { type: 'entry'; entry: ThreadEntry }
  /** Consecutive old-style `tool` entries folded into one row (count only). */
  | { type: 'tools'; id: string; count: number; time: string }
  | { type: 'line'; line: ChatLine; time: string };

/**
 * Inserts a day row before the first entry of each local day, folds runs of old `tool` entries into one row, and puts each line of the
 * app after the entry it is anchored to (first with no such entry). An activity and its answer are not split.
 */
export function withDaySeparators(entries: ThreadEntry[], lines: readonly ChatLine[] = []): ThreadRow[] {
  const rows: ThreadRow[] = [];
  let last = '';
  const day = (time: string) => {
    const d = localDay(time);
    if (d !== last) {
      rows.push({ type: 'day', day: d, time });
      last = d;
    }
  };
  const ids = new Set(entries.map((e) => e.id));
  const anchored = new Map<string | null, ChatLine[]>();
  for (const line of lines) {
    const at = line.after !== null && ids.has(line.after) ? line.after : null;
    anchored.set(at, [...(anchored.get(at) ?? []), line]);
  }
  const place = (at: string | null) => {
    for (const line of anchored.get(at) ?? []) {
      // One whose entry is gone gets no day of its own: it would stand above older ones.
      if (line.after === at) day(line.time);
      rows.push({ type: 'line', line, time: line.time });
    }
  };
  place(null);
  let held: string | null = null;
  entries.forEach((entry, i) => {
    day(entry.time);
    const prev = rows[rows.length - 1];
    if (entry.kind === 'tool') {
      if (prev && prev.type === 'tools') rows[rows.length - 1] = { ...prev, count: prev.count + 1 };
      else rows.push({ type: 'tools', id: entry.id, count: 1, time: entry.time });
    } else rows.push({ type: 'entry', entry });
    if (entry.kind === 'activity' && entries[i + 1]?.kind === 'assistant') {
      held = entry.id;
      return;
    }
    if (held !== null) place(held);
    held = null;
    place(entry.id);
  });
  return rows;
}

/** "1 step" or "12 steps". */
export function stepsLabel(count: number): string {
  return count === 1 ? t('activity.stepOne') : t('activity.stepMany', { count });
}

export type LivePhase = 'permission' | 'question' | 'writing' | 'step' | 'thinking';

/** What the live working line says: a pending question card, a pending permission card, then streaming text, then the current step, else thinking. */
export function livePhase(i: { permissionPending: boolean; questionPending?: boolean; streaming: string; current: string | null | undefined }): { phase: LivePhase; text: string } {
  if (i.questionPending) return { phase: 'question', text: t('activity.question') };
  if (i.permissionPending) return { phase: 'permission', text: t('activity.permission') };
  if (i.streaming) return { phase: 'writing', text: t('activity.writing') };
  if (i.current) return { phase: 'step', text: i.current };
  return { phase: 'thinking', text: t('activity.thinking') };
}

/** Elapsed time since an ISO start, as m:ss; empty when the start is unknown or invalid. */
export function elapsedLabel(startedAt: string | null | undefined, nowMs: number): string {
  if (!startedAt) return '';
  const start = new Date(startedAt).getTime();
  return Number.isNaN(start) ? '' : clock(nowMs - start);
}

/** Cuts a line to `max` characters with an ellipsis. */
export function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Tabs shown in the strip: the open chats and the ones handing over. A closed chat leaves no trace. */
export function visibleTabsOf(tabs: TabInfo[]): TabInfo[] {
  return tabs.filter((x) => x.status !== 'closed');
}

/**
 * What the x or Cmd+W does for the selected thread: nothing for the CoS, an unknown thread or a chat that is
 * handing over; else the id of the tab to close.
 */
export function closeTargetFor(threadId: string, visible: TabInfo[]): string | null {
  if (threadId === 'cos') return null;
  const tab = visible.find((x) => `tab:${x.tabId}` === threadId);
  return tab && tab.status === 'open' ? tab.tabId : null;
}

/**
 * What closing a department chat does. A chat with work that was not handed over asks first: hand over, close without
 * handover, or cancel. A busy chat counts as having work: its first tool call may not have happened yet, so the flag
 * alone would let it close with nothing handed over. One that is idle with no pending work closes at once.
 * ('confirm-busy' is kept for callers; this function no longer returns it.)
 */
export type CloseDecision = 'ask-handover' | 'confirm-busy' | 'close';
export function closeDecision(tab: Pick<TabInfo, 'pendingWork'>, busy: boolean): CloseDecision {
  return tab.pendingWork || busy ? 'ask-handover' : 'close';
}

/** Closing the chat would cut a turn: a reply to a message, or a turn Claude Code started on its own. */
export function chatWorking(thread: Pick<ThreadState, 'busy' | 'turnActive'> | undefined): boolean {
  return !!thread && (thread.busy || !!thread.turnActive);
}

/** The three choices of the close dialog. */
export type CloseChoice = 'handover' | 'close' | 'cancel';

/** Runs the API call a close choice stands for: a hand-over, or a close without one. Cancel does nothing. */
export function runCloseChoice(choice: CloseChoice, api: Pick<CoaApi, 'handOver' | 'closeTab'>, orgId: OrgId, tabId: string): Promise<void> | null {
  if (choice === 'handover') return api.handOver(orgId, tabId);
  if (choice === 'close') return api.closeTab(orgId, tabId);
  return null;
}

/** The step a busy department tab shows inside its button (compact); empty when idle. */
export function tabActivity(thread: ThreadInfo | undefined): string {
  if (!thread?.busy) return '';
  return shorten(thread.activity?.current || t('activity.thinking'), 28);
}

/** The tab to select for a key in the tab strip (ArrowLeft/Right wrap, Home, End), or null for any other key. */
export function nextTabId(ids: string[], current: string, key: string): string | null {
  const i = ids.indexOf(current);
  if (i < 0 || ids.length === 0) return null;
  if (key === 'ArrowRight') return ids[(i + 1) % ids.length];
  if (key === 'ArrowLeft') return ids[(i - 1 + ids.length) % ids.length];
  if (key === 'Home') return ids[0];
  if (key === 'End') return ids[ids.length - 1];
  return null;
}

// ---------- waiting ----------

export function isWaitingItem(e: WaitingEntry): e is WaitingItem {
  return 'code' in e;
}

// ---------- prerequisites ----------

export type PrereqId = 'claude' | 'signin' | 'git' | 'plugin' | 'python';
/** ok: true = fine, false = blocking, null = unknown for now. */
export interface PrereqCheck {
  id: PrereqId;
  ok: boolean | null;
}

export function prereqChecks(p: PrereqStatus): PrereqCheck[] {
  return [
    { id: 'claude', ok: p.claude.found && p.claude.supported },
    { id: 'signin', ok: p.signedIn },
    { id: 'git', ok: p.git.found && !p.git.devToolsMissing },
    { id: 'plugin', ok: p.plugin ? p.plugin.state === 'ok' : null },
    // Listed only when it fails (Windows: no python3 works for the app's scripts).
    ...(p.python ? [{ id: 'python' as const, ok: false }] : []),
  ];
}

/** True while a check that pauses an org fails: Claude Code missing or unsupported, not signed in, git missing, plugin not ok. */
export function isBlocking(p: PrereqStatus | null | undefined): boolean {
  if (!p) return false;
  return prereqChecks(p).some((c) => c.ok === false && c.id !== 'python');
}

/** No org is created while any check fails. A failing Python blocks only this: an org that exists keeps its chats. */
export const blocksNewOrg = (p: PrereqStatus): boolean => isBlocking(p) || !!p.python;

/** Label for the plugin badge in the top bar: one state. */
export function pluginLabel(s: PluginStatus | null | undefined): string {
  if (!s) return '';
  if (s.state !== 'ok') return t('plugin.label.notInstalled');
  if (!s.installed) return t('plugin.label.unknown');
  const hq = s.hqFrameworkVersion;
  const target = s.updateTarget ?? s.latest;
  if (!s.dev && s.updateAvailable && target) return t('plugin.label.updatePlugin', { installed: s.installed, latest: target });
  if (s.orgUpdateAvailable && hq) return t('plugin.label.updateHq', { org: hq, installed: s.installed });
  if (s.dev) return t('plugin.label.dev', { version: s.installed });
  if (s.source === 'bundled') return t('plugin.label.bundled', { version: s.installed });
  if (s.managed) return t('plugin.label.managed', { version: s.installed });
  if (s.latestCheckFailed) return t('plugin.label.latestUnknown', { installed: s.installed });
  return t('plugin.label', { version: s.installed });
}

/** Which buttons the plugin badge shows: the one Update (plugin or hq behind), or a retry of the latest-version check. */
export function pluginActions(s: PluginStatus | null | undefined): { update: boolean; retry: boolean } {
  if (!s || s.state !== 'ok') return { update: false, retry: false };
  const update = (!s.dev && s.updateAvailable) || s.orgUpdateAvailable;
  return { update, retry: !update && !s.dev && s.source !== 'bundled' && s.latestCheckFailed };
}

/** The Retry of the install while the bundled copy is in use: after a failed background install, and while the retry runs. */
export function pluginInstallRetry(s: PluginStatus | null | undefined, action: PluginActionState | null | undefined): boolean {
  return s?.source === 'bundled' && action?.action === 'install' && (!!action.error || (action.running && !action.background));
}

/** What the plugin badge shows next to the Update button. */
export interface PluginBadgeView {
  kind: 'label' | 'step' | 'done' | 'error';
  text: string;
  /** For `error`: the failed command's output, shown behind "Details". */
  detail?: string;
}

/** The running step in words (null when no step is known). */
export function pluginStepLabel(step: PluginActionState['step'], cosName: string): string | null {
  return step ? t(`plugin.step.${step}`, { cosName }) : null;
}

/**
 * One state for the badge: the running step, the error, "Updated" (`showDone`, for a moment after success) or the version label.
 * The one Update (`action: 'update'`) counts; an install shows its own state elsewhere, except while the bundled copy is in use (see below).
 */
export function pluginBadgeView(plugin: PluginStatus | null | undefined, action: PluginActionState | null | undefined, cosName: string, showDone: boolean): PluginBadgeView {
  // The first plugin check failed: say so until a check works (the badge's Retry checks again).
  if (action?.recheck && action.error) return { kind: 'error', text: action.error };
  // The bundled copy is in use: its install (started by the app, or the user's retry) shows only a failure, in plain words.
  if (plugin?.source === 'bundled' && action?.action === 'install') {
    if (action.running) return action.background ? { kind: 'label', text: pluginLabel(plugin) } : { kind: 'step', text: t('prereq.plugin.installing') };
    if (action.error) return { kind: 'error', text: t('plugin.bg.failed'), detail: [action.error, action.detail].filter(Boolean).join('\n') };
  }
  const a = action?.action === 'update' ? action : null;
  if (a?.running) return { kind: 'step', text: pluginStepLabel(a.step, cosName) ?? t('plugin.updating') };
  if (a?.error) return { kind: 'error', text: a.error, ...(a.detail ? { detail: a.detail } : {}) };
  if (a?.done && showDone) return { kind: 'done', text: t('plugin.done') };
  return { kind: 'label', text: pluginLabel(plugin) };
}

/** What the top bar's "Update app" shows. */
export interface AppUpdateView {
  label: string;
  title: string;
  button: string;
  disabled: boolean;
  busy: boolean;
  error: string | null;
  /** The button opens the download page instead of updating. */
  download?: boolean;
}

/** Null (hidden) unless an update is available, being fetched, ready or failed. */
export function appUpdateView(s: AppUpdateStatus | null | undefined): AppUpdateView | null {
  if (!s || !s.latest) return null;
  const vars = { latest: s.latest, current: s.current };
  switch (s.state) {
    case 'available':
      if (s.next === 'download') return { label: '', title: [t('appUpdate.title', vars), s.error].filter(Boolean).join('. '), button: t('req.plugin.download'), disabled: false, busy: false, error: null, download: true };
      return { label: '', title: t('appUpdate.title', vars), button: t('appUpdate.button'), disabled: false, busy: false, error: null };
    case 'downloading':
      return { label: t('appUpdate.downloading'), title: t('appUpdate.title', vars), button: t('appUpdate.downloading'), disabled: true, busy: true, error: null };
    case 'ready':
      return { label: '', title: t('appUpdate.restartTitle', vars), button: t('appUpdate.restart'), disabled: false, busy: false, error: null };
    case 'error':
      return { label: '', title: t('appUpdate.title', vars), button: t('appUpdate.retry'), disabled: false, busy: false, error: s.error ?? '' };
    default:
      return null;
  }
}

// ---------- settings (per org) ----------

/** True when a change needs the org's chats to restart before it applies (auto push does not). */
export function affectsSessions(patch: SettingsPatch): boolean {
  return patch.permissionMode !== undefined || patch.effort !== undefined || patch.model !== undefined;
}

export function settingSourceLabel(source: SettingSource): string {
  return t(`settings.source.${source}`);
}

/** The note under the CoS model setting: "Pinned for this org: <the model's reported name>" for a specific model, else where the value comes from. */
export function modelSourceNote(s: Settings, name: string): string {
  return isSpecificModel(s.model) ? t('settings.source.model.pinned', { value: name }) : t(`settings.source.model.${s.cosModelSource}`);
}

/** Thread header text: the model and effort the chat runs on. Empty when unknown. */
export function runLabel(model: string | null | undefined, effort: string | undefined): string {
  if (effort === undefined || model === undefined) return '';
  return model ? t('thread.run', { model, effort }) : t('thread.run.default', { effort });
}

/** The tooltip of an assistant name: the model of that turn, "Model: Opus 5.5 (claude-opus-5-5)". Empty when unknown. */
export function turnModelTip(model: string | undefined): string {
  if (!model) return '';
  const name = modelLabel(model);
  return t('thread.model.turn', { value: name === model ? model : `${name} (${model})` });
}

export const PERMISSION_MODES: PermissionMode[] = ['default', 'acceptEdits', 'auto', 'plan'];

/** What the footer shows for the org's permission mode: "Mode: Accept edits". */
export function chatModeShown(mode: PermissionMode | undefined): string {
  return t('thread.mode.shown', { value: t(`settings.mode.${mode ?? 'default'}`) });
}

/** The note under the header picker: a change waits for the chat's next message. */
export function runPendingNote(thread: ThreadInfo | undefined): string {
  return thread?.runPending ? t('thread.run.pending') : '';
}

/** Auto mode was asked for but Claude Code fell back to asking before each step. Other modes (for example plan, which the model may enter itself) are not a fallback. */
export function autoModeFallback(thread: ThreadInfo | undefined): boolean {
  if (thread?.startedMode !== 'auto') return false;
  return thread.autoOffBy != null || thread.modeInEffect === 'default';
}

/** The tooltip text for the auto mode fallback note. */
export function autoModeFallbackReason(thread: ThreadInfo | undefined): string {
  return thread?.autoOffBy === 'auto_mode_settings' ? t('thread.autoOff.reason.settings') : t('thread.autoOff.reason.other');
}

// ---------- health ----------

export function healthLabel(color: HealthColor): string {
  return t(`health.label.${color}`);
}

// ---------- state and reducer ----------

export interface OrgData {
  view: OrgView | null;
  /** The org chart (org.yaml and agent files); null until loaded. */
  chart: OrgChart | null;
  tabs: TabInfo[];
  prereq: PrereqStatus | null;
  health: HealthStatus | null;
  pluginAction: PluginActionState | null;
  /** This org's settings, loaded when Settings opens. */
  settings: Settings | null;
  /** A change was made that reaches the chats only after "Apply now". */
  settingsPending: boolean;
  /** The chief of staff's dispatches: running ones and ended ones the user has not seen yet. */
  dispatches: Dispatch[];
  /** Scheduled tasks on trial: running ones and ended ones whose summary the user has not seen yet. */
  trials?: ScheduledTrialRun[];
  /** Ids of the trials whose line went: a view read before their end must not bring one back. */
  goneTrials?: string[];
}

/** How long a notice with "Restart the app" stays. */
export const RESTART_NOTICE_MS = 60_000;

/** What a toast's button does. */
export type NoticeAction =
  | {
      kind: 'focus-cos';
      /** The button's accessible name and tooltip. */
      label: string;
    }
  /** Opens the "choose a folder" dialog again (the folder picked had no org). */
  | { kind: 'choose-folder'; label: string }
  /** A text button that runs `run` (the Undo of the Skills view). */
  | { kind: 'run'; label: string; run(): void }
  | { kind: 'restart'; label: string };

export interface Notice {
  id: number;
  orgId: OrgId | null;
  text: string;
  /** A real button inside the toast; a toast without one is just text. */
  action?: NoticeAction;
  /** How long it stays (ms); the default is `TOAST_MS`. */
  durationMs?: number;
  /** `error`: stays until dismissed. */
  tone?: 'error';
  /** Runs when the toast goes by itself or is dismissed (its button runs first, so it can cancel this). */
  onExpire?(): void;
}

export interface AppState {
  loaded: boolean;
  orgs: OrgSummary[];
  activeOrgId: OrgId | null;
  /** Per org. */
  orgData: Record<OrgId, OrgData>;
  /** Per thread, keyed by `${orgId}|${threadId}`. */
  threads: Record<string, ThreadInfo>;
  permissions: PermissionRequest[];
  signIn: SignInState;
  /** The installs of Claude Code and Git (app-wide). */
  prereqFix: PrereqFixStates;
  /** Last plan usage Claude Code reported (app-wide), null before the first reply. */
  usage: PlanUsage | null;
  /** The app's own update status (app-wide), null before it is read. */
  appUpdate: AppUpdateStatus | null;
  /** The update of Claude Code itself (app-wide), null before it is read. */
  claudeUpdate: ClaudeUpdateStatus | null;
  notices: Notice[];
  nextNoticeId: number;
}

export type Action =
  | AppEvent
  | { type: 'set-active'; orgId: OrgId | null }
  | { type: 'thread-loaded'; info: ThreadInfo }
  | { type: 'tab-upsert'; tab: TabInfo }
  | { type: 'settings-pending'; orgId: OrgId; pending: boolean }
  | { type: 'notice-dismiss'; id: number }
  | { type: 'trial-gone'; orgId: OrgId; id: string }
  /** A toast with a button that runs a function (the Skills view's Undo): renderer only, never sent by the main process. */
  | { type: 'notice-run'; text: string; label?: string; run?(): void; durationMs: number; tone?: 'error'; onExpire?(): void };

export const initialState: AppState = {
  loaded: false,
  orgs: [],
  activeOrgId: null,
  orgData: {},
  threads: {},
  permissions: [],
  signIn: { running: false, error: null },
  prereqFix: { claude: { phase: 'idle', canCancel: false }, git: { phase: 'idle', canCancel: false } },
  usage: null,
  appUpdate: null,
  claudeUpdate: null,
  notices: [],
  nextNoticeId: 1,
};

const emptyOrgData = (): OrgData => ({ view: null, chart: null, tabs: [], prereq: null, health: null, pluginAction: null, settings: null, settingsPending: false, dispatches: [] });

function patchOrg(s: AppState, orgId: OrgId, patch: Partial<OrgData>): AppState {
  return { ...s, orgData: { ...s.orgData, [orgId]: { ...(s.orgData[orgId] ?? emptyOrgData()), ...patch } } };
}

/** `latest`: from the event that reports a change; a view only fills in a trial the window has not heard of. */
function withTrial(s: AppState, orgId: OrgId, trial: ScheduledTrialRun, latest: boolean): AppState {
  if (s.orgData[orgId]?.goneTrials?.includes(trial.id)) return s;
  const all = s.orgData[orgId]?.trials ?? [];
  if (!all.some((x) => x.id === trial.id)) return patchOrg(s, orgId, { trials: [...all, trial] });
  return latest ? patchOrg(s, orgId, { trials: all.map((x) => (x.id === trial.id ? trial : x)) }) : s;
}

function stubThread(orgId: OrgId, threadId: ThreadId): ThreadInfo {
  return { orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries: [], streaming: '' };
}

function patchThread(s: AppState, orgId: OrgId, threadId: ThreadId, fn: (t: ThreadInfo) => ThreadInfo): AppState {
  const key = threadKey(orgId, threadId);
  return { ...s, threads: { ...s.threads, [key]: fn(s.threads[key] ?? stubThread(orgId, threadId)) } };
}

/** The turn in flight takes note of an entry that arrives: entries loaded from the log are never part of it. */
function turnWith(old: ThreadInfo, entry: ThreadEntry): Pick<ThreadInfo, 'turn'> {
  if (!old.busy || !old.turn) return {};
  if (entry.kind === 'assistant') return { turn: { ...old.turn, entryIds: [...old.turn.entryIds, entry.id] } };
  return entry.kind === 'error' || entry.kind === 'system' ? { turn: { ...old.turn, failed: true } } : {};
}

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'orgs':
      return { ...s, loaded: true, orgs: a.orgs, activeOrgId: a.activeOrgId };
    case 'set-active':
      return { ...s, activeOrgId: a.orgId };
    case 'org-view': {
      const next = patchOrg(s, a.orgId, { view: a.view });
      return a.view.scheduledTrial ? withTrial(next, a.orgId, a.view.scheduledTrial, false) : next;
    }
    case 'scheduled-trial':
      return withTrial(s, a.orgId, a.trial, true);
    case 'trial-gone':
      return patchOrg(s, a.orgId, { trials: (s.orgData[a.orgId]?.trials ?? []).filter((x) => x.id !== a.id), goneTrials: [...(s.orgData[a.orgId]?.goneTrials ?? []), a.id] });
    case 'org-chart':
      return patchOrg(s, a.orgId, { chart: a.chart });
    case 'tabs':
      return patchOrg(s, a.orgId, { tabs: a.tabs });
    case 'tab-upsert': {
      const tabs = s.orgData[a.tab.orgId]?.tabs ?? [];
      const next = tabs.some((x) => x.tabId === a.tab.tabId) ? tabs.map((x) => (x.tabId === a.tab.tabId ? a.tab : x)) : [...tabs, a.tab];
      return patchOrg(s, a.tab.orgId, { tabs: next });
    }
    case 'thread-loaded': {
      const info = a.info;
      return patchThread(s, info.orgId, info.threadId, (old) => {
        const ids = new Set(info.entries.map((e) => e.id));
        const extra = old.entries.filter((e) => !ids.has(e.id));
        return { ...info, entries: [...info.entries, ...extra], streaming: old.streaming.length > info.streaming.length ? old.streaming : info.streaming };
      });
    }
    case 'thread-entry':
      return patchThread(s, a.orgId, a.threadId, (old) => {
        if (old.entries.some((e) => e.id === a.entry.id)) return old;
        return { ...old, entries: [...old.entries, a.entry], streaming: a.entry.kind === 'assistant' ? '' : old.streaming, ...turnWith(old, a.entry) };
      });
    case 'thread-delta':
      return patchThread(s, a.orgId, a.threadId, (old) => ({ ...old, streaming: old.streaming + a.text }));
    case 'thread-state':
      return patchThread(s, a.state.orgId, a.state.threadId, (old) => ({
        ...old,
        ...(!old.busy && a.state.busy ? { turn: { entryIds: [], failed: false } } : {}),
        busy: a.state.busy,
        handoffsWaiting: a.state.handoffsWaiting,
        handoffTabs: a.state.handoffTabs,
        // Only the chief of staff's state carries them.
        ...(a.state.inbox ? { inbox: a.state.inbox, inboxHeld: a.state.inboxHeld ?? [] } : {}),
        activity: a.state.activity ?? null,
        reportPending: !!a.state.reportPending,
        turnActive: !!a.state.turnActive,
        ticks: nextTicks(old.ticks, a.state.messageStates),
        commands: a.state.commands ?? [],
        ...(a.state.runDefaults ? { model: a.state.model, effort: a.state.effort, runChoice: a.state.runChoice, runPending: a.state.runPending, runDefaults: a.state.runDefaults, modelTiers: a.state.modelTiers, permissionMode: a.state.permissionMode, startedMode: a.state.startedMode } : {}),
        modeInEffect: a.state.modeInEffect ?? null,
        autoOffBy: a.state.autoOffBy ?? null,
        ...(a.state.resolvedModel ? { resolvedModel: a.state.resolvedModel } : {}),
        streaming: a.state.busy ? old.streaming : '',
      }));
    case 'permission':
      if (s.permissions.some((p) => p.requestId === a.request.requestId)) return s;
      return { ...s, permissions: [...s.permissions, a.request] };
    case 'permission-resolved':
      return { ...s, permissions: s.permissions.filter((p) => p.requestId !== a.requestId) };
    case 'prereq':
      return a.orgId ? patchOrg(s, a.orgId, { prereq: a.status }) : s;
    case 'sign-in':
      return { ...s, signIn: a.state };
    case 'prereq-fix':
      return { ...s, prereqFix: a.states };
    case 'usage':
    {
      const known = s.usage?.windows ?? [];
      const fresh = new Set(a.usage.windows.map((w) => w.key));
      // A reading that carries every known window stands as it is; otherwise the missing ones keep their last value.
      return { ...s, usage: known.every((w) => fresh.has(w.key)) ? a.usage : { ...a.usage, windows: mergeUsageWindows(known, a.usage.windows) } };
    }
    case 'app-update':
      return { ...s, appUpdate: a.status };
    case 'claude-update':
      return { ...s, claudeUpdate: a.status };
    case 'plugin-action':
      return patchOrg(s, a.orgId, { pluginAction: a.state });
    case 'health':
      return patchOrg(s, a.orgId, { health: a.status });
    case 'settings':
      return patchOrg(s, a.orgId, { settings: a.settings });
    case 'settings-pending':
      return patchOrg(s, a.orgId, { settingsPending: a.pending });
    case 'notice': {
      const cosName = a.orgId ? (s.orgData[a.orgId]?.view?.org.cosName ?? s.orgs.find((o) => o.id === a.orgId)?.cosName ?? t('cos.role')) : '';
      const action: NoticeAction | undefined = a.chooseFolder ? { kind: 'choose-folder', label: t('org.chooseOther') } : a.openChat && a.orgId ? { kind: 'focus-cos', label: t('dispatch.toast.open', { cosName }) } : a.restart ? { kind: 'restart', label: t('unexpected.restart') } : undefined;
      // A restart button stays long enough to be read and pressed.
      return { ...s, notices: [...s.notices, { id: s.nextNoticeId, orgId: a.orgId, text: a.text, ...(action ? { action } : {}), ...(a.chooseFolder ? { tone: 'error' as const } : {}), ...(a.restart ? { durationMs: RESTART_NOTICE_MS } : {}) }], nextNoticeId: s.nextNoticeId + 1 };
    }
    case 'notice-run':
      return { ...s, notices: [...s.notices, { id: s.nextNoticeId, orgId: null, text: a.text, ...(a.run && a.label ? { action: { kind: 'run' as const, label: a.label, run: a.run } } : {}), durationMs: a.durationMs, ...(a.tone ? { tone: a.tone } : {}), ...(a.onExpire ? { onExpire: a.onExpire } : {}) }], nextNoticeId: s.nextNoticeId + 1 };
    case 'dispatches':
      return patchOrg(s, a.orgId, { dispatches: a.dispatches });
    case 'dispatch-ended': {
      const d = a.dispatch;
      if (d.state !== 'done' && d.state !== 'failed' && d.state !== 'stopped') return s;
      const description = d.description.trim();
      const base = description ? t(`dispatch.ended.${d.state}`, { persona: d.name, description }) : t(`dispatch.ended.${d.state}Bare`, { persona: d.name });
      // A toast for an org that is not the one on screen names the org (as the macOS notification does).
      const summary = s.orgs.find((o) => o.id === a.orgId);
      const text = a.orgId !== s.activeOrgId && summary ? t('dispatch.ended.notification', { org: summary.name, text: base }) : base;
      const cosName = s.orgData[a.orgId]?.view?.org.cosName ?? summary?.cosName ?? t('cos.role');
      const notice: Notice = { id: s.nextNoticeId, orgId: a.orgId, text, action: { kind: 'focus-cos', label: t('dispatch.toast.open', { cosName }) } };
      return { ...s, notices: [...s.notices, notice], nextNoticeId: s.nextNoticeId + 1 };
    }
    case 'notice-dismiss':
      return { ...s, notices: s.notices.filter((n) => n.id !== a.id) };
    default:
      return s;
  }
}

/** Pending permission cards of one thread. */
export function permissionsFor(s: AppState, orgId: OrgId, threadId: ThreadId): PermissionRequest[] {
  return s.permissions.filter((p) => p.orgId === orgId && p.threadId === threadId);
}

export const initials = initialsOf;

export type WaitingButton = 'approve' | 'decline' | 'done' | 'answer' | 'reply' | `option:${string}`;

/** Buttons for a pending item, by kind tag ({ok} Approve and Decline, {do} Done, {decide} the card options, or Answer
 * when they are unknown). Every item also gets Reply, except a `{wait}` group heading: it asks nothing and has no button. An item without a tag gets Reply only: it is not an approval. */
export function waitingButtons(item: WaitingItem): WaitingButton[] {
  if (item.action === 'wait') return [];
  if (item.action === 'ok') return ['approve', 'decline', 'reply'];
  if (item.action === 'do') return ['done', 'reply'];
  if (item.action === 'decide') {
    const options = item.options ?? [];
    return options.length >= 2 ? [...options.map((o): WaitingButton => `option:${o.key}`), 'reply'] : ['answer', 'reply'];
  }
  return ['reply'];
}

/** True for an item that shows the "update the org" hint: no kind tag. */
export const isUntagged = (item: WaitingItem): boolean => item.action === null;

/** Whole local days from a YYYY-MM-DD (or ISO) date to `now`; null when the date is missing or invalid. */
export function ageDays(since: string | null, now: Date = new Date()): number | null {
  if (!since) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(since);
  if (!m) return null;
  const from = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const to = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** Age in plain words: today, 1 day, 12 days. Empty when unknown. */
export function ageText(since: string | null, now: Date = new Date()): string {
  const d = ageDays(since, now);
  if (d === null) return '';
  return d === 0 ? t('waiting.age.today') : d === 1 ? t('waiting.age.one') : t('waiting.age.many', { count: d });
}

// ---------- side panel state ----------

export type PanelSection = 'waiting' | 'streams' | 'departments';
export type PanelState = Record<PanelSection, boolean>;

/** Every section open by default. */
export const defaultPanelState = (): PanelState => ({ waiting: true, streams: true, departments: true });

/** Minimal storage the panel state needs (the browser `localStorage` fits). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export const panelStorageKey = (orgId: OrgId): string => `coa.panel.${orgId}`;

/** Open (true) or collapsed (false) state of each section of one org. Bad or missing data gives the defaults. */
export function loadPanelState(storage: KeyValueStorage, orgId: OrgId): PanelState {
  const state = defaultPanelState();
  try {
    const raw = storage.getItem(panelStorageKey(orgId));
    if (!raw) return state;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return state;
    for (const k of Object.keys(state) as PanelSection[]) {
      const v = (data as Record<string, unknown>)[k];
      if (typeof v === 'boolean') state[k] = v;
    }
  } catch {
    // unreadable storage or bad JSON: keep the defaults
  }
  return state;
}

export function savePanelState(storage: KeyValueStorage, orgId: OrgId, state: PanelState): void {
  try {
    storage.setItem(panelStorageKey(orgId), JSON.stringify(state));
  } catch {
    // storage full or blocked: the state just is not remembered
  }
}

/** Whether a message sent again (Retry) is the banner's "read the inbox" request. */
export function sendsInboxRequest(isCos: boolean, text: string): boolean {
  return isCos && text === t('cos.msg.processInbox');
}

// ---------- "Ask the chief of staff to fix it" (health popover) ----------

/** The request sent to the chief of staff for a problem between this hq and GitHub: a diagnosis and a plan, never a go-ahead. */
export function fixHqMessage(kind: 'diverged' | 'files'): string {
  return t(kind === 'files' ? 'cos.msg.fixHq.files' : 'cos.msg.fixHq.diverged');
}

/** The same for a sign-in or a permission on GitHub that the app cannot fix itself. */
export function fixGithubMessage(problem: 'signIn' | 'permission'): string {
  return t(problem === 'permission' ? 'cos.msg.fixGithub.permission' : 'cos.msg.fixGithub.signIn');
}

/** The request an org's chief of staff gets for an unreadable org.yaml (`detail` is the parser's reason). */
export function fixOrgYamlMessage(detail: string): string {
  return t('cos.msg.fixOrgYaml', { detail });
}

/** The request for an entry of `company/looks.yaml` with problems (`problems` are the sentences of `lookProblemText`, joined). */
export function fixLookMessage(name: string, problems: string[]): string {
  return t('cos.msg.fixLook', { name, problems: problems.join('; ') });
}

/** The request for a look file with a problem (`problems` are the sentences of `lookFileProblemText`, joined). */
export function fixLooksFileMessage(problems: string[]): string {
  return t('cos.msg.fixLooksFile', { problems: problems.join('; ') });
}

/** The request for permission rules of the hq's committed settings that are too broad (`rules` come from that file). */
export function fixRulesMessage(rules: string[]): string {
  const code = (v: string) => `\`${v.replace(/[`\r\n]+/g, ' ').trim().slice(0, 200)}\``;
  return t('cos.msg.fixRules', { rules: rules.map(code).join(', ') });
}

/** The request for a list of forbidden connectors with a problem. */
export function fixForbiddenMessage(problems: string[]): string {
  return t('cos.msg.fixForbidden', { problems: problems.join('; ') });
}

/** The request for a `company/skills.yaml` that cannot be used. */
export function fixSkillsFileMessage(reason: string): string {
  return t('cos.msg.fixSkillsFile', { reason });
}

/** The request for a department whose agent file is missing. */
export function fixAgentFileMessage(name: string, path: string): string {
  return t('cos.msg.fixAgentFile', { name, path });
}

/**
 * The synchronous half of the one-request-at-a-time guard. State updates land after the click handler returns, so two
 * fast clicks would both read "nothing pending"; this set is changed at once. True: the caller may send, and the org is
 * now claimed until `claimed.delete(orgId)` (done when the request ends or fails to send).
 */
export function claimAskFix(claimed: Set<string>, orgId: string, pending: boolean): boolean {
  if (pending || claimed.has(orgId)) return false;
  claimed.add(orgId);
  return true;
}

/** A request sent and not yet handled: `sentAt` (ms) when it was sent, `sawTurn` once a chief of staff turn started after it. */
export interface AskFixPending {
  sentAt: number;
  sawTurn: boolean;
}

/** How long a sent request may wait for its turn to start while the chief of staff is idle, before the button comes back. */
export const ASK_FIX_GRACE_MS = 30_000;

/**
 * The next state of a pending request, from what the chief of staff thread shows now. Only a turn that started at or
 * after the send counts (an earlier turn ending must not bring the button back while the request is still queued);
 * the request is done when that turn ends. While idle and no turn has started, it gives up after the grace time.
 */
export function askFixNext(p: AskFixPending | null, busy: boolean, turnStartedAt: number | null, now: number): AskFixPending | null {
  if (!p) return null;
  const ours = busy && turnStartedAt !== null && turnStartedAt >= p.sentAt;
  if (ours && !p.sawTurn) return { ...p, sawTurn: true };
  if (!busy && p.sawTurn) return null;
  if (!busy && !p.sawTurn && now - p.sentAt >= ASK_FIX_GRACE_MS) return null;
  return p;
}

// ---------- settings changes: the Auto mode confirm and save errors ----------

/** Switching to Auto mode asks first (Claude Code then runs commands without asking); other modes switch at once. */
export function needsAutoConfirm(current: PermissionMode | null | undefined, next: PermissionMode): boolean {
  return next === 'auto' && current !== 'auto';
}

/** The reason of a failed call to the main process, without Electron's "Error invoking remote method '…': Error:" prefix. */
export function ipcReason(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:[A-Z]\w*)?Error:\s*/, '').trim();
}

/** The file a settings change is written to, for an error message: the hq's local Claude Code settings, or the app's own file for auto push. */
export function settingsTarget(patch: SettingsPatch): string {
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((k) => k === 'autoPush' || k === 'newSessionAfterMinutes' || k === 'renewSessionAtTokens' || k === 'tips' || k === 'chartShowSkills' || k === 'timelineOpen') ? t('settings.file.app') : '.claude/settings.local.json';
}

// ---------- permission rules that are too broad (health popover) ----------

/**
 * How many too-broad rules the health popover line counts (both files; a rule written in both counts once) and how many
 * "Clean up" would remove (local file only).
 */
export function ignoredRulesCounts(health: Pick<HealthStatus, 'droppedRules'>): { total: number; local: number; project: number } {
  const local = health.droppedRules?.local ?? [];
  const project = health.droppedRules?.project ?? [];
  return { total: new Set([...local, ...project]).size, local: local.length, project: project.length };
}

/** The broad Artifact / AskUserQuestion / RemoteTrigger allow rules (`HealthStatus.broadRules`): how many, and how many "Clean up" removes (local file only). */
export function broadRulesCounts(health: Pick<HealthStatus, 'broadRules'>): { total: number; local: number; project: number } {
  const local = health.broadRules?.local ?? [];
  const project = health.broadRules?.project ?? [];
  return { total: new Set([...local, ...project]).size, local: local.length, project: project.length };
}

// ---------- processes an earlier app run left running (health popover) ----------

/** Epoch ms as the time the popover shows: the time of day today, else the short date and time. */
export function leftoverStartedLabel(startedAt: number, now: Date = new Date()): string {
  const d = new Date(startedAt);
  if (Number.isNaN(d.getTime())) return '';
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? formatTime(d) : formatDayMonthTime(d);
}

/** The indicator is yellow only because of leftover processes: no Sync button and the "Needs attention" label, not "Needs sync". */
export function leftoverOnly(health: Pick<HealthStatus, 'color' | 'leftoverProcesses' | 'ahead' | 'behind' | 'autoPushFailing' | 'conflict'>): boolean {
  return health.color === 'yellow' && (health.leftoverProcesses?.length ?? 0) > 0 && health.ahead === 0 && health.behind === 0 && !health.autoPushFailing && !health.conflict;
}
