// The app's org list and everything per org that is not a chat: watchers, prerequisites, plugin, hq health, auto push.
import { runRecorder } from '../scheduled/recorder-run';
import { readRecords, RECORD_DIR } from '../scheduled/record';
import { resolveHqPath } from '../skills/safe-fs';
import { readClaudeAiTurnedOff } from '../claude/local-settings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PermissionBroker } from '../claude/permissions';
import { broadAllowRulesBySource, droppedRulesBySource, removeDroppedLocalRules } from '../claude/rules';
import { buildPermissionRules, removeSavedAllowRule } from '../claude/rule-lists';
import { parseOrgYaml } from '../hq/parse';
import { buildAbout } from './about';
import { orgIconStamp } from '../hq/org-icon';
import { isHq, loadHq, readDecisionRecord, type LoadedHq } from '../hq/read';
import { findHqs, scanUsualPlaces } from '../hq/discover';
import { OrgRegistry, type OrgEntry } from '../hq/registry';
import { failureLog, watchHq, type HqChange } from '../hq/watch';
import { affectsChart, ChartTracker } from '../hq/org-chart';
import { hqMcpServerNames, readConnectors } from '../hq/connectors';
import { readLocalConnectors } from '../hq/local-connectors';
import { caseWarnings, mcpLaunch } from '../hq/forbidden-connectors';
import { sessionDeny } from '../claude/session-deny';
import { bundledPythonReady, onBundledPythonChange } from '../system/bundled-python';
import { checkPrereqs } from '../system/prereqs';
import { spawnProcess, type Runner } from '../system/exec';
import { cleanupUserScopeAddon, type UserAddonRecord } from '../system/user-addon';
import { trackedSpawner, type Leftover, type ProcessLedger } from '../claude/process-ledger';
import { bundledPluginStatus, devPluginStatus, installPlugin, invalidatePluginList, PLUGIN_LIST_FOCUS_MS, pluginListAge, pluginStatus, updatePlugin, fetchLatestRelease } from '../system/plugin';
import { checkHealth, pullOnOpen, sync as gitSync } from '../git/health';
import { ensureIdentity } from '../git/identity';
import { readRemoteUrls } from '../git/git';
import { AutoPusher } from '../git/autopush';
import { findGh, GithubLogin, ghSignedIn, sendAfterSignIn, sendsToGithubOverHttps, type ConnectResult } from '../git/github-signin';
import { startHistory } from '../git/start-history';
import { classifyGitFailure } from '../git/sync-problem';
import { ALLOW_UNSUPPORTED_ENV, DEV, MIN_PLUGIN_VERSION, SCHEDULED_SECTION } from '../config';
import type { SettingsStore } from '../settings';
import type { PictureDrawer } from '../pictures/draw';
import { OrgSession, threadKey } from './org-session';
import type { GuardScope, RunningItem } from './run-guard';
import { runOrgUpdate } from './update-org';
import type { TurnResult } from './thread';
import { t, tn } from '../../shared/strings';
import { claudeUnsupportedText } from '../../shared/claude-update';
import { checkAgainVars, pluginErrorVars } from '../../shared/button-labels';
import { emptyChart } from '../hq/org-chart';
import { looksContextOf } from '../hq/looks';
import type { LooksContext } from '../../shared/looks';
import { endedNotificationText } from './dispatches';
import { UsageTracker } from '../claude/usage-tracker';
import { UsageRefresher } from '../claude/usage-refresh';
import { runModelList } from '../claude/model-list';
import { ModelLists } from '../claude/model-list-service';
import type { ModelListState } from '../../shared/model-list';
import { bundledPlugin, findPluginDirOrBundled, type BundledPlugin } from '../system/bundled-plugin';
import { PluginTipsSource } from '../tips/plugin-tips';
import { SKILLS_YAML_PARTS } from '../skills/yaml-store';
import { MAX_SKILLS_YAML } from '../../shared/skills-yaml';
import { readHqText } from '../skills/safe-fs';
import { defaultEnv, listPlugins, type PluginInfo } from '../skills/sources';
import { TipsService } from '../tips/service';
import type { ResumeQuoteInput, TipsRead, AboutInfo, AppEvent, ConnectorsInfo, DecisionRecord, Department, Dispatch, HealthStatus, StartHistoryResult, SyncProblem, OrgChart, OrgChartLive, OrgId, OrgSummary, OrgView, PermissionRules, PluginStatus, PrereqStatus, Settings, SettingsPatch, ThreadId, SettingsReset } from '../../shared/types';
import { countOnYou } from '../../shared/waiting';
import { EMPTY_BACKFILL, localDayOf, type BackfillCap, type BackfillMode, type BackfillProgress, type ChapterBackfillEstimateResult, type ChapterBackfillResult, type ChaptersInfo, type ResumeResult } from '../../shared/chapters';
import { readThreadCards, threadsFolderReady } from '../hq/threads';
import { EMPTY_STREAM_FIND, type PendingStreamClose, type StreamCloseResult, type StreamCreateResult, type StreamDetailResult, type StreamFind, type StreamFindEstimateResult, type StreamFindResult, type StreamsInfo } from '../../shared/streams';
import { readPeriodSummaries } from '../hq/period-summaries';
import { dict } from '../../shared/own';
import { ChapterBackfill } from '../chapters/backfill';
import { chaptersFile } from '../chapters/store';
import { buildResume } from '../chapters/resume';
import { StreamFinder } from '../streams/find';
import { streamsFile } from '../streams/store';
import { readStream, readStreams, streamsState } from '../hq/streams';
import { closeStream } from '../hq/stream-write';
import { ScheduledTasks } from '../scheduled/service';
import { recordsResults, resultsSource, type ResultsSource } from './results-recorder';
import { orgTasksOf } from '../scheduled/record';
import type { ScheduledEditPlanResult, ScheduledEditResult, ScheduledEditSaveResult } from '../../shared/scheduled-edit';
import { connectorFactsOf } from '../scheduled/connector-facts';
import { NO_FACTS } from '../scheduled/connectors';
import { readOrgFacts } from '../skills/org-facts';
import { getClaudeAccount } from '../skills/account';
import type { ScheduledActionResult, ScheduledReapproval, ScheduledAddRead, ScheduledAddSource, ScheduledTaskViewResult, ScheduledTimeInput, ScheduledViewData, ScheduledWriteResult } from '../../shared/scheduled';
import type { ScheduledConnectors, ScheduledOrgAccess, ScheduledOrgChoiceResult, ScheduledCreateResult, ScheduledPlanResult } from '../../shared/scheduled-plan';
import type { TrialState } from '../../shared/scheduled-trial';
import { proposeTask } from '../scheduled/propose';

/** How often, at most, a chat's message checks the org's git identity. */
export const IDENTITY_CHECK_MS = 5 * 60_000;

interface OrgRuntime {
  /** The last git identity check: when it started, and its end. */
  identity: { at: number; done: Promise<void> } | null;
  session: OrgSession | null;
  watcher: { close(): void } | null;
  pusher: AutoPusher | null;
  lastSyncAt: string | null;
  syncing: boolean;
  /** Why the last manual sync or sign-in could not send, until one works. */
  syncProblem: SyncProblem | null;
  githubSignIn: NonNullable<HealthStatus['githubSignIn']> | null;
  /** GitHub refused the account `gh` is signed in with, until something gets through: signing in again cannot help. */
  githubRefused: boolean;
  plugin: PluginStatus | null;
  health: HealthStatus | null;
  /** Called when a status refresh shows the hq no longer lags the plugin (see `waitForCosTurn`). */
  hqCurrentWaiters: Set<() => void>;
  /** Set while an Update run has ended with the hq still behind: keeps the warning fresh (see `watchHqLag`). */
  lagWatch: { text: string; stop(): void } | null;
  chart: ChartTracker | null;
  /** Departments of the last good read of org.yaml, for the side panel while the file is unreadable. */
  lastDepartments: Department[] | null;
}

export interface OrgManagerDeps {
  dataDir: string;
  settings: SettingsStore;
  broker: PermissionBroker;
  serverScript: string;
  nodePath: string;
  /** See `OrgSessionDeps.pictureDrawer`. */
  pictureDrawer?: () => PictureDrawer;
  /** `resultPreviewEnabled`: the chats are told to write the result mark, and About says it is on. */
  resultPreview?: boolean;
  emit: (e: AppEvent) => void;
  notify?: (title: string, body: string) => void;
  /** How often a wait for the chief of staff checks that the org and message are still there (ms, default 1000). */
  cosPollMs?: number;
  /** A requirements check ended: the installed Claude Code may have changed. */
  onPrereq?: () => void;
  /** Running work may have changed in any org (a dispatch, a chief of staff thread's busy state): the run guard looks again. */
  onRunningChange?: () => void;
  /** The `claude -p` processes this app starts, recorded so that an earlier run's leftovers are found and this run's are stopped. */
  ledger?: ProcessLedger;
  /** Delay before the one re-read of the hq version when it still lags after the chief of staff's turn (ms, default 3000). */
  updateRecheckMs?: number;
  /** The copy of the plugin bundled in the app (default: `bundledPlugin`; tests). */
  bundled?: () => BundledPlugin | null;
  /** The record of the user-scope add-on the app installed itself, removed once an org has the add-on at project scope. */
  userAddon?: UserAddonRecord;
  /** Command runner for that cleanup (tests). */
  runner?: Runner;
  /** Where a failed cleanup is noted. */
  log?: (line: string) => void;
  /** `SCHEDULED_SECTION` and `SCHEDULED_CREATE` unless a test says otherwise. */
  scheduledEnabled?: boolean;
  scheduledCreateEnabled?: boolean;
}

/** `org.status: closed` in the hq's org.yaml. */
const isClosed = (hq: string): boolean => {
  const f = readOrgFacts(hq);
  return f.ok && f.facts.closed;
};
/** The mode of a backfill call from the renderer: anything but `redo` and `lines` is `find`. */
const backfillModeOf = (m: unknown): BackfillMode => (m === 'redo' || m === 'lines' ? m : 'find');

export class OrgManager {
  readonly registry: OrgRegistry;
  private readonly rt = new Map<OrgId, OrgRuntime>();
  /** `claude -p` processes earlier runs left behind, per org (from the process ledger). */
  private leftovers = new Map<OrgId, Leftover[]>();
  private prereq: PrereqStatus | null = null;
  private claudePath: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Orgs with an Update running (held for the whole run, including the wait for the chief of staff). */
  private readonly updating = new Set<OrgId>();
  /** Orgs with a plugin install running (its action state must not be overwritten by the hq lag warning). */
  private readonly installing = new Set<OrgId>();
  /** Orgs whose background install of the bundled plugin was started in this run (once per org per run; a retry is the user's). */
  private readonly backgroundInstalled = new Set<OrgId>();
  /** Orgs where the app installed the plugin in this run: from then on no process gets the bundled folder, whatever the status says. */
  private readonly installedByApp = new Set<OrgId>();
  /** Orgs showing the "plugin check failed" notice (cleared by the next check that gives a known state). */
  private readonly checkNotice = new Set<OrgId>();
  /** `claude plugin list --json` for an org's folder, read at a process start only when `company/skills.yaml` assigns a plugin skill (kept for a minute). */
  private readonly skillPluginLists = new Map<OrgId, { at: number; list: PluginInfo[] | null }>();
  /** A status read that a process start waits for, per org. */
  private readonly pluginReads = new Map<OrgId, Promise<unknown>>();
  /** Plan usage from every chat's `rate_limit_event` (app-wide: one Claude Code sign-in). */
  readonly usage: UsageTracker;
  /** Reads `claude -p /usage` (no model call) while every chat is idle, and on the user's Refresh. */
  readonly usageRefresh: UsageRefresher;
  /** The models Claude Code reports per org, for the model picker. */
  private readonly models: ModelLists;
  /** Contextual tips above the composer: the installed plugin's tips file plus the app's own. */
  private readonly tips: TipsService;
  /** The chapter backfill of each org (made when first asked for; its store is read then). */
  private readonly backfills = new Map<OrgId, ChapterBackfill>();
  /** The "Find my streams" search of each org (made when first asked for; its store is read then). */
  private readonly finders = new Map<OrgId, StreamFinder>();
  /** The user's cloud scheduled tasks; starts no process while the section is off. */
  private readonly scheduled: ScheduledTasks;
  /** The last view of each org given to the renderer, serialised (see `refreshActiveView`). */
  private readonly sentViews = new Map<OrgId, string>();
  private readonly viewRefreshFailed = failureLog((line) => this.d.log?.(line));

  private pendingCloses: PendingStreamClose[] = [];
  private stopPythonNews: (() => void) | null = null;

  constructor(private readonly d: OrgManagerDeps) {
    this.registry = new OrgRegistry(d.dataDir);
    this.usage = new UsageTracker({ emit: d.emit, notify: d.notify });
    this.tips = new TipsService({
      settings: d.settings,
      // The plugin is found where `claude plugin list` says it is installed (COA_PLUGIN_DIR in development), else the bundled copy, the way the setup wizard does.
      plugin: new PluginTipsSource(async () => (this.claudePath || DEV.pluginDir ? findPluginDirOrBundled(this.claudePath ?? '') : bundledPlugin())),
    });
    this.usageRefresh = new UsageRefresher({
      claudePath: () => (this.canStart() === null ? this.claudePath : null),
      claudeVersion: () => this.prereq?.claude.version ?? null,
      last: () => this.usage.get(),
      update: (info) => this.usage.update(info),
      busy: () => this.runningItems('all').length > 0,
    });
    this.models = new ModelLists({
      // `canStart` covers the sign-in: no reading while signed out.
      key: () => (this.claudeBinary() === null ? null : JSON.stringify([this.claudePath, this.prereq?.claude.version ?? null, this.prereq?.signedIn ?? null])),
      read: async (orgId) => {
        const e = this.registry.get(orgId);
        const claudePath = this.claudeBinary();
        if (!e || !claudePath) return { ok: false, reason: 'notReady' };
        const spawn = d.ledger ? trackedSpawner(d.ledger, spawnProcess, { orgId, hqPath: e.path }) : spawnProcess;
        return runModelList({ spawn, claudePath, cwd: e.path });
      },
      changed: (orgId, models) => d.emit({ type: 'models', orgId, models }),
    });
    this.scheduled = new ScheduledTasks({
      enabled: d.scheduledEnabled,
      createEnabled: d.scheduledCreateEnabled,
      dataDir: d.dataDir,
      broker: d.broker,
      serverScript: d.serverScript,
      nodePath: d.nodePath,
      log: d.log,
      claudePath: () => this.claudeBinary(),
      model: () => DEV.model,
      hqPaths: () => this.registry.list().map((e) => e.path),
      spawn: (orgId) => (d.ledger ? trackedSpawner(d.ledger, spawnProcess, { orgId, hqPath: this.hqPathOf(orgId) }) : spawnProcess),
      account: async () => {
        const claudePath = this.claudeBinary();
        if (claudePath) return getClaudeAccount({ claudePath });
        return { signedOut: this.prereq?.signedIn === false, email: null };
      },
      orgTasks: (orgId) => {
        const hq = this.hqPathOf(orgId);
        const facts = hq === null ? null : readOrgFacts(hq);
        return hq === null ? { whole: false, refs: [] } : orgTasksOf(hq, facts?.ok ? facts.facts.departments : []);
      },
      org: (orgId) => {
        const hq = this.hqPathOf(orgId);
        const facts = hq === null ? null : readOrgFacts(hq);
        return hq !== null && facts?.ok ? { hq, closed: facts.facts.closed, cosName: facts.facts.cosName, departments: facts.facts.departments } : null;
      },
      orgs: () => this.registry.list().map((e) => e.id),
      orgName: (orgId) => this.orgName(orgId),
      remoteUrls: (hq) => readRemoteUrls(hq),
      connectorFacts: (orgId, owner) => {
        const hq = this.hqPathOf(orgId);
        const facts = hq === null ? null : readOrgFacts(hq);
        if (hq === null || !facts?.ok) return NO_FACTS;
        const loaded = this.rt.get(orgId)?.session?.loadedConnectors([]).loaded ?? [];
        return connectorFactsOf(hq, facts.facts.departments, owner, loaded);
      },
      onProblems: (orgId) => {
        this.emitOrgs();
        this.emitView(orgId);
      },
      onTrial: (orgId, trial) => this.d.emit({ type: 'scheduled-trial', orgId, trial }),
      onRead: (orgId) => this.d.emit({ type: 'scheduled', orgId }),
      onResults: (orgId) => this.rt.get(orgId)?.session?.recordResults(),
      unrecorded: (orgId) => this.rt.get(orgId)?.session?.unrecorded() ?? { count: 0, busy: false },
    });
  }

  // ---------- startup ----------

  async init(): Promise<void> {
    if (!this.registry.scannedOnce()) {
      for (const p of scanUsualPlaces(DEV.scanRoot ?? os.homedir())) this.registry.add(p);
      this.registry.markScanned();
    }
    this.d.settings.migrateLegacy(this.registry.list());
    await this.refreshLeftovers();
    for (const o of this.registry.list()) this.watch(o.id);
    this.stopPythonNews = onBundledPythonChange(() => this.pythonChanged());
    await this.refreshPrereqs(null);
    this.usageRefresh.start();
    void this.usageRefresh.tick();
    this.timer = setInterval(() => {
      const id = this.registry.activeId();
      if (id) void this.refreshHealth(id, true);
    }, 5 * 60 * 1000);
  }

  async shutdown(): Promise<void> {
    // First, before anything that can wait or throw.
    this.closePendingStreams();
    this.cancelGithubSignIn();
    this.stopPythonNews?.();
    // No new process from now on (a thread that was about to start one fails its turn), then stop the ones that run.
    this.d.ledger?.close();
    if (this.timer) clearInterval(this.timer);
    this.usageRefresh.stop();
    for (const b of this.backfills.values()) b.pause(); // a headless call in flight is stopped; the cursor stays for the next start
    for (const f of this.finders.values()) f.pause();
    try {
      for (const r of this.rt.values()) {
        r.watcher?.close();
        r.lagWatch?.stop();
        r.pusher?.stop();
        await r.session?.stopAll();
      }
    } finally {
      // Whatever is still alive (a stop that failed or was cut short) goes now.
      this.d.ledger?.killAllSync('SIGKILL');
    }
  }

  /** The Python checks have another answer: the chats say whether they restart, and the window gets the prerequisites again. */
  private pythonChanged(): void {
    for (const r of this.rt.values()) r.session?.emitThreadStates();
    const id = this.registry.activeId();
    void this.refreshPrereqs(null)
      .then(() => (id ? this.refreshPrereqs(id) : null))
      .catch(() => undefined);
  }

  /** Reads the process ledger for `claude -p` processes an earlier run left running (cheap: nothing runs when the ledger has no foreign line). */
  private async refreshLeftovers(): Promise<void> {
    const ledger = this.d.ledger;
    if (!ledger) return;
    try {
      this.leftovers = ledger.hasForeign() ? await ledger.findLeftovers(this.registry.list()) : new Map();
    } catch {
      this.leftovers = new Map();
    }
  }

  /** The "Stop" button of a leftover process in the health popover; false when it is not one of this app's leftovers in that org. */
  async stopLeftoverProcess(orgId: OrgId, pid: number): Promise<boolean> {
    const ledger = this.d.ledger;
    if (!ledger || !this.registry.get(orgId)) return false;
    const ok = await ledger.stopLeftover(orgId, pid, this.registry.list());
    await this.refreshHealth(orgId, false);
    return ok;
  }

  /** Orgs that have a session (department chats exist only there), for the quit check. */
  liveSessions(): Array<{ orgId: OrgId; orgName: string; cosName: string; session: OrgSession }> {
    const out: Array<{ orgId: OrgId; orgName: string; cosName: string; session: OrgSession }> = [];
    for (const [orgId, r] of this.rt) {
      if (!r.session) continue;
      const sum = this.summaries().find((x) => x.id === orgId);
      out.push({ orgId, orgName: sum?.name ?? orgId, cosName: sum?.cosName ?? t('cos.role'), session: r.session });
    }
    return out;
  }

  // ---------- orgs ----------

  summaries(): OrgSummary[] {
    return this.registry.list().map((e) => this.summary(e));
  }

  private summary(e: OrgEntry): OrgSummary {
    const available = isHq(e.path);
    if (!available) return { id: e.id, path: e.path, name: path.basename(e.path), cosName: t('cos.role'), waitingCount: 0, lastOpened: e.lastOpened, available, iconStamp: null };
    const hq = loadHq(e.path);
    return {
      id: e.id,
      path: e.path,
      name: hq.org.name || path.basename(e.path),
      cosName: hq.org.cosName,
      waitingCount: countOnYou(hq.waiting, this.scheduled.problems(e.id)),
      lastOpened: e.lastOpened,
      available,
      iconStamp: orgIconStamp(e.path),
    };
  }

  /** The org to show: the last used one, else the first available one. */
  defaultOrgId(): OrgId | null {
    return this.registry.lastUsed() ?? this.summaries().find((s) => s.available)?.id ?? null;
  }

  emitOrgs(): void {
    this.d.emit({ type: 'orgs', orgs: this.summaries(), activeOrgId: this.defaultOrgId() });
  }

  /** Adds the hq found in or below `folder`. Returns null (and a notice) when there is none. */
  addFromFolder(folder: string): OrgSummary | null {
    const found = findHqs(folder, 3);
    if (!found.length) {
      this.d.emit({ type: 'notice', orgId: null, text: t('org.noHq'), chooseFolder: true });
      return null;
    }
    let first: OrgSummary | null = null;
    for (const p of found) {
      const e = this.registry.add(p);
      this.watch(e.id);
      if (!first) first = this.summaries().find((s) => s.id === e.id) ?? null;
    }
    this.emitOrgs();
    return first;
  }

  /** The org's view, for the renderer: what is returned here counts as sent. */
  view(orgId: OrgId): OrgView | null {
    const v = this.buildView(orgId);
    if (v) this.sentViews.set(orgId, JSON.stringify(v));
    return v;
  }

  private buildView(orgId: OrgId): OrgView | null {
    const e = this.registry.get(orgId);
    if (!e || !isHq(e.path)) return null;
    const hq = loadHq(e.path);
    const org = this.summary(e);
    const { departments, unreadable } = this.panelDepartments(orgId, hq);
    const trial = this.scheduled.currentTrial(orgId);
    return { org, departments, waiting: hq.waiting, frameworkVersion: hq.org.frameworkVersion, codePrefix: hq.org.id, hasStreams: streamsState(e.path) !== 'hidden', scheduledProblems: this.scheduled.problems(orgId), ...(trial ? { scheduledTrial: trial } : {}), ...(isClosed(e.path) ? { closed: true } : {}), ...(unreadable ? { orgUnreadable: true } : {}), ...(hq.waitingUnreadable ? { waitingUnreadable: true } : {}) };
  }

  /**
   * The Departments list of the side panel agrees with the chart: while org.yaml cannot be read, the departments of the
   * last good read stay (the chart keeps its last good chart the same way); with no good read yet there are none.
   */
  private panelDepartments(orgId: OrgId, hq: LoadedHq): { departments: Department[]; unreadable: boolean } {
    const r = this.runtime(orgId);
    if (hq.orgReadable) {
      r.lastDepartments = hq.departments;
      return { departments: hq.departments, unreadable: false };
    }
    return r.lastDepartments ? { departments: r.lastDepartments, unreadable: false } : { departments: [], unreadable: true };
  }

  async activate(orgId: OrgId): Promise<OrgView | null> {
    const e = this.registry.get(orgId);
    if (!e || !isHq(e.path)) return null;
    this.registry.setActive(orgId);
    this.registry.touch(orgId);
    this.session(orgId);
    this.emitOrgs();
    const r = this.runtime(orgId);
    if (!r.pusher) {
      r.pusher = new AutoPusher(e.path, { enabled: () => this.d.settings.autoPush(orgId) });
      r.pusher.on('pushed', () => {
        // Quiet: sync state lives in the health indicator, not in the thread.
        r.lastSyncAt = new Date().toISOString();
        r.syncProblem = null;
        r.githubRefused = false;
        void this.refreshHealth(orgId, false);
      });
      // Only a failure that persisted is emitted by the pusher.
      r.pusher.on('push-failed', () => void this.refreshHealth(orgId, false));
      // Any new commit changes ahead/behind, also when auto push is off.
      r.pusher.on('head-moved', () => void this.refreshHealth(orgId, false));
      await r.pusher.start();
    }
    // Pull on open, then check everything in the background.
    void (async () => {
      const pulled = await pullOnOpen(e.path);
      if (pulled.ok) r.lastSyncAt = new Date().toISOString();
      await this.refreshPrereqs(orgId);
      if (SCHEDULED_SECTION) void this.scheduled.openOrg(orgId).catch(() => undefined);
      await this.refreshHealth(orgId, true);
      this.emitView(orgId);
    })();
    return this.view(orgId);
  }

  session(orgId: OrgId): OrgSession {
    const r = this.runtime(orgId);
    if (r.session) return r.session;
    const e = this.registry.get(orgId);
    if (!e) throw new Error('Unknown org.');
    r.session = new OrgSession(orgId, e.path, path.join(this.d.dataDir, 'orgs', orgId), {
      claudePath: () => this.claudePath,
      claudeKey: () => (this.claudePath && this.prereq?.claude.version ? JSON.stringify([this.claudePath, this.prereq.claude.version]) : null),
      pluginDir: () => this.pluginDirFor(orgId),
      pluginReady: async () => {
        // Also covers orgs made earlier or copied from another computer.
        const r = this.runtime(orgId);
        if (!r.identity || Date.now() - r.identity.at >= IDENTITY_CHECK_MS) r.identity = { at: Date.now(), done: ensureIdentity(e.path) };
        const identity = r.identity.done;
        try {
          await this.pluginReady(orgId);
          await this.primeSkillPlugins(orgId, e.path);
        } finally {
          await identity;
        }
      },
      skillPlugins: () => this.skillPluginLists.get(orgId)?.list ?? null,
      spawner: this.d.ledger ? trackedSpawner(this.d.ledger, spawnProcess, { orgId, hqPath: e.path }) : undefined,
      settings: () => this.d.settings.get(orgId, e.path),
      userDeny: () => this.d.settings.userDenyRules(),
      userArtifactSettings: () => this.d.settings.userArtifactSettings(),
      models: () => this.models.last(orgId),
      broker: this.d.broker,
      serverScript: this.d.serverScript,
      nodePath: this.d.nodePath,
      pictureDrawer: this.d.pictureDrawer,
      resultPreview: this.d.resultPreview,
      planTask: this.scheduled.creates ? (input) => this.proposeScheduledTask(orgId, input) : undefined,
      canStart: () => this.canStart(),
      onSignedOut: () => void this.refreshPrereqs(orgId).catch(() => undefined),
      results: this.resultsSource(orgId),
      onRecording: () => this.d.emit({ type: 'scheduled', orgId }),
      emit: this.d.emit,
      onHandoff: (id, persona) => {
        const name = this.summaries().find((s) => s.id === id)?.name ?? '';
        const text = t('notice.handedOver', { org: name, persona });
        this.d.emit({ type: 'notice', orgId: id, text, openChat: true });
        this.d.notify?.(name, text);
      },
      onRunningChange: () => this.d.onRunningChange?.(),
      onRateLimit: (info) => this.usage.update(info),
      newSessionAfterMs: () => this.d.settings.newSessionAfterMinutes(orgId) * 60_000,
      renewSessionAtTokens: () => this.d.settings.renewSessionAtTokens(orgId),
      onIdleAside: (id, speaker) => {
        const name = this.summaries().find((s) => s.id === id)?.name ?? '';
        const text = t('notice.wroteOnOwn', { org: name, persona: speaker });
        this.d.emit({ type: 'notice', orgId: id, text });
        this.d.notify?.(name, text);
      },
      onDispatches: (dispatches) => this.d.emit({ type: 'dispatches', orgId, dispatches }),
      onDispatchEnded: (dispatch) => {
        this.d.emit({ type: 'dispatch-ended', orgId, dispatch });
        const name = this.summaries().find((s) => s.id === orgId)?.name ?? '';
        this.d.notify?.(name, endedNotificationText(dispatch));
      },
    });
    return r.session;
  }

  /** The results of scheduled runs of one org: only with a plugin that accepts what the app records. */
  private resultsSource(orgId: OrgId): ResultsSource {
    return resultsSource({
      orgId,
      scheduled: this.scheduled,
      gated: () => recordsResults(this.rt.get(orgId)?.plugin),
      hq: () => this.hqPathOf(orgId),
      run: (hq, prompt, signal) => {
        const claudePath = this.claudeBinary();
        if (!claudePath) return Promise.resolve({ ok: false, reason: 'commandFailed' });
        const spawn = this.d.ledger ? trackedSpawner(this.d.ledger, spawnProcess, { orgId, hqPath: hq }) : spawnProcess;
        return runRecorder({ spawn, claudePath, model: DEV.model ?? undefined, hqPaths: this.registry.list().map((e) => e.path), signal }, prompt);
      },
    });
  }

  /** Maps a permission broker thread key back to its org and thread. */
  static parseThreadKey(key: string): { orgId: OrgId; threadId: ThreadId } {
    const i = key.indexOf('|');
    return { orgId: key.slice(0, i), threadId: key.slice(i + 1) as ThreadId };
  }

  static threadKey = threadKey;

  private runtime(orgId: OrgId): OrgRuntime {
    let r = this.rt.get(orgId);
    if (!r) {
      r = { session: null, watcher: null, pusher: null, lastSyncAt: null, syncing: false, syncProblem: null, githubSignIn: null, githubRefused: false, plugin: null, health: null, hqCurrentWaiters: new Set(), lagWatch: null, chart: null, lastDepartments: null, identity: null };
      this.rt.set(orgId, r);
    }
    return r;
  }

  private watch(orgId: OrgId): void {
    const r = this.runtime(orgId);
    const e = this.registry.get(orgId);
    if (r.watcher || !e) return;
    // A folder that is missing now is retried by the watcher.
    r.watcher = watchHq(e.path, (what) => {
      const is = (...kinds: HqChange[]) => what === 'all' || kinds.includes(what);
      if (is('org')) r.session?.refreshNames();
      if (is('org')) void this.scheduled.orgChanged(orgId).catch(() => undefined);
      if (is('inbox')) r.session?.refreshInbox();
      if (is('skills')) this.d.emit({ type: 'skills', orgId }); // company/skills.yaml, .claude/skills or the drafts changed
      if (is('threads')) this.d.emit({ type: 'chapters', orgId }); // a thread card of company/threads/ changed
      if (is('streams', 'threads', 'org')) this.d.emit({ type: 'streams', orgId }); // streams/, the topics they count or org.status changed
      if (is('scheduled')) {
        this.d.emit({ type: 'scheduled', orgId }); // a record of company/scheduled/ changed
        this.scheduled.recordChanged(orgId);
      }
      if (is('org')) void this.refreshPrereqs(orgId);
      if (is('settings')) void this.refreshHealth(orgId, false); // a rule added by hand or by a pull
      if (is('state', 'org', 'skills', 'scheduled')) this.emitView(orgId);
      if (affectsChart(what)) this.emitChart(orgId);
      // Last: it reads every org, and a throw here must not leave this one stale.
      if (is('state', 'org', 'icon')) this.emitOrgs();
    }, undefined, { log: (line) => this.d.log?.(`org ${orgId}: ${line}`) });
  }

  private chartTracker(orgId: OrgId): ChartTracker | null {
    const r = this.runtime(orgId);
    const e = this.registry.get(orgId);
    if (!r.chart && e) r.chart = new ChartTracker(e.path);
    return r.chart;
  }

  /** The chart (org.yaml and `.claude/agents/`) and the live status of its nodes. */
  orgChart(orgId: OrgId): { chart: OrgChart; live: OrgChartLive } {
    const chart = this.chartTracker(orgId)?.read() ?? emptyChart(t('orgChart.err.missing'));
    return { chart, live: this.session(orgId).chartLive(chart.departments) };
  }

  /** The names and departments of the org for resolving its looks, from the chart's last good read; null for an unknown org. */
  looksContext(orgId: OrgId): LooksContext | null {
    const e = this.registry.get(orgId);
    return e ? looksContextOf(this.chartTracker(orgId)?.read() ?? emptyChart(t('orgChart.err.missing'))) : null;
  }

  /** After the app wrote a look file or picture: tells the renderer now instead of when the watcher fires (the watcher still does, with no second event: the chart did not change again). */
  refreshLooks(orgId: OrgId): void {
    this.emitChart(orgId);
  }

  /** Emits `org-chart` when the chart now differs from the last one read. */
  private emitChart(orgId: OrgId): void {
    const chart = this.chartTracker(orgId)?.changed();
    if (chart) this.d.emit({ type: 'org-chart', orgId, chart });
  }

  private emitView(orgId: OrgId): void {
    const v = this.view(orgId);
    if (v) this.d.emit({ type: 'org-view', orgId, view: v });
  }

  /**
   * Reads the active org again and sends its view only if it differs from the last one sent: the safety net for file
   * events the system dropped without saying so (the window comes back, the computer wakes). Never throws.
   * The streams are not part of the view: `streams` is always sent, and the renderer reads them again.
   */
  refreshActiveView(): void {
    const orgId = this.registry.activeId();
    if (!orgId) return;
    this.d.emit({ type: 'streams', orgId });
    try {
      const v = this.buildView(orgId);
      if (!v || JSON.stringify(v) === this.sentViews.get(orgId)) return;
      this.emitView(orgId);
      this.emitOrgs();
    } catch (e) {
      this.viewRefreshFailed(`org ${orgId}: view refresh`, e);
    }
  }

  // ---------- prerequisites and plugin ----------

  /** `checkAgain: false`: the reason is shown where there is no "Check again" (the create wizard). */
  canStart({ checkAgain = true } = {}): string | null {
    const c = this.prereq?.claude;
    if (!c || !c.found || !this.claudePath) return checkAgain ? t('claude.missing', checkAgainVars()) : t('claude.missing.noCheck');
    if (!c.supported && process.env[ALLOW_UNSUPPORTED_ENV] !== '1') return claudeUnsupportedText(c, { checkAgain });
    if (this.prereq?.signedIn === false) return t('signin.required');
    const git = this.prereq?.git;
    if (git && (!git.found || git.devToolsMissing)) return t('git.notReady');
    return null;
  }

  /** The claude binary when sessions may start, else null (the same rule as the org chats). */
  claudeBinary(): string | null {
    return this.canStart() === null ? this.claudePath : null;
  }

  lastPrereq(): PrereqStatus | null {
    return this.prereq;
  }

  /** `force`: read the plugin list again instead of using the cached one (user asked, or the plugin just changed). */
  async refreshPrereqs(orgId: OrgId | null, force = false): Promise<PrereqStatus> {
    const hqPath = orgId ? (this.registry.get(orgId)?.path ?? null) : null;
    const bundled = this.bundled();
    const p = await checkPrereqs({ hqPath, fetchLatest: () => fetchLatestRelease(), forcePlugin: force, bundledVersion: bundled?.version ?? null });
    this.claudePath = p.claude.path;
    if (p.plugin) p.plugin = DEV.pluginDir ? devPluginStatus(p.plugin, DEV.pluginDir) : bundledPluginStatus(p.plugin, bundled);
    this.prereq = p;
    this.models.statusChanged();
    this.d.onPrereq?.();
    if (orgId) {
      const r = this.runtime(orgId);
      r.plugin = p.plugin;
      if (p.plugin && p.plugin.state !== 'unknown' && this.checkNotice.delete(orgId)) {
        this.d.emit({ type: 'plugin-action', orgId, state: { running: false, action: null, error: null, recheck: true } });
      }
      if (p.plugin?.state === 'ok' && !p.plugin.orgUpdateAvailable) for (const fn of [...r.hqCurrentWaiters]) fn();
      if (r.lagWatch && !this.updating.has(orgId) && !this.installing.has(orgId) && p.plugin?.state === 'ok') this.refreshHqLagWarning(orgId, r, p.plugin);
    }
    this.d.emit({ type: 'prereq', orgId, status: p });
    if (orgId && p.plugin?.source === 'bundled') this.startBackgroundInstall(orgId);
    if (orgId) void this.cleanupUserAddon(orgId);
    return p;
  }

  private readonly userAddonCleaning = new Map<OrgId, number>();

  /**
   * Removes the user-scope add-on the app installed itself during Get ready, once this org has the add-on at project
   * scope (checked after every status read, so after org creation and on app start). At most one run per org at a time
   * and one per 30 s while the project copy is not there yet. Never throws: a failure keeps the record and the next app start tries again.
   */
  async cleanupUserAddon(orgId: OrgId): Promise<void> {
    const record = this.d.userAddon;
    const e = this.registry.get(orgId);
    if (!record?.has() || !e || !this.claudePath || DEV.pluginDir) return;
    const last = this.userAddonCleaning.get(orgId);
    if (last !== undefined && (last === 0 || Date.now() - last < 30_000)) return;
    this.userAddonCleaning.set(orgId, 0);
    let at = Date.now();
    try {
      const r = await cleanupUserScopeAddon(this.claudePath, e.path, { record, runner: this.d.runner, log: this.d.log });
      if (r === 'removed') invalidatePluginList();
      if (r === 'failed') at = Number.POSITIVE_INFINITY; // not again in this run: the next app start retries
    } catch {
      // never blocks anything
    }
    this.userAddonCleaning.set(orgId, at);
  }

  private bundled(): BundledPlugin | null {
    return this.d.bundled ? this.d.bundled() : bundledPlugin();
  }

  /**
   * The one decision on which plugin folder a new process loads with `--plugin-dir`: the development folder, else the
   * bundled copy, and only while the last status of this org says it is the copy in use (no installed copy was found)
   * and the app has not installed the plugin in this run (the project install is enabled from that moment, even while the
   * status still says 'bundled', or when the re-read list does not match the folder). Anything else, an unknown status
   * included, loads none: a second copy next to an installed one is worse than none.
   */
  pluginDirFor(orgId: OrgId): string | null {
    if (DEV.pluginDir) return DEV.pluginDir;
    if (this.installedByApp.has(orgId)) return null;
    return this.rt.get(orgId)?.plugin?.source === 'bundled' ? (this.bundled()?.dir ?? null) : null;
  }

  /** Reads the org's plugin list once a minute, and only when a role of `company/skills.yaml` holds a `plugin/` skill (the chats' skills text needs the install path). Never throws. */
  private async primeSkillPlugins(orgId: OrgId, hq: string): Promise<void> {
    try {
      const r = readHqText(hq, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
      if (r.kind !== 'ok' || !/(^|[\s'"-])plugin\//.test(r.text) || !this.claudePath) return;
      const hit = this.skillPluginLists.get(orgId);
      if (hit && Date.now() - hit.at < 60_000) return;
      const claude = this.claudePath;
      const list = await listPlugins(defaultEnv(this.d.dataDir, () => [], () => claude), hq);
      this.skillPluginLists.set(orgId, { at: Date.now(), list });
    } catch {
      // the chat starts without plugin skills
    }
  }

  /**
   * A process start waits here until the plugin status of the org is known, so the decision above is not taken on
   * "never read" (a message sent right after the org opened). With no bundled copy there is nothing to decide: no wait.
   */
  private async pluginReady(orgId: OrgId): Promise<void> {
    // No chat starts before the app knows which Python its scripts get (Windows only).
    await bundledPythonReady();
    if (DEV.pluginDir || !this.bundled() || this.canStart() !== null) return;
    if (!this.rt.get(orgId)?.plugin) {
      let read = this.pluginReads.get(orgId);
      if (!read) {
        read = this.refreshPrereqs(orgId).catch(() => undefined);
        this.pluginReads.set(orgId, read);
        void read.finally(() => this.pluginReads.delete(orgId));
      }
      await read;
    }
    // The check failed (it threw, or `plugin list` gave no answer): the chat starts without the plugin (never two copies), and says so.
    const p = this.rt.get(orgId)?.plugin;
    if (!p || p.state === 'unknown') {
      this.checkNotice.add(orgId);
      this.d.emit({ type: 'plugin-action', orgId, state: { running: false, action: null, error: t('plugin.check.failed'), recheck: true } });
    }
  }

  /**
   * The bundled copy runs the org, and the app also installs the plugin at project scope (so the org works from Claude
   * Code in a terminal too). Once per org per run, in the background: no run guard, no restart (once the install succeeds the
   * org is marked `installedByApp`, so the next message of a chat drops `--plugin-dir`, see `pluginDirFor`). A failure is not blocking: the status stays 'bundled' and the UI offers a retry.
   */
  private startBackgroundInstall(orgId: OrgId): void {
    const e = this.registry.get(orgId);
    if (!e || DEV.pluginDir || !this.claudePath || this.canStart() !== null) return;
    if (this.backgroundInstalled.has(orgId) || this.installing.has(orgId) || this.updating.has(orgId)) return;
    this.backgroundInstalled.add(orgId);
    this.installing.add(orgId);
    const claude = this.claudePath;
    void (async () => {
      let res: { ok: boolean; error: string | null; detail?: string | null };
      this.d.emit({ type: 'plugin-action', orgId, state: { running: true, action: 'install', error: null, background: true } });
      try {
        res = await installPlugin(claude, e.path, undefined, undefined, 'topBar');
      } catch (err) {
        res = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      this.installing.delete(orgId);
      this.d.emit({ type: 'plugin-action', orgId, state: { running: false, action: 'install', error: res.ok ? null : (res.error ?? t('plugin.err.install.topBar', pluginErrorVars('topBar'))), ...(res.detail ? { detail: res.detail } : {}), background: true } });
      if (res.ok) {
        this.installedByApp.add(orgId);
        invalidatePluginList(e.path);
        await this.refreshPrereqs(orgId, true);
        await this.refreshHealth(orgId, false);
      }
    })();
  }

  /** The window got focus: when the active org's plugin list is old, read it again (a plugin changed from a terminal). */
  refreshStalePlugin(): void {
    const id = this.registry.activeId();
    const hq = id ? this.registry.get(id)?.path : null;
    if (!id || !hq) return;
    const age = pluginListAge(hq);
    if (age !== null && age > PLUGIN_LIST_FOCUS_MS) void this.refreshPrereqs(id, true);
  }

  async installPlugin(orgId: OrgId): Promise<void> {
    // With the bundled copy in use, the top bar's Retry started this and shows the failure.
    const shownIn = this.rt.get(orgId)?.plugin?.source === 'bundled' ? 'topBar' : 'setup';
    await this.pluginAction(orgId, 'install', (claude, hq) => installPlugin(claude, hq, undefined, undefined, shownIn));
  }

  /** The one Update button: plugin (when behind), restart, then the chief of staff applies the hq migrations. One run per org at a time. */
  async updateOrg(orgId: OrgId): Promise<void> {
    const e = this.registry.get(orgId);
    if (!e || !this.claudePath || this.updating.has(orgId)) return;
    this.updating.add(orgId);
    this.rt.get(orgId)?.lagWatch?.stop(); // a new run replaces the old warning
    const claude = this.claudePath;
    let waiting: Promise<void> = Promise.resolve();
    try {
      const outcome = await runOrgUpdate({
        status: async () => (await this.refreshPrereqs(orgId)).plugin,
        updatePlugin: async (latest) => {
          const res = await updatePlugin(claude, e.path, undefined, latest);
          invalidatePluginList(e.path); // the next status must read the list again
          return res;
        },
        restart: async () => {
          await this.rt.get(orgId)?.session?.restartSessions();
        },
        sendToCos: (text) => {
          const tag = `apply-hq-update:${Date.now()}`;
          // Listen before the message is sent, so the end of its turn cannot be missed.
          waiting = this.waitForCosTurn(orgId, tag);
          waiting.catch(() => undefined);
          this.session(orgId).send('cos', text, tag);
        },
        waitForCos: () => waiting,
        emit: (state) => this.d.emit({ type: 'plugin-action', orgId, state }),
        message: t('cos.msg.applyHqUpdate', { update: t('plugin.update') }),
        cosName: this.session(orgId).cos.speaker,
        recheckMs: this.d.updateRecheckMs,
      });
      if (outcome === 'hq-not-applied') this.watchHqLag(orgId);
    } finally {
      this.updating.delete(orgId);
    }
    await this.refreshHealth(orgId, false);
  }

  /**
   * After an Update run ended with the hq still behind, the warning is not final: the migration can finish later (a
   * background worker, later chief of staff turns). Every later end of a chief of staff turn re-reads the status, as
   * does every org.yaml change (the hq watcher calls `refreshPrereqs`); `refreshHqLagWarning` then clears or updates the text.
   */
  private watchHqLag(orgId: OrgId): void {
    const r = this.runtime(orgId);
    r.lagWatch?.stop();
    const cos = this.session(orgId).cos;
    const onEnd = () => void this.refreshPrereqs(orgId);
    cos.onTurnEnd(onEnd);
    r.lagWatch = {
      text: t('plugin.err.hqNotApplied', { org: r.plugin?.hqFrameworkVersion ?? '?', cosName: cos.speaker }),
      stop: () => {
        cos.offTurnEnd(onEnd);
        r.lagWatch = null;
      },
    };
  }

  private refreshHqLagWarning(orgId: OrgId, r: OrgRuntime, p: PluginStatus): void {
    const w = r.lagWatch;
    if (!w) return;
    const text = p.orgUpdateAvailable ? t('plugin.err.hqNotApplied', { org: p.hqFrameworkVersion ?? '?', cosName: this.session(orgId).cos.speaker }) : null;
    if (text === null) w.stop();
    else if (text === w.text) return;
    else w.text = text;
    this.d.emit({ type: 'plugin-action', orgId, state: { running: false, action: 'update', error: text, step: null } });
  }

  /**
   * Resolves when the chief of staff turn that handles the message tagged `tag` ends (not an earlier turn: the tag
   * comes back in `TurnResult.sent`, whichever message of the batch it answers), or when a status refresh shows the hq no longer lags. Rejects when the org is
   * removed or the message is dropped (thread stopped). Removes its listeners when done.
   */
  private waitForCosTurn(orgId: OrgId, tag: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const cos = this.session(orgId).cos;
      const r = this.runtime(orgId);
      const finish = (err?: Error) => {
        cos.offTurnEnd(onEnd);
        r.hqCurrentWaiters.delete(onCurrent);
        clearInterval(poll);
        if (err) reject(err);
        else resolve();
      };
      const onEnd = (res: TurnResult) => {
        if (res.sent.some((m) => m.tag === tag) && !res.notStarted) finish(); // a message that never started is reported by the poll below as dropped
      };
      const onCurrent = () => finish();
      const poll = setInterval(() => {
        if (!this.registry.get(orgId)) finish(new Error(t('plugin.err.orgGone')));
        else if (!cos.hasTag(tag)) finish(new Error(t('plugin.err.messageDropped', { cosName: cos.speaker })));
      }, this.d.cosPollMs ?? 1000);
      poll.unref?.();
      cos.onTurnEnd(onEnd);
      r.hqCurrentWaiters.add(onCurrent);
    });
  }

  private async pluginAction(orgId: OrgId, action: 'install', fn: (claude: string, hq: string) => Promise<{ ok: boolean; error: string | null }>): Promise<void> {
    const e = this.registry.get(orgId);
    if (!e || !this.claudePath) return;
    if (this.installing.has(orgId)) return;
    this.installing.add(orgId);
    this.rt.get(orgId)?.lagWatch?.stop();
    this.d.emit({ type: 'plugin-action', orgId, state: { running: true, action, error: null } });
    try {
      const res = await fn(this.claudePath, e.path);
      if (res.ok && action === 'install') this.installedByApp.add(orgId);
      // Load the new plugin: let turns in flight finish, then restart this org's processes. While the bundled copy runs the
      // chats, no restart: the next message of each chat starts a process without `--plugin-dir` (see `pluginDirFor`).
      if (res.ok && this.rt.get(orgId)?.plugin?.source !== 'bundled') await this.rt.get(orgId)?.session?.restartSessions();
      this.d.emit({ type: 'plugin-action', orgId, state: { running: false, action, error: res.ok ? null : res.error } });
    } finally {
      this.installing.delete(orgId);
    }
    await this.refreshPrereqs(orgId, true);
    await this.refreshHealth(orgId, false);
  }

  // ---------- models ----------

  /** The models of an org as they are now; a reading that is due starts and ends with a `models` event. */
  getModels(orgId: OrgId): ModelListState {
    return this.registry.get(orgId) ? this.models.get(orgId) : { models: null, loading: false, reason: 'notReady' };
  }

  retryModels(orgId: OrgId): ModelListState {
    return this.registry.get(orgId) ? this.models.retry(orgId) : { models: null, loading: false, reason: 'notReady' };
  }

  // ---------- hq health ----------

  async refreshHealth(orgId: OrgId, fetch: boolean): Promise<HealthStatus | null> {
    const e = this.registry.get(orgId);
    if (!e || !isHq(e.path)) return null;
    const r = this.runtime(orgId);
    const p = r.plugin;
    const plugin = !p ? 'unknown' : p.state === 'ok' ? (p.belowMinimum ? 'old' : 'ok') : p.state === 'unknown' ? 'unknown' : 'missing';
    const h = await checkHealth(e.path, {
      plugin,
      pluginMinimum: MIN_PLUGIN_VERSION,
      autoPushFailing: r.pusher?.failing ?? false,
      pushError: r.pusher?.lastError ?? null,
      lastSyncAt: r.lastSyncAt,
      fetch,
      syncing: r.syncing,
      syncProblem: r.syncProblem ?? r.pusher?.problem,
      accountRefused: r.githubRefused,
    });
    const dropped = droppedRulesBySource(e.path);
    const broad = broadAllowRulesBySource(e.path);
    let health: HealthStatus = dropped.local.length || dropped.project.length ? { ...h, droppedRules: dropped } : h;
    if (broad.local.length || broad.project.length) health = { ...health, broadRules: broad };
    if (h.syncProblem === 'signIn' && findGh() && (await sendsToGithubOverHttps(e.path))) health = { ...health, signInOffered: true };
    if (r.githubSignIn) health = { ...health, githubSignIn: r.githubSignIn };
    await this.refreshLeftovers();
    const left = this.leftovers.get(orgId) ?? [];
    if (left.length > 0) {
      // A warning, not a problem: only a healthy indicator turns yellow (anything worse keeps its own sentence).
      const warn = health.color === 'green' ? { color: 'yellow' as const, ...(health.syncing ? {} : { sentence: tn('health.yellow.leftover', left.length) }) } : {};
      health = { ...health, ...warn, leftoverProcesses: left.map((l) => ({ pid: l.pid, startedAt: l.startedAt })) };
    }
    if (fetch && h.color === 'green' && !r.lastSyncAt) {
      r.lastSyncAt = new Date().toISOString();
      health = { ...health, lastSyncAt: r.lastSyncAt };
    }
    r.health = health;
    this.d.emit({ type: 'health', orgId, status: health });
    return health;
  }

  async getHealth(orgId: OrgId): Promise<HealthStatus | null> {
    return this.runtime(orgId).health ?? this.refreshHealth(orgId, false);
  }

  /** The "Try again" button: run the automatic push now, then refresh health. */
  async retryPush(orgId: OrgId): Promise<boolean> {
    const r = this.runtime(orgId);
    r.syncProblem = null;
    await this.tryGithubAccountAgain(orgId);
    await r.pusher?.retryNow();
    await this.refreshHealth(orgId, false);
    return !r.pusher?.failing;
  }

  /** "Start keeping history": the first save, then health is read again and the automatic sender watches the new history. */
  async startHistory(orgId: OrgId): Promise<StartHistoryResult> {
    const e = this.registry.get(orgId);
    if (!e || !isHq(e.path)) return { ok: false, reason: 'failed' };
    const result = await startHistory(e.path);
    const r = this.runtime(orgId);
    if (result.ok && r.pusher) {
      r.pusher.stop();
      await r.pusher.start();
    }
    await this.refreshHealth(orgId, false);
    return result;
  }

  // ---------- GitHub sign-in (one at a time: gh's sign-in is the computer's) ----------

  private githubLogin: { orgId: OrgId; login: GithubLogin } | null = null;

  /** Only the state of the sign-in changes: the rest of the health stays as the person sees it. */
  private setGithubSignIn(orgId: OrgId, state: OrgRuntime['githubSignIn']): void {
    const r = this.runtime(orgId);
    r.githubSignIn = state;
    if (!r.health) return;
    r.health = { ...r.health, githubSignIn: state ?? undefined };
    this.d.emit({ type: 'health', orgId, status: r.health });
  }

  /** "Sign in to GitHub": gh's browser sign-in, then the sending is retried. */
  async signInGithub(orgId: OrgId, openDevicePage: () => void): Promise<void> {
    const e = this.registry.get(orgId);
    const gh = findGh();
    // gh's sign-in is the computer's: while another org's waits, say so.
    const busy = (): boolean => {
      if (this.githubLogin && this.githubLogin.orgId !== orgId) this.setGithubSignIn(orgId, { running: false, code: null, error: 'busy' });
      return this.githubLogin !== null;
    };
    if (busy() || !gh || !e || !isHq(e.path) || !(await sendsToGithubOverHttps(e.path)) || busy()) return;
    const login = new GithubLogin();
    this.githubLogin = { orgId, login };
    const r = this.runtime(orgId);
    try {
      this.setGithubSignIn(orgId, { running: true, code: null, error: null });
      const outcome = await login.run(gh, (code) => {
        this.setGithubSignIn(orgId, { running: true, code, error: null });
        openDevicePage();
      });
      if (outcome !== 'signedIn') {
        this.setGithubSignIn(orgId, outcome === 'cancelled' ? null : { running: false, code: null, error: outcome });
        return;
      }
      // Signed in: nothing left to cancel.
      this.setGithubSignIn(orgId, { running: true, code: null, error: null, sending: true });
      const sent = await sendAfterSignIn(e.path, gh);
      this.tellGithubLink(orgId, sent);
      // Still asked for a sign-in: say it, or the same button would just come back.
      r.githubSignIn = sent.problem === 'signIn' ? { running: false, code: null, error: 'notSent' } : null;
      r.syncProblem = sent.problem;
      r.githubRefused = sent.problem === 'permission';
      // Newer commits on GitHub: the pusher pulls and sends now. Any other failure leaves it retrying on its own.
      if (sent.behind) await r.pusher?.retryNow();
      if (sent.ok) {
        r.lastSyncAt = new Date().toISOString();
        r.pusher?.markSynced();
      }
      await this.refreshHealth(orgId, true);
    } catch (err) {
      console.error('could not sign in to GitHub', err);
      this.setGithubSignIn(orgId, { running: false, code: null, error: 'failed' });
    } finally {
      this.githubLogin = null;
      for (const [id, other] of this.rt) if (other.githubSignIn?.error === 'busy') this.setGithubSignIn(id, null);
    }
  }

  /** Says what became of the org's git settings; a link that stayed only because the undo failed is no success. */
  private tellGithubLink(orgId: OrgId, sent: ConnectResult): void {
    if (sent.linked) this.d.emit({ type: 'notice', orgId, text: t(sent.ok || sent.behind ? 'notice.githubLinked' : 'notice.githubLinkStayed') });
  }

  /**
   * "Try again" after a refused account: git is not linked to `gh` then, so access given since would go unseen. Sends
   * with `gh` once more (and links only if GitHub accepts it). A `gh` no longer signed in can be offered the sign-in again.
   */
  private async tryGithubAccountAgain(orgId: OrgId): Promise<void> {
    const r = this.runtime(orgId);
    const e = this.registry.get(orgId);
    if (!r.githubRefused || this.githubLogin || !e || !isHq(e.path)) return;
    const gh = findGh();
    if (!gh || !(await ghSignedIn(gh))) {
      r.githubRefused = false;
      return;
    }
    const sent = await sendAfterSignIn(e.path, gh);
    this.tellGithubLink(orgId, sent);
    if (sent.ok || sent.behind) r.githubRefused = false;
  }

  cancelGithubSignIn(): void {
    this.githubLogin?.login.cancel();
  }

  /** Chat > New Session: the chief of staff's next message from idle starts a new session. False when one is already requested. */
  newSession(orgId: OrgId): boolean {
    return this.session(orgId).newCosSession();
  }

  /** The "Clean up" button: removes the too-broad rules from the org's settings.local.json (only), then refreshes health. */
  async cleanUpIgnoredRules(orgId: OrgId): Promise<number> {
    const e = this.registry.get(orgId);
    if (!e || !isHq(e.path)) throw new Error('Unknown org.');
    const removed = removeDroppedLocalRules(e.path); // throws when the file is missing or not valid JSON
    await this.refreshHealth(orgId, false);
    return removed;
  }

  async sync(orgId: OrgId): Promise<boolean> {
    const e = this.registry.get(orgId);
    if (!e) return false;
    const r = this.runtime(orgId);
    r.syncing = true;
    await this.refreshHealth(orgId, false);
    await this.tryGithubAccountAgain(orgId);
    const res = await gitSync(e.path);
    r.syncing = false;
    if (res.ok) {
      r.lastSyncAt = new Date().toISOString();
      r.syncProblem = null;
      r.githubRefused = false;
      r.pusher?.markSynced();
    } else {
      r.syncProblem = classifyGitFailure(res.detail ?? res.error);
      this.d.emit({ type: 'notice', orgId, text: t('notice.syncFailed', { error: res.error ?? '' }) });
    }
    await this.refreshHealth(orgId, true);
    return res.ok;
  }

  // ---------- settings (per org) ----------

  getSettings(orgId: OrgId): Settings {
    return this.d.settings.get(orgId, this.hqPathOf(orgId));
  }

  /** The contextual tips of this org; null when the org is unknown or its hq could not be read. */
  async getTips(orgId: OrgId): Promise<TipsRead | null> {
    const hqPath = this.registry.get(orgId)?.path;
    return hqPath ? this.tips.list(orgId, hqPath) : null;
  }

  dismissTip(orgId: OrgId, tipId: string): void {
    if (this.registry.get(orgId)) this.tips.dismiss(orgId, tipId);
  }

  setSettings(orgId: OrgId, patch: SettingsPatch): Settings {
    const s = this.d.settings.set(orgId, this.hqPathOf(orgId), patch);
    this.d.emit({ type: 'settings', orgId, settings: s });
    // The mode of a running chat changes at its next message: show the note in every chat of the org now.
    if (patch.permissionMode !== undefined) this.rt.get(orgId)?.session?.emitThreadStates();
    return s;
  }

  resetSettings(orgId: OrgId): SettingsReset | null {
    const hqPath = this.hqPathOf(orgId);
    const done = this.d.settings.resetUnreadable(orgId);
    if (!done) return null;
    const settings = this.d.settings.get(orgId, hqPath);
    this.d.emit({ type: 'settings', orgId, settings });
    return { settings, backup: done.backup };
  }

  /** Restarts this org's chats once the reply in flight and the queue are done, so new settings take effect. */
  async applySettings(orgId: OrgId): Promise<void> {
    await this.rt.get(orgId)?.session?.restartSessions();
  }

  // ---------- running work (for the run guard) ----------

  /** What runs now in one org, or in every org that has a session (work in other orgs is never listed for an org-scoped action). */
  runningItems(scope: GuardScope): RunningItem[] {
    const ids = scope === 'all' ? [...this.rt.keys()] : [scope];
    const out: RunningItem[] = [];
    for (const id of ids) {
      const session = this.rt.get(id)?.session;
      if (!session) continue;
      out.push(...session.runningItems(this.orgName(id)));
    }
    return out;
  }

  /** Stops one org's running work for an action the user confirmed (see `OrgSession.forceStop`). */
  async forceStop(orgId: OrgId, actionLabel: string): Promise<void> {
    await this.rt.get(orgId)?.session?.forceStop(actionLabel);
  }

  /** Shows that an action waits for this org's work to end: a line in its chief of staff thread and a notice. */
  notePending(orgId: OrgId, text: string): void {
    this.rt.get(orgId)?.session?.noteInCos(text);
    this.d.emit({ type: 'notice', orgId, text: t('guard.pending.notice', { org: this.orgName(orgId), text }) });
  }

  private orgName(orgId: OrgId): string {
    const e = this.registry.get(orgId);
    if (!e) return '';
    return isHq(e.path) ? loadHq(e.path).org.name || path.basename(e.path) : path.basename(e.path);
  }

  /** The org's allow and deny rules for the Settings window. Reads files only: the org need not be active. */
  getPermissionRules(orgId: OrgId): PermissionRules {
    return buildPermissionRules(this.hqPathOf(orgId), this.d.settings.userDenyRules());
  }

  /**
   * Removes one rule saved with "Always allow" (settings.local.json), makes the broker forget the requests it remembered
   * under it for this run, and refreshes the chats' "applies from your next message" note. Returns the lists after.
   */
  removeSavedRule(orgId: OrgId, rule: string): PermissionRules {
    const hqPath = this.hqPathOf(orgId);
    if (typeof rule === 'string' && removeSavedAllowRule(hqPath, rule)) {
      this.d.broker.forgetRule(hqPath, rule);
      this.rt.get(orgId)?.session?.emitThreadStates();
    }
    return this.getPermissionRules(orgId);
  }

  /** App, Claude Code, plugin and org versions for the About section; nothing is fetched. */
  getAbout(orgId: OrgId, appVersion: string): AboutInfo {
    const hqPath = this.hqPathOf(orgId);
    let frameworkVersion: string | null = null;
    try {
      frameworkVersion = parseOrgYaml(fs.readFileSync(path.join(hqPath, 'org.yaml'), 'utf8')).frameworkVersion;
    } catch {
      // no readable org.yaml: unknown
    }
    return buildAbout({ appVersion, prereq: this.prereq, plugin: this.rt.get(orgId)?.plugin ?? null, frameworkVersion, hqPath, resultPreview: this.d.resultPreview });
  }

  /** What the Scheduled section shows for the org (see `scheduled/service.ts`). */
  getScheduled(orgId: OrgId, force: boolean): Promise<ScheduledViewData> {
    return this.scheduledFor(orgId).openSection(orgId, { force });
  }

  getScheduledStored(orgId: OrgId): ScheduledViewData {
    return this.scheduledFor(orgId).stored(orgId);
  }

  getScheduledTask(orgId: OrgId, id: string): Promise<ScheduledTaskViewResult> {
    return this.scheduledFor(orgId).detail(orgId, id);
  }

  getScheduledReports(orgId: OrgId, id: string): Promise<void> {
    return this.scheduledFor(orgId).reports(orgId, id);
  }

  recordScheduledResults(orgId: OrgId): Promise<boolean> {
    return this.session(orgId).recordResultsNow();
  }

  /** The record of one of the org's tasks, when it is a plain file. */
  scheduledNotePath(orgId: OrgId, id: string): string | null {
    const hq = this.hqPathOf(orgId);
    const record = hq === null ? undefined : readRecords(hq).tasks.find((x) => x.id === id);
    const file = record && resolveHqPath(hq!, [...RECORD_DIR, `${record.slug}.md`]);
    return file && file.exists && fs.lstatSync(file.abs).isFile() ? file.abs : null;
  }

  readScheduledForAdd(orgId: OrgId, source: ScheduledAddSource): Promise<ScheduledAddRead> {
    return this.scheduledFor(orgId).readForAdd(orgId, source);
  }

  addScheduledTask(orgId: OrgId, input: { id: string; token: string; owner: string }): Promise<ScheduledWriteResult> {
    return this.scheduledFor(orgId).add(orgId, input);
  }

  keepScheduledChange(orgId: OrgId, input: { id: string; token: string }): Promise<ScheduledWriteResult> {
    return this.scheduledFor(orgId).keepChange(orgId, input);
  }

  /** The action may come from a problem card: an open Scheduled view reads again. */
  private acted<T>(orgId: OrgId, work: Promise<T>): Promise<T> {
    return work.finally(() => this.d.emit({ type: 'scheduled', orgId }));
  }

  pauseScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).pause(orgId, input));
  }

  saveScheduledTask(orgId: OrgId, input: { id: string }): Promise<boolean> {
    return this.acted(orgId, this.scheduledFor(orgId).saveTask(orgId, input));
  }

  runScheduledTask(orgId: OrgId, input: { id: string; seenRunning?: string; onlyCheck?: true }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).run(orgId, input));
  }

  resumeScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).resume(orgId, input));
  }

  withdrawScheduledApproval(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).withdraw(orgId, input));
  }

  getScheduledReapproval(orgId: OrgId, input: { id: string }): Promise<ScheduledReapproval> {
    return this.scheduledFor(orgId).reapproval(orgId, input);
  }

  reapproveScheduledTask(orgId: OrgId, input: { id: string; token: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).reapprove(orgId, input));
  }

  setScheduledTime(orgId: OrgId, input: Omit<ScheduledTimeInput, 'schedule'> & { schedule: ScheduledTimeInput['schedule'] | null }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).setTime(orgId, input));
  }

  deleteScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).remove(orgId, input));
  }

  deleteOtherScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).removeOther(orgId, input));
  }

  dismissScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult> {
    return this.acted(orgId, this.scheduledFor(orgId).dismissEnded(orgId, input));
  }

  planScheduledTask(orgId: OrgId, input: unknown): Promise<ScheduledPlanResult> {
    return this.scheduledFor(orgId).plan(orgId, input);
  }

  planScheduledEdit(orgId: OrgId, input: unknown): Promise<ScheduledEditPlanResult> {
    return this.scheduledFor(orgId).planEdit(orgId, input);
  }

  saveScheduledEdit(orgId: OrgId, input: unknown): Promise<ScheduledEditSaveResult> {
    return this.acted(orgId, this.scheduledFor(orgId).saveEdit(orgId, input));
  }

  approveScheduledEdit(orgId: OrgId, input: { planId: string }): Promise<ScheduledEditResult> {
    return this.acted(orgId, this.scheduledFor(orgId).approveEdit(orgId, input));
  }

  getScheduledOrgAccess(orgId: OrgId): Promise<ScheduledOrgAccess> {
    return this.scheduledFor(orgId).orgAccess(orgId);
  }

  chooseScheduledOrg(orgId: OrgId, input: { repository: string; visibility: string }): Promise<ScheduledOrgChoiceResult> {
    return this.scheduledFor(orgId).chooseOrg(orgId, input);
  }

  /** The chief of staff's `propose_scheduled_task`: the card goes to the chat, and only the user's press there creates. */
  private proposeScheduledTask(orgId: OrgId, input: unknown): Promise<{ ok: boolean; message: string }> {
    const hq = this.hqPathOf(orgId);
    const facts = hq === null ? null : readOrgFacts(hq);
    return proposeTask(input, {
      plan: (plan) => this.scheduledFor(orgId).plan(orgId, plan),
      departments: facts?.ok ? facts.facts.departments.map((d) => d.id) : [],
      connectors: (owner) => this.scheduledFor(orgId).connectorsFor(orgId, owner),
      orgAccess: () => this.scheduledFor(orgId).orgAccess(orgId),
      show: (card) => this.d.emit({ type: 'scheduled-plan', orgId, card }),
    });
  }

  dismissScheduledCreation(orgId: OrgId, key: string): boolean {
    return this.scheduledFor(orgId).dismissLateCreation(orgId, key);
  }

  createScheduledTask(orgId: OrgId, input: { planId: string }): Promise<ScheduledCreateResult> {
    return this.acted(orgId, this.scheduledFor(orgId).create(orgId, input));
  }

  getScheduledConnectors(orgId: OrgId, owner: string): ScheduledConnectors {
    return this.scheduledFor(orgId).connectorsFor(orgId, owner);
  }

  discardScheduledPlan(orgId: OrgId, planId: string): void {
    this.scheduledFor(orgId).discardPlan(orgId, planId);
  }

  getScheduledTrial(orgId: OrgId, { planId }: { planId: string }): TrialState {
    return this.scheduledFor(orgId).trial(orgId, planId);
  }

  tryScheduledPlan(orgId: OrgId, { planId }: { planId: string }): Promise<TrialState> {
    return this.scheduledFor(orgId).tryPlan(orgId, planId);
  }

  stopScheduledTrial(orgId: OrgId, { planId }: { planId: string }): TrialState {
    return this.scheduledFor(orgId).stopTrial(orgId, planId);
  }

  dismissScheduledProblem(orgId: OrgId, input: { taskId: string; kind: string; key: string }): boolean {
    return this.scheduledFor(orgId).dismiss(orgId, input);
  }

  private scheduledFor(orgId: OrgId): ScheduledTasks {
    if (!this.registry.get(orgId)) throw new Error('Unknown org.');
    return this.scheduled;
  }

  getDispatches(orgId: OrgId): Dispatch[] {
    return this.session(orgId).dispatches();
  }

  ackDispatches(orgId: OrgId, ids: string[]): void {
    this.session(orgId).ackDispatches(ids);
  }

  /**
   * Connectors per department, the forbidden ones (org.yaml and accounts.local.yaml), the hq's own `.mcp.json` servers and
   * what the org's chats loaded (from their init messages). Reads files only (no write path): the org need not be active;
   * without a live session nothing is loaded yet (`started: false`) and the kept-out servers come from the deny list a new chat would get.
   */
  getConnectors(orgId: OrgId): ConnectorsInfo {
    const hqPath = this.hqPathOf(orgId);
    const info = readConnectors(hqPath);
    const d = sessionDeny(hqPath, this.d.settings.userDenyRules());
    const launch = mcpLaunch(d.deny, d.keptOut);
    const live = this.rt.get(orgId)?.session?.loadedConnectors(d.deny) ?? { started: false, loaded: [] };
    const known = [...live.loaded.map((l) => l.name), ...hqMcpServerNames(hqPath)];
    return {
      ...info,
      local: readLocalConnectors(hqPath),
      forbiddenProblems: d.problems,
      forbiddenWarnings: caseWarnings(d.forbidden, known),
      session: { ...live, keptOut: launch.keptOut, claudeAiOff: launch.claudeAiOff, claudeAiTurnedOff: readClaudeAiTurnedOff(hqPath), forbiddenRules: d.forbidden, mcpLocked: d.problems.length > 0 },
    };
  }

  /** One decision record of the org by number; null on any problem (see `readDecisionRecord`), also for an unknown org. */
  readDecision(orgId: OrgId, number: string): DecisionRecord | null {
    const e = this.registry.get(orgId);
    return e ? readDecisionRecord(e.path, number) : null;
  }

  // ---------- chat chapters ----------

  private backfill(orgId: OrgId): ChapterBackfill | null {
    const e = this.registry.get(orgId);
    if (!e) return null;
    let b = this.backfills.get(orgId);
    if (!b) {
      b = new ChapterBackfill({
        file: chaptersFile(this.d.dataDir, orgId),
        hqPath: e.path,
        entries: () => this.session(orgId).cosEntries(),
        claudePath: () => this.claudePath,
        canStart: () => this.canStart(),
        model: () => DEV.model,
        spawn: this.d.ledger ? trackedSpawner(this.d.ledger, spawnProcess, { orgId, hqPath: e.path }) : spawnProcess,
        existingSlugs: () => readThreadCards(e.path).map((c) => c.slug),
        emit: (status) => this.d.emit({ type: 'chapter-backfill', orgId, status }),
        cardsWritten: () => this.d.emit({ type: 'chapters', orgId }),
      });
      this.backfills.set(orgId, b);
    }
    return b;
  }

  /** The thread cards of `company/threads/`, the chapters of the backfill and its progress. A missing folder gives `notReady: 'updateOrg'` and no cards. */
  getChapters(orgId: OrgId): ChaptersInfo {
    const e = this.registry.get(orgId);
    const b = this.backfill(orgId);
    if (!e || !b) return { cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: dict(), problems: [] }, notReady: 'updateOrg' };
    return {
      cards: readThreadCards(e.path),
      periods: readPeriodSummaries(e.path),
      backfillChapters: b.chapters(),
      backfill: b.status(),
      dismissed: this.d.settings.chapterBackfillDismissed(orgId),
      ...(threadsFolderReady(e.path) ? {} : { notReady: 'updateOrg' as const }),
    };
  }

  estimateChapterBackfill(orgId: OrgId, cap: BackfillCap, mode?: BackfillMode): ChapterBackfillEstimateResult {
    return this.backfill(orgId)?.estimate(cap === 'all' ? 'all' : '30d', backfillModeOf(mode)) ?? { ok: false, reason: 'unknownOrg' };
  }

  startChapterBackfill(orgId: OrgId, cap: BackfillCap, mode?: BackfillMode): Promise<ChapterBackfillResult> {
    return this.backfill(orgId)?.start(cap === 'all' ? 'all' : '30d', backfillModeOf(mode)) ?? Promise.resolve({ ok: false, reason: 'unknownOrg' });
  }

  pauseChapterBackfill(orgId: OrgId): BackfillProgress | null {
    return this.backfill(orgId)?.pause() ?? null;
  }

  dismissChapterBackfill(orgId: OrgId): void {
    if (this.registry.get(orgId)) this.d.settings.dismissChapterBackfill(orgId);
  }

  /** Continues a chapter: the chief of staff gets the resume message, the thread shows only the user's text with "Resumed from" (chief of staff thread only). */
  resumeChapter(orgId: OrgId, slug: string, text: string, quote?: ResumeQuoteInput): ResumeResult {
    const e = this.registry.get(orgId);
    const b = this.backfill(orgId);
    if (!e || !b) return { ok: false, reason: 'unknownOrg' };
    const session = this.session(orgId);
    const r = buildResume(session.cosEntries(), readThreadCards(e.path), b.chapters(), slug, text, quote && typeof quote === 'object' ? quote : null);
    if (!r.ok) return r;
    session.sendResume(r.wire, r.shown, r.resumeOf, r.quote);
    return { ok: true };
  }

  // ---------- streams ----------

  private finder(orgId: OrgId): StreamFinder | null {
    const e = this.registry.get(orgId);
    if (!e) return null;
    let f = this.finders.get(orgId);
    if (!f) {
      f = new StreamFinder({
        file: streamsFile(this.d.dataDir, orgId),
        hqPath: e.path,
        claudePath: () => this.claudePath,
        canStart: () => this.canStart(),
        model: () => DEV.model,
        language: () => loadHq(e.path).org.chatLanguage,
        closed: () => isClosed(e.path),
        spawn: this.d.ledger ? trackedSpawner(this.d.ledger, spawnProcess, { orgId, hqPath: e.path }) : spawnProcess,
        dismissed: () => this.d.settings.dismissStreamsIntro(orgId),
        emit: () => this.d.emit({ type: 'streams', orgId }),
        today: () => localDayOf(new Date().toISOString()),
      });
      this.finders.set(orgId, f);
    }
    return f;
  }

  getStreams(orgId: OrgId): StreamsInfo {
    const e = this.registry.get(orgId);
    const f = this.finder(orgId);
    if (!e || !f) return { state: 'hidden', open: [], everOpened: false, aliases: {}, topicCount: 0, topicStreams: null, readOnly: false, find: { ...EMPTY_STREAM_FIND }, dismissed: false };
    return { ...readStreams(e.path), readOnly: isClosed(e.path), find: f.status(), dismissed: this.d.settings.streamsIntroDismissed(orgId) };
  }

  getStream(orgId: OrgId, slug: string): StreamDetailResult {
    const e = this.registry.get(orgId);
    return e ? readStream(e.path, slug) : { ok: false, reason: 'gone' };
  }

  /** The closes still in their Undo time, as the renderer last said them; in memory only, so a crash or a kill leaves those streams open. */
  setPendingStreamCloses(pending: readonly PendingStreamClose[]): void {
    this.pendingCloses = pending.filter((p) => this.registry.get(p.orgId)).map(({ orgId, slug }) => ({ orgId, slug }));
  }

  /** The app is quitting: carries out, synchronously and once, the closes whose Undo has not ended. A failure leaves the stream open. */
  closePendingStreams(): void {
    const pending = this.pendingCloses;
    this.pendingCloses = [];
    for (const { orgId, slug } of pending) {
      try {
        const r = this.closeStream(orgId, slug);
        if (!r.ok) this.d.log?.(`stream not closed at quit: ${r.reason}`);
      } catch (err) {
        this.d.log?.(`stream not closed at quit: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** Writes at once: the undo delay is the renderer's. */
  closeStream(orgId: OrgId, slug: string): StreamCloseResult {
    this.pendingCloses = this.pendingCloses.filter((p) => p.orgId !== orgId || p.slug !== slug);
    const e = this.registry.get(orgId);
    if (!e) return { ok: false, reason: 'gone' };
    if (isClosed(e.path)) return { ok: false, reason: 'closedOrg' };
    const r = closeStream(e.path, slug, localDayOf(new Date().toISOString()));
    if (r !== 'ok') return { ok: false, reason: r };
    this.d.emit({ type: 'streams', orgId });
    return { ok: true };
  }

  estimateStreamFind(orgId: OrgId): StreamFindEstimateResult {
    return this.finder(orgId)?.estimate() ?? { ok: false, reason: 'unknownOrg' };
  }

  startStreamFind(orgId: OrgId, opts: { retry?: boolean } = {}): Promise<StreamFindResult> {
    return this.finder(orgId)?.start(opts) ?? Promise.resolve({ ok: false, reason: 'unknownOrg' });
  }

  pauseStreamFind(orgId: OrgId): StreamFind | null {
    return this.finder(orgId)?.pause() ?? null;
  }

  createStreams(orgId: OrgId, ids: string[]): StreamCreateResult {
    const out = this.finder(orgId)?.create(ids) ?? { created: [], failed: ids, existing: [] };
    if (out.created.length > 0) this.d.emit({ type: 'streams', orgId });
    return out;
  }

  dismissStreamFind(orgId: OrgId): void {
    this.finder(orgId)?.dismiss();
  }

  /** The hq folder of a known org, null for an unknown one. */
  hqPathFor(orgId: OrgId): string | null {
    return this.registry.get(orgId)?.path ?? null;
  }

  private hqPathOf(orgId: OrgId): string {
    const e = this.registry.get(orgId);
    if (!e) throw new Error('Unknown org.');
    return e.path;
  }
}

export { pluginStatus };
