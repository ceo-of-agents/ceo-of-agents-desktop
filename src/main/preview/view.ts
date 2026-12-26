// The view that shows one local HTML page, isolated. `page-host.ts` puts it in the side area (off for users, RESULT_PREVIEW).
//
// Known and left open: a click by the person on a file field in the page opens the system's file window, and the page can
// read the file they pick (it cannot send it). A click in the page can also put text on the clipboard, as on any website.
import { randomBytes } from 'node:crypto';
import { app, WebContentsView, type Rectangle } from 'electron';
import { locatePage } from './files';
import { pageOrigin } from './policy';
import { createPageSession } from './session';
import { pagePreviewsPrepared } from './startup';
import { startWatchdog, WATCHDOG_DEFAULTS, type WatchdogLimits } from './watchdog';

export type PageGone = 'frozen' | 'memory' | 'crashed' | 'closed';
export type PageKey = 'Escape' | 'F6';

export interface PageViewOptions {
  /** The absolute path of the `.html` file. The caller has already checked that the app may show it. */
  pagePath: string;
  /** The page ended without `close()` being called. `frozen` also covers windows opened in a loop. */
  onGone?: (reason: PageGone) => void;
  /**
   * Something the page tried was refused by the app (for a notice). What its own policy stops inside the page, such as most
   * network requests, never reaches the app and is not reported. Called once for every refused try, so a page can call it
   * thousands of times: the caller must limit what it shows.
   */
  onBlocked?: () => void;
  /** Escape or F6 pressed in the page: these keys belong to the app and the page never gets them (Escape does while it composes text). */
  onKeyOut?: (key: PageKey) => void;
  limits?: Partial<WatchdogLimits>;
}

export interface PageView {
  /** Add it to the window's content view. The window does not end it: call `close()`. */
  view: WebContentsView;
  url: string;
  load(): Promise<void>;
  setBounds(bounds: Rectangle): void;
  setVisible(visible: boolean): void;
  focus(): void;
  /** The keyboard is in the page. */
  hasFocus(): boolean;
  close(): void;
}

/** A second layer (the policy's `sandbox` already stops windows in the page): more than this many refused within a second end it. */
const POPUPS_PER_SECOND = 5;

export function createPageView(options: PageViewOptions): PageView {
  if (!pagePreviewsPrepared()) throw new Error('page previews were not prepared before the app was ready');
  const page = locatePage(options.pagePath);
  // A random host per page: one page can never name another. The letter keeps it from being read as a number.
  const host = `p${randomBytes(16).toString('hex')}`;
  const url = `${pageOrigin(host)}/${encodeURIComponent(page.name)}`;
  let closed = false;
  let gone = false;
  let loaded = false;
  let focused = false;
  let stopWatchdog = (): void => undefined;
  const blocked = (): void => {
    if (!closed) options.onBlocked?.();
  };
  const own = createPageSession(host, page, blocked);
  const view = new WebContentsView({
    webPreferences: {
      session: own.session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webgl: false,
      disableDialogs: true,
      // A result never takes the keyboard from the chat.
      focusOnNavigation: false,
      plugins: false,
      spellcheck: false,
      webviewTag: false,
      devTools: false,
      navigateOnDragDrop: false,
      disableHtmlFullscreenWindowResize: true,
      // The file system pickers, Bluetooth, the floating window of a document, the computer's fonts, the screen's colours.
      disableBlinkFeatures: 'FileSystemAccessLocal,WebBluetooth,DocumentPictureInPictureAPI,FontAccess,EyeDropperAPI',
    },
  });
  const contents = view.webContents;

  const report = (reason: PageGone): void => {
    stopWatchdog();
    if (gone || closed) return;
    gone = true;
    options.onGone?.(reason);
  };
  const kill = (reason: PageGone): void => {
    report(reason);
    if (!contents.isDestroyed()) contents.forcefullyCrashRenderer();
  };

  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  let popups: number[] = [];
  contents.setWindowOpenHandler(() => {
    blocked();
    const now = Date.now();
    popups = [...popups.filter((t) => now - t < 1000), now];
    if (popups.length === POPUPS_PER_SECOND + 1) setImmediate(() => kill('frozen'));
    return { action: 'deny' };
  });
  // Every navigation of the page's own making is refused; `#anchors` are not navigations and work.
  const refuse = (event: { preventDefault(): void }): void => {
    event.preventDefault();
    blocked();
  };
  contents.on('will-navigate', refuse);
  contents.on('will-frame-navigate', refuse);
  contents.on('will-redirect', refuse);
  contents.on('select-bluetooth-device', (event, _devices, done) => {
    event.preventDefault();
    done('');
  });
  contents.on('before-input-event', (event, input) => {
    if (input.key !== 'Escape' && input.key !== 'F6') return;
    // While text is being composed Escape belongs to the text. F6 stays the app's.
    if (input.key === 'Escape' && input.isComposing) return;
    event.preventDefault();
    if (input.type === 'keyDown' && !input.isAutoRepeat) options.onKeyOut?.(input.key);
  });
  contents.on('focus', () => {
    focused = true;
  });
  contents.on('blur', () => {
    focused = false;
  });
  // No `console-message` listener: a page that logs in a loop would stall the main process.
  contents.once('did-finish-load', () => {
    loaded = true;
  });
  contents.on('render-process-gone', (_event, details) => report(details.reason === 'oom' ? 'memory' : 'crashed'));
  // `window.close()` in the page.
  contents.once('destroyed', () => report('closed'));

  const alive = (): boolean => !closed && !gone && !contents.isDestroyed();

  return {
    view,
    url,
    async load() {
      await own.ready;
      if (!alive()) return;
      stopWatchdog();
      stopWatchdog = startWatchdog(
        {
          ping: () => contents.mainFrame.executeJavaScript('1'),
          memoryBytes: () => {
            if (contents.isDestroyed()) return null;
            const pid = contents.getOSProcessId();
            const found = app.getAppMetrics().find((m) => m.pid === pid);
            return found ? found.memory.workingSetSize * 1024 : null;
          },
          loaded: () => loaded,
          end: kill,
        },
        { ...WATCHDOG_DEFAULTS, ...options.limits },
      );
      await contents.loadURL(url);
    },
    setBounds: (bounds) => view.setBounds(bounds),
    setVisible: (visible) => view.setVisible(visible),
    focus() {
      if (alive()) contents.focus();
    },
    hasFocus: () => focused,
    close() {
      if (closed) return;
      closed = true;
      stopWatchdog();
      // The page gets no say: `beforeunload` is not waited for.
      if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
      own.dispose();
    },
  };
}
