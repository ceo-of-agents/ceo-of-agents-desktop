// The quiet part of every run that starts the app for a check: it never takes the focus and never shows itself, so it can
// run while somebody uses the computer. No Dock icon, never activated, windows drawn invisible and click-through, no system
// dialog, no notification, nothing opened in another app.
//
// Two sides, one file:
// - Loaded into the app's main process before the app (`-r` for the live checks, NODE_OPTIONS=--require for the packaged
//   start-up check) it installs the stubs. Where `electron` cannot be required yet, at the app's first require of it.
// - Required by the launching script it gives the launch arguments, `launchQuiet` and a Dock-less copy of the app bundle.
//
// The stubs alone do not keep the Dock icon away: macOS shows it from the moment an app bundle without LSUIElement starts,
// before any code of it runs. So a quiet run on macOS starts a copy of the bundle with LSUIElement set (`docklessCopy`).
//
// Real focus is for a check that cannot do without it, and only by asking: COA_LIVE_REAL_FOCUS=1. The window is then shown
// and focused as usual; dialogs, notifications and opened links stay stubbed.
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REAL_FOCUS_ENV = 'COA_LIVE_REAL_FOCUS';
/** When set, a file written once the stubs are in place: the launcher's proof that they are. */
const MARKER_ENV = 'COA_QUIET_MARKER';
/** The mock keychain keeps Chromium from asking about the keychain; the app's own child processes are not touched by it. */
const SWITCHES = ['--use-mock-keychain', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];

const realFocus = (env = process.env) => env[REAL_FOCUS_ENV] === '1';
const launchArgs = () => ['-r', __filename, ...SWITCHES];
const nothing = function () {};

/** `open` on macOS brings another app forward: it is answered by doing nothing. */
function muteOpen(childProcess) {
  for (const name of ['spawn', 'execFile']) {
    const own = childProcess[name];
    childProcess[name] = function (command, ...rest) {
      return own.call(this, command === 'open' || command === '/usr/bin/open' ? '/usr/bin/true' : command, ...rest);
    };
  }
}

/** Never activated, no Dock icon, and no window that comes forward. */
function quietWindows({ app, BaseWindow, BrowserWindow }) {
  const setPolicy = app.setActivationPolicy?.bind(app);
  const hide = app.dock?.hide?.bind(app.dock);
  const quiet = () => {
    setPolicy?.('accessory');
    hide?.();
  };
  quiet();
  app.on('will-finish-launching', quiet);
  app.whenReady().then(quiet);
  app.setActivationPolicy = nothing;
  if (app.dock) {
    app.dock.show = async () => {};
    app.dock.bounce = () => 0;
  }
  app.focus = nothing;
  app.show = nothing;
  const classes = [BaseWindow, BrowserWindow];
  // Taken before anything is replaced: one of the classes inherits from the other.
  const inactive = classes.map((Window) => Window.prototype.showInactive);
  classes.forEach((Window, i) => {
    const show = function () {
      this.setOpacity(0);
      this.setIgnoreMouseEvents(true);
      inactive[i].call(this);
    };
    Window.prototype.show = show;
    Window.prototype.showInactive = show;
    for (const name of ['focus', 'focusOnWebView', 'moveTop', 'restore', 'maximize', 'setFullScreen', 'setSimpleFullScreen', 'setKiosk', 'setAlwaysOnTop']) {
      Window.prototype[name] = nothing;
    }
  });
  app.on('web-contents-created', (_e, contents) => {
    // Calls that would move the keyboard are only noted, for the checks that look at them.
    contents.focus = () => globalThis.__focus.push({ page: contents.getURL().startsWith('coa-preview:') });
    contents.setBackgroundThrottling?.(false);
  });
}

/** Everything the system would put on the screen by itself. Dialogs answer "cancel". */
function quietSystem({ dialog, shell, Notification }) {
  const cancel = (args) => args.at(-1)?.cancelId ?? 0;
  dialog.showMessageBox = async (...a) => ({ response: cancel(a), checkboxChecked: false });
  dialog.showMessageBoxSync = (...a) => cancel(a);
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  dialog.showOpenDialogSync = () => undefined;
  dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
  dialog.showSaveDialogSync = () => '';
  dialog.showCertificateTrustDialog = async () => {};
  dialog.showErrorBox = nothing;
  shell.openPath = async () => '';
  shell.showItemInFolder = nothing;
  shell.openExternal = async () => {};
  Notification.isSupported = () => false;
  Notification.prototype.show = nothing;
}

function install(electron, env = process.env, childProcess = require('node:child_process')) {
  globalThis.__focus = [];
  if (!realFocus(env)) quietWindows(electron);
  quietSystem(electron);
  muteOpen(childProcess);
  globalThis.__quiet = !realFocus(env);
}

/** In the app's main process: install now, or at the app's first require of `electron`. A failure ends the process. */
function preload() {
  const Module = require('node:module');
  const marker = process.env[MARKER_ENV];
  // The app's own child processes must not inherit the preload.
  if (process.env.NODE_OPTIONS?.includes('quiet.cjs')) delete process.env.NODE_OPTIONS;
  delete process.env[MARKER_ENV];
  const done = (electron) => {
    try {
      install(electron);
      if (marker) fs.writeFileSync(marker, 'quiet\n');
    } catch (e) {
      // Going on would start the app in the foreground.
      process.stderr.write(`quiet stubs not installed: ${e?.stack ?? e}\n`);
      process.exit(1);
    }
  };
  let electron;
  try {
    electron = require('electron');
  } catch {
    // not there yet
  }
  if (electron?.app) return done(electron);
  const load = Module._load;
  Module._load = function (request, ...rest) {
    const loaded = load.call(this, request, ...rest);
    if (request === 'electron' && loaded?.app) {
      Module._load = load;
      done(loaded);
    }
    return loaded;
  };
}

/** A copy of the bundle `from`, in the folder `into`, that macOS starts with no Dock icon. The original is not touched. */
function docklessCopy(from, into) {
  const to = path.join(into, path.basename(from));
  const sh = (command, args) => execFileSync(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  fs.mkdirSync(into, { recursive: true });
  sh('cp', ['-c', '-R', from, to]);
  sh('plutil', ['-replace', 'LSUIElement', '-bool', 'true', path.join(to, 'Contents', 'Info.plist')]);
  // The changed Info.plist is part of the signature: ad-hoc again. Electron for Intel comes with no signature at all,
  // and codesign refuses to sign a bundle whose helpers have none: there the nested code is signed too.
  sh('codesign', ['--force', ...(process.arch === 'x64' ? ['--deep'] : []), '--sign', '-', to]);
  return to;
}

/**
 * The executable a quiet run of the repo's own Electron starts: on macOS a Dock-less copy, made once per Electron version
 * in node_modules/.cache; elsewhere the Electron of node_modules itself.
 */
function quietElectron() {
  const own = require('electron'); // outside Electron, the path of its executable
  if (process.platform !== 'darwin') return own;
  const bundle = path.resolve(own, '..', '..', '..');
  const cache = path.join(__dirname, '..', '..', 'node_modules', '.cache', 'coa-quiet');
  const done = path.join(cache, require('electron/package.json').version);
  const executable = path.join(done, path.basename(bundle), 'Contents', 'MacOS', path.basename(own));
  if (!fs.existsSync(executable)) {
    // Built aside and renamed, so that a run beside this one never sees half a copy.
    const aside = `${done}.${process.pid}`;
    fs.rmSync(aside, { recursive: true, force: true });
    docklessCopy(bundle, aside);
    try {
      fs.renameSync(aside, done);
    } catch {
      fs.rmSync(aside, { recursive: true, force: true }); // another run made it first
    }
  }
  return executable;
}

/** Focus emulation: the page answers as a focused one to the DevTools protocol, without the system's focus. */
async function emulateFocus(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
}

/** Starts the built app at `root` with Playwright's Electron driver (`electron`), quiet unless `env` asks for real focus. */
async function launchQuiet(electron, { root, env, args = [] }) {
  const real = realFocus(env);
  if (real) console.log(`${REAL_FOCUS_ENV}=1: this run shows the window and takes the focus of this computer.`);
  const app = await electron.launch({ ...(real ? {} : { executablePath: quietElectron() }), args: [...launchArgs(), ...args, root], cwd: root, env });
  if (!real && !(await app.evaluate(() => globalThis.__quiet))) {
    await app.close();
    throw new Error('the quiet stubs are not in place');
  }
  const page = await app.firstWindow();
  if (!real) await emulateFocus(page);
  return { app, page };
}

module.exports = { MARKER_ENV, REAL_FOCUS_ENV, SWITCHES, docklessCopy, emulateFocus, install, launchArgs, launchQuiet, muteOpen, quietElectron, realFocus };

// Only in Electron's main process. A NODE_OPTIONS preload of the packaged app is also evaluated once earlier, before that
// process is set up (no `process.type`, no `electron` to hook): that time it must do nothing, and leave the environment alone.
if (process.type === 'browser' && !process.env.ELECTRON_RUN_AS_NODE) preload();
