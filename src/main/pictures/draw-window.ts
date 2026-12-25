// The Electron side of the picture drawer (draw.ts): a hidden, sandboxed window with its own in-memory session that can load nothing.
// It is never the main window, and `app.quit()` closes it with the others.
import { app, BrowserWindow, session } from 'electron';
import { createPictureDrawer, type DrawWindow, type PictureDrawer } from './draw';

const PARTITION = 'coa-picture-drawer'; // no `persist:`: in memory only
const PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:"><title>-</title>`,
)}`;

let prepared = false;

function drawSession(): Electron.Session {
  const own = session.fromPartition(PARTITION);
  if (prepared) return own;
  prepared = true;
  // Nothing but data: is ever asked for (the page's policy and the image mode already see to it): anything else is cancelled.
  own.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith('data:') }));
  own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', (e) => e.preventDefault());
  return own;
}

export async function openDrawWindow(): Promise<DrawWindow> {
  const win = new BrowserWindow({
    show: false,
    width: 100,
    height: 100,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      session: drawSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  const contents = win.webContents;
  const destroy = () => {
    if (win.isDestroyed()) return;
    if (!contents.isDestroyed()) contents.forcefullyCrashRenderer(); // a stuck drawing does not end by itself
    win.destroy();
  };
  try {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.on('will-redirect', (e) => e.preventDefault());
    await win.loadURL(PAGE);
  } catch (e) {
    destroy();
    throw e;
  }
  return {
    run: (code) => contents.executeJavaScript(code),
    onGone: (listener) => void contents.once('render-process-gone', listener),
    destroy,
  };
}

/** The drawer of the app: its window is made on demand, ends after 30 s without work and when the app quits. */
export function createElectronDrawer(): PictureDrawer {
  const drawer = createPictureDrawer(openDrawWindow);
  app.on('will-quit', () => drawer.dispose());
  return drawer;
}
