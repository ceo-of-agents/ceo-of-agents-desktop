// App entry. The main process is the supervisor: it owns every child process; the renderer only calls window.coa.
// Keep this import first: it sets the data folder and catches the errors nothing else handles, before any other module runs.
import { identity, safetyNet } from './system/install-safety-net';
import { app, BrowserWindow, dialog, net, Notification, powerMonitor, protocol, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tokens } from '@ceo-of-agents/design-system/tokens';
import { armShowFallback, hasFocus, settleStartup } from './startup';
import { PermissionBroker, defaultSocketPath, type BrokerRequest } from './claude/permissions';
import { runSmokeIfRequested } from './system/smoke';
import { questionNotice } from './claude/question-notice';
import { ProcessLedger, installSignalHandlers, trackedSpawner } from './claude/process-ledger';
import { run, spawnProcess } from './system/exec';
import { initBundledPython } from './system/bundled-python';
import { updateDialog } from './app-update-dialog';
import { AppUpdater, isPackagedBuild } from './system/app-update';
import { APP_DOWNLOAD_URL } from '../shared/app-download';
import { sweepTempFolders } from './system/temp-folders';
import { findLatest } from './system/claude-latest';
import { preparePagePreviews } from './preview/startup';
import { createPageHost } from './preview/page-host';
import { createPageView } from './preview/view';
import { resultPagesSupported, resultPreviewEnabled } from './config';
import { readUpdatePolicy } from './system/claude-update-policy';
import { ClaudeUpdater } from './system/claude-updater';
import { PrereqFixer } from './system/prereq-fix';
import { bundledPlugin, initBundledPlugin } from './system/bundled-plugin';
import { fileUserAddonRecord } from './system/user-addon';
import { OrgManager } from './org/org-manager';
import { RunGuard, choiceAt, guardButtons } from './org/run-guard';
import { safeCloseCheck } from './org/close-check';
import { AppRestart, QuitCoordinator } from './quit';
import { SetupManager } from './setup/setup-manager';
import { SETUP_ORG_ID } from '../shared/setup';
import { SettingsStore } from './settings';
import { createElectronDrawer } from './pictures/draw-window';
import type { PictureDrawer } from './pictures/draw';
import { registerIpc } from './ipc';
import type { AnswerResults } from './answer-results/answer-results';
import { attachFieldMenu } from './field-menu';
import { refreshOnReturn } from './refresh-on-return';
import { rebuildMenu, setAppMenu, setReplySelectionAvailable, setWaitingFocusAvailable } from './menu';
import { UiLanguageStore } from './ui-language';
import { applyBadgeCount } from './badge';
import { t } from '../shared/strings';
import type { AppEvent, PermissionRequest } from '../shared/types';

// One app per data folder: a second instance would show the first one's live chats as leftovers. Quit at once, and bring the first window forward.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();

// Every `claude -p` this app starts is recorded here: stopped when the app ends by any way it can see, found at the next start when it cannot.
const ledger = new ProcessLedger({ file: path.join(app.getPath('userData'), 'claude-processes.json') });
installSignalHandlers(ledger, (code) => {
  safetyNet.quitting();
  app.exit(code);
});
// What a failed start does with the processes already running.
safetyNet.connect({
  stopChildren: () => {
    ledger.close();
    ledger.killAllSync('SIGTERM');
  },
});
// Last safety net: nothing is left behind when the app goes down (no-op when every child already exited).
app.on('will-quit', () => {
  safetyNet.quitting();
  ledger.killAllSync('SIGTERM');
});

// `app.isPackaged` alone can be false in the shipped Mac app (system/app-update.ts).
const packaged = isPackagedBuild({ execPath: process.execPath, appPath: app.getAppPath(), resourcesPath: process.resourcesPath, isPackaged: app.isPackaged });
const resultPreview = resultPreviewEnabled(packaged);
// Isolated result pages: their scheme and app-wide network settings can only be set before the app is ready.
if (resultPreview && resultPagesSupported(process.platform)) preparePagePreviews({ commandLine: app.commandLine, protocol, packaged });

let win: BrowserWindow | null = null;
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});
const emit = (e: AppEvent) => {
  if (win && !win.isDestroyed()) win.webContents.send('event', e);
};

async function main(): Promise<void> {
  await app.whenReady();
  // Windows groups taskbar entries and notifications by this id (the same bundle id the Mac build uses, see scripts/package-mac.mjs).
  if (process.platform === 'win32') app.setAppUserModelId('io.github.iamgiolaga.ceo-of-agents');
  // Dev mode runs inside Electron.app: show our icon in the Dock. A packaged app gets it from its bundle.
  try {
    app.dock?.setIcon(path.join(__dirname, 'icon-1024.png'));
  } catch {
    // the icon is cosmetic
  }
  const dataDir = app.getPath('userData');
  // The copy of the plugin bundled in the app (packaged builds), looked up from the app's own paths.
  initBundledPlugin({ execPath: process.execPath, appPath: app.getAppPath(), resourcesPath: process.resourcesPath, isPackaged: app.isPackaged });
  initBundledPython({ resourcesPath: process.resourcesPath, packaged }, run); // Windows only
  // The interface language is set before the menu, the dialogs and the window use any text.
  const uiLanguage = new UiLanguageStore({
    dataDir,
    systemLanguages: () => {
      const l = app.getPreferredSystemLanguages();
      return l.length > 0 ? l : [app.getLocale()];
    },
    onChange: (info) => {
      rebuildMenu();
      emit({ type: 'ui-language', info });
    },
  });
  uiLanguage.apply();
  const settings = new SettingsStore({ dataDir });
  // Remembers a user-scope add-on this app installed itself, so it can be removed once the org has its own copy.
  const userAddon = fileUserAddonRecord(dataDir);
  const logLine = (line: string): void => {
    console.error(line);
    try {
      fs.appendFileSync(path.join(dataDir, 'app.log'), `${new Date().toISOString()} ${line}\n`);
    } catch {
      // logging is best effort
    }
  };
  const broker = new PermissionBroker({ userDeny: () => settings.userDenyRules() });
  await broker.start(defaultSocketPath());

  // Confirms before an action ends running work (see org/run-guard.ts). Filled in below, once the orgs exist.
  let guard: RunGuard | null = null;
  const serverScript = path.join(__dirname, 'permission-server.js');
  const notify = (title: string, body: string): void => {
    if (Notification.isSupported() && !hasFocus(win)) new Notification({ title, body }).show();
  };
  // Filled in below: the orgs tell it when the installed Claude Code may have changed.
  let claudeUpdate: ClaudeUpdater | null = null;
  // Made at the first picture, once for every org.
  let drawer: PictureDrawer | null = null;
  const orgs = new OrgManager({
    resultPreview,
    pictureDrawer: () => (drawer ??= createElectronDrawer()),
    onPrereq: () => claudeUpdate?.prereqChanged(),
    dataDir,
    settings,
    broker,
    ledger,
    userAddon,
    log: logLine,
    serverScript,
    nodePath: process.execPath,
    emit,
    onRunningChange: () => guard?.changed(),
    notify,
  });
  void runSmokeIfRequested(() => orgs.refreshPrereqs(null), { packaged: app.isPackaged, bundledPlugin }); // CI smoke test only (COA_SMOKE_FILE)

  // The "Create a new org" wizard: its own session in the new org's folder (see setup/setup-manager.ts).
  const setup = new SetupManager({
    dataDir,
    broker,
    serverScript,
    nodePath: process.execPath,
    emit,
    claudePath: () => orgs.claudeBinary(),
    claudeStatus: () => orgs.lastPrereq()?.claude ?? null,
    // The wizard's process is in the ledger too: stopped when the app ends, whatever way.
    spawner: (cmd, args, opts) => trackedSpawner(ledger, spawnProcess, { orgId: SETUP_ORG_ID, hqPath: String(opts.cwd ?? '') })(cmd, args, opts),
    canStart: () => orgs.canStart({ checkAgain: false }),
    userAddon,
    addFromFolder: (dir) => orgs.addFromFolder(dir),
    onRunningChange: () => guard?.changed(),
  });

  broker.on('request', (r: BrokerRequest) => {
    const { orgId, threadId } = OrgManager.parseThreadKey(r.threadKey);
    const request: PermissionRequest = { requestId: r.requestId, orgId, threadId, toolName: r.toolName, input: r.input, summary: r.summary, rule: r.rule, details: r.details };
    emit({ type: 'permission', request });
    // The notice never holds the question: a notification can show on a locked screen.
    const notice = questionNotice(r, orgs.summaries().find((x) => x.id === orgId)?.name);
    if (notice) notify(notice.title, notice.body);
  });

  broker.on('resolved', (requestId: string) => emit({ type: 'permission-resolved', requestId }));

  // "Always allow" that could not be written. The setup run saves no rule, so this is always an org's chat.
  broker.on('rule-not-saved', (threadKey: string) => {
    const { orgId } = OrgManager.parseThreadKey(threadKey);
    emit({ type: 'notice', orgId, text: t('notice.ruleNotSaved', { file: '.claude/settings.local.json' }) });
  });

  guard = new RunGuard({
    items: (scope) => [...orgs.runningItems(scope), ...(scope === 'all' ? setup.runningItems() : [])],
    ask: async (text) => {
      const opts = { type: 'warning' as const, message: text.message, detail: text.detail, buttons: guardButtons(), defaultId: 0, cancelId: 2 };
      const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      return choiceAt(r.response);
    },
    forceStop: (orgId, label) => (orgId === SETUP_ORG_ID ? setup.shutdown() : orgs.forceStop(orgId, label)),
    notePending: (orgId, text) => (orgId === SETUP_ORG_ID ? emit({ type: 'notice', orgId: null, text }) : orgs.notePending(orgId, text)),
  });
  const runGuard = guard;

  // The app's own update (system/app-update.ts): the button stages it, the install runs when the app exits.
  // `quit` is created below; the button only works once the window is up.
  let quitRequest: () => Promise<boolean> = async () => false;
  const restart = new AppRestart(() => quitRequest());
  const appUpdate = new AppUpdater({
    // The in-app update is macOS only and never in a test package: off, it reports a dev build and the UI hides it.
    packaged: packaged && process.platform === 'darwin' && !identity.testPackage,
    version: app.getVersion(),
    execPath: process.execPath,
    pid: process.pid,
    emit: (status) => emit({ type: 'app-update', status }),
    requestQuit: () => quitRequest(),
  });
  void appUpdate.check();
  setInterval(() => void appUpdate.check(), 60 * 60 * 1000).unref();

  // The updater and the installer each leave Claude Code alone while the other one works on it.
  let installs: PrereqFixer | null = null;

  // A newer Claude Code (system/claude-updater.ts).
  const updater = new ClaudeUpdater({
    claude: () => orgs.lastPrereq()?.claude,
    refresh: () => orgs.refreshPrereqs(orgs.registry.activeId()),
    policy: () => readUpdatePolicy(),
    latest: (q) => findLatest(q, { fetcher: (url, init) => net.fetch(url, init), packaged }),
    emit: (status) => emit({ type: 'claude-update', status }),
    notice: (text) => emit({ type: 'notice', orgId: null, text }),
    installing: () => installs?.busy('claude') === true,
  });
  claudeUpdate = updater;

  // Installs Claude Code or Git when one is missing, at the person's click (system/prereq-fix.ts).
  const prereqFix = new PrereqFixer({
    emit: (states) => emit({ type: 'prereq-fix', states }),
    refresh: () => orgs.refreshPrereqs(orgs.registry.activeId()),
    policy: () => readUpdatePolicy(),
    claudeUpdating: () => updater.status().state === 'updating',
    translated: app.runningUnderARM64Translation,
  });
  installs = prereqFix;
  app.on('will-quit', () => prereqFix.dispose());

  // The menu's "Check for Updates…": forced check, the result in a native dialog on the main window.
  const checkForUpdatesDialog = async (): Promise<void> => {
    const show = (opts: Electron.MessageBoxOptions) => (win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
    for (;;) {
      const { buttons, ...text } = updateDialog(await appUpdate.checkNow());
      const a = await show(buttons.length ? { ...text, buttons: buttons.map((b) => b.label), defaultId: 0, cancelId: buttons.length - 1, noLink: true } : text);
      const action = buttons[a.response]?.action;
      if (action === 'retry') continue;
      if (action === 'update') void appUpdate.update();
      if (action === 'download') void shell.openExternal(APP_DOWNLOAD_URL);
      return;
    }
  };

  // The window loads at once and shows its own loading placeholders; the renderer's requests wait for the orgs to be ready.
  const orgsReady = orgs.init();
  orgsReady.catch(() => undefined); // the failure is reported where it is awaited below
  // The first automatic check, once the first requirements check has ended.
  void orgsReady.then(() => updater.start(), () => undefined);
  // The isolated page of the side area: one at a time, in a view of its own above the window's.
  const pages = createPageHost({
    enabled: resultPreview && resultPagesSupported(process.platform),
    file: (at) => results.pageFile(at),
    create: createPageView,
    window: () => {
      const w = win;
      if (!w || w.isDestroyed()) return null;
      return {
        add: (view) => w.contentView.addChildView(view),
        remove: (view) => w.contentView.removeChildView(view),
        contentSize: () => w.getContentBounds(),
        zoomFactor: () => w.webContents.getZoomFactor(),
        focusApp: () => w.webContents.focus(),
      };
    },
    emit,
  });
  const results: AnswerResults = registerIpc({ pages, resultPreview, pictureDrawer: () => (drawer ??= createElectronDrawer()), ready: orgsReady, win: () => win, orgs, broker, emit, guard: runGuard, setup, setWaitingFocusAvailable, setReplySelectionAvailable, setNeedsInputCount: (n) => applyBadgeCount(app, n), appUpdate, claudeUpdate: updater, prereqFix, uiLanguage, userDataDir: dataDir, interfaceReady: () => safetyNet.interfaceReady(), restart: () => restart.request() });

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    title: 'CEO of Agents',
    // The page background token (--color-bg-page), so no other colour shows before the first paint.
    backgroundColor: tokens.color.bg.page.value,
    show: false,
    // macOS: content under the traffic lights. Elsewhere: the native frame, the app icon and a visible menu bar.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 18 } }
      : { icon: path.join(__dirname, 'icon-1024.png'), autoHideMenuBar: false }),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  safetyNet.connect({
    notice: (text) => emit({ type: 'notice', orgId: null, text, restart: true }),
    askQuit: async (d) => {
      const options = { type: 'warning' as const, message: d.message, detail: d.detail, buttons: [d.quit, d.keepGoing], defaultId: 1, cancelId: 1, noLink: true };
      const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      return r.response === 0;
    },
  });
  // All state lives in the main process: if the renderer dies, note why and reload it.
  win.webContents.on('render-process-gone', (_e, details) => {
    safetyNet.interfaceGone();
    const line = `${new Date().toISOString()} renderer gone: ${details.reason} (exit ${details.exitCode})\n`;
    console.error(line.trim());
    try {
      fs.appendFileSync(path.join(dataDir, 'app.log'), line);
    } catch {
      // logging is best effort
    }
    if (details.reason !== 'clean-exit' && win && !win.isDestroyed()) win.reload();
  });
  // The watch on a result ends with the page that asked for it (closed, reloaded or dead) and at quit.
  win.on('closed', () => results.unwatchResult());
  win.webContents.on('did-start-loading', () => results.unwatchResult());
  win.webContents.on('render-process-gone', () => results.unwatchResult());
  app.on('will-quit', () => results.dispose());
  // The page ends with the window that shows it, and hides while that window does not answer.
  win.on('closed', () => pages.closeAll());
  win.webContents.on('did-start-loading', () => pages.closeAll());
  win.webContents.on('render-process-gone', () => pages.closeAll());
  win.webContents.on('unresponsive', () => pages.hide());
  win.webContents.on('responsive', () => pages.askPlace());
  app.on('will-quit', () => pages.dispose());
  // A plugin updated from a terminal shows up when the window comes back (the list is cached, see system/plugin.ts),
  // and so does anything whose file events were lost.
  refreshOnReturn(win, powerMonitor, orgs);
  // Links never open inside the app.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  attachFieldMenu(win);
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  setAppMenu(emit, () => void checkForUpdatesDialog(), resultPreview && resultPagesSupported(process.platform));
  // Shown once the first frame is drawn (no blank frame), while the orgs are still loading.
  win.once('ready-to-show', () => {
    win?.show();
    safetyNet.windowUp();
  });
  win.once('show', () => safetyNet.windowUp());
  // ...and also when the first frame never comes (a page that fails to load).
  const stopFallback = armShowFallback(win);
  const loaded = win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  try {
    await settleStartup(win, orgsReady, loaded, (reason) => {
      const text = reason instanceof Error ? reason.message : String(reason);
      try {
        fs.appendFileSync(path.join(dataDir, 'app.log'), `${new Date().toISOString()} start failed: ${text}\n`);
      } catch {
        // logging is best effort
      }
      safetyNet.startFailed(reason, text);
    });
  } finally {
    stopFallback();
  }
  // What calls and trials of earlier runs left in the temp folder; behind the start, which never waits for it.
  void sweepTempFolders(os.tmpdir(), Date.now(), { log: logLine });

  // Department chats that have not handed over: hand over or close quietly (true: go on, false: the user cancelled).
  const handoverCheck = async (): Promise<boolean> =>
    (await safeCloseCheck({
      chats: () => orgs.liveSessions().flatMap((o) => o.session.listTabs().map((tab) => ({ orgId: o.orgId, orgName: o.orgName, cosName: o.cosName, tab, busy: o.session.isTabBusy(tab.tabId) }))),
      ask: async (d) => {
        const options = { type: 'warning' as const, message: d.message, detail: d.detail, buttons: d.buttons, defaultId: d.defaultId, cancelId: d.cancelId, noLink: true };
        const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
        return r.response;
      },
      progress: async (d, signal) => {
        // The box closes when `signal` aborts (the wait is over); either way it behaves as cancelled, which closeCheck ignores by then.
        const options = { type: 'info' as const, message: d.message, detail: d.detail, buttons: [d.cancel], defaultId: 0, cancelId: 0, noLink: true, signal };
        if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options);
        else await dialog.showMessageBox(options);
        return 'cancel' as const;
      },
      handOver: (orgId, tabId) => orgs.session(orgId).handOver(tabId),
      closeQuiet: (orgId, tabId) => orgs.session(orgId).closeTab(tabId, { passNote: false }),
      failed: (orgId, text) => {
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
        }
        emit({ type: 'notice', orgId, text });
      },
    })) === 'proceed';

  // Cmd+Q, the last window's close button and macOS shutdown all go through one coordinator (src/main/quit.ts):
  // the handover check, then the run guard, then one shutdown.
  const quit = new QuitCoordinator({
    handoverCheck,
    guard: runGuard,
    label: t('guard.action.quit'),
    pendingText: t('guard.pending.quit'),
    forceStopAll: async () => {
      // The system is going down and stopping what runs takes time: the pending stream closes are written before it.
      orgs.closePendingStreams();
      const label = t('guard.action.shutdown');
      for (const id of new Set(orgs.runningItems('all').map((i) => i.orgId))) await orgs.forceStop(id, label);
      await setup.shutdown();
    },
    shutdown: () => {
      safetyNet.quitting();
      return Promise.all([orgs.shutdown(), setup.shutdown(), broker.stop()]).then(() => undefined);
    },
    exit: () => {
      const again = restart.due && !systemShutdown;
      // A staged update opens the new version itself once this process is gone.
      const installing = appUpdate.installAtExit(systemShutdown, again);
      if (again && !installing) app.relaunch();
      app.quit();
    },
  });
  quitRequest = () => quit.request();
  safetyNet.connect({ quit: () => void quit.request() });
  let systemShutdown = false;
  powerMonitor.on('shutdown', () => {
    systemShutdown = true;
    safetyNet.quitting();
    quit.systemShutdown();
  });
  app.on('before-quit', (e) => {
    if (quit.allowQuit) return;
    e.preventDefault();
    void quit.request();
  });
  // Ask while the window still exists, so Cancel keeps it open.
  win.on('close', (e) => {
    if (quit.allowQuit) return;
    e.preventDefault();
    void quit.request();
  });
}

app.on('window-all-closed', () => app.quit());
if (gotSingleInstanceLock) {
  main().catch((e) => {
    console.error(e);
    safetyNet.startFailed(e);
  });
}
