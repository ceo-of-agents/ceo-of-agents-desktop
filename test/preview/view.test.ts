// The engine's settings of Electron, pinned with a stand-in. What they stop is proved by `npm run test:pages`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPageView } from '../../src/main/preview/view';
import { preparePagePreviews } from '../../src/main/preview/startup';

const made: { options: { webPreferences: Record<string, unknown> }; contents: Contents }[] = [];
const sessions: Session[] = [];

class Contents extends EventEmitter {
  open: () => { action: string } = () => ({ action: 'allow' });
  policy = '';
  dead = false;
  crashed = 0;
  isDestroyed = () => this.dead;
  forcefullyCrashRenderer = () => void this.crashed++;
  close = () => void (this.dead = true);
  focus = vi.fn();
  setWebRTCIPHandlingPolicy = (p: string) => void (this.policy = p);
  setWindowOpenHandler = (f: () => { action: string }) => void (this.open = f);
}

class Session extends EventEmitter {
  handlers: Record<string, unknown> = {};
  proxy: unknown;
  protocol = { handle: vi.fn(), unhandle: vi.fn() };
  webRequest = { onBeforeRequest: (f: unknown) => void (this.handlers.request = f) };
  setProxy = (p: unknown) => ((this.proxy = p), Promise.resolve());
  setPermissionRequestHandler = (f: unknown) => void (this.handlers.permission = f);
  setPermissionCheckHandler = (f: unknown) => void (this.handlers.check = f);
  setDevicePermissionHandler = (f: unknown) => void (this.handlers.device = f);
  setDisplayMediaRequestHandler = (f: unknown) => void (this.handlers.display = f);
  clearStorageData = vi.fn(() => Promise.resolve());
  clearCache = vi.fn(() => Promise.resolve());
  closeAllConnections = vi.fn(() => Promise.resolve());
  constructor(public partition: string) {
    super();
  }
}

vi.mock('electron', () => ({
  app: { getAppMetrics: () => [] },
  session: { fromPartition: (p: string) => (sessions.push(new Session(p)), sessions.at(-1)) },
  WebContentsView: class {
    webContents = new Contents();
    constructor(options: { webPreferences: Record<string, unknown> }) {
      made.push({ options, contents: this.webContents });
    }
  },
}));

let dir: string;
let pagePath: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-view-'));
  pagePath = path.join(dir, 'my page.html');
  fs.writeFileSync(pagePath, '<p>');
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const create = (options: Partial<Parameters<typeof createPageView>[0]> = {}) => {
  const view = createPageView({ pagePath, ...options });
  return { view, contents: made.at(-1)!.contents, session: sessions.at(-1)!, preferences: made.at(-1)!.options.webPreferences };
};

describe('createPageView', () => {
  it('refuses to work when the start settings were not applied', () => {
    expect(() => createPageView({ pagePath })).toThrow(/not prepared/);
    expect(sessions).toHaveLength(0);
    preparePagePreviews({ commandLine: { getSwitchValue: () => '', appendSwitch: () => undefined }, protocol: { registerSchemesAsPrivileged: () => undefined }, packaged: true });
  });

  it('gives each page its own host and in-memory session, behind a dead proxy', () => {
    const a = create();
    const b = create();
    expect(a.view.url).toMatch(/^coa-preview:\/\/p[0-9a-f]{32}\/my%20page\.html$/);
    expect(b.view.url).not.toBe(a.view.url);
    expect(b.session.partition).not.toBe(a.session.partition);
    expect(a.session.partition).not.toContain('persist:');
    expect(a.session.proxy).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  });

  it('has exactly these settings', () => {
    const { preferences, contents, session } = create();
    expect(preferences).toEqual({
      session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webgl: false,
      disableDialogs: true,
      focusOnNavigation: false,
      plugins: false,
      spellcheck: false,
      webviewTag: false,
      devTools: false,
      navigateOnDragDrop: false,
      disableHtmlFullscreenWindowResize: true,
      disableBlinkFeatures: 'FileSystemAccessLocal,WebBluetooth,DocumentPictureInPictureAPI,FontAccess,EyeDropperAPI',
    });
    expect(contents.policy).toBe('disable_non_proxied_udp');
    expect(contents.listenerCount('console-message')).toBe(0);
  });

  it('refuses every permission, navigation, window and download', () => {
    const onBlocked = vi.fn();
    const { contents, session } = create({ onBlocked });
    const answer = vi.fn();
    (session.handlers.permission as (c: null, p: string, done: (ok: boolean) => void) => void)(null, 'media', answer);
    expect(answer).toHaveBeenLastCalledWith(false);
    expect((session.handlers.check as () => boolean)()).toBe(false);
    expect((session.handlers.device as () => boolean)()).toBe(false);
    for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
      const event = { preventDefault: vi.fn() };
      contents.emit(name, event);
      expect(event.preventDefault, name).toHaveBeenCalled();
    }
    const download = { preventDefault: vi.fn() };
    session.emit('will-download', download);
    expect(download.preventDefault).toHaveBeenCalled();
    expect(contents.open()).toEqual({ action: 'deny' });
    expect(onBlocked).toHaveBeenCalledTimes(6);
  });

  it('ends a page that opens windows in a loop', async () => {
    const onGone = vi.fn();
    const { contents } = create({ onGone });
    for (let i = 0; i < 5; i++) contents.open();
    await new Promise((r) => setImmediate(r));
    expect(contents.crashed).toBe(0);
    for (let i = 0; i < 50; i++) contents.open();
    await new Promise((r) => setImmediate(r));
    expect(contents.crashed).toBe(1);
    expect(onGone).toHaveBeenCalledExactlyOnceWith('frozen');
  });

  it('keeps Escape and F6 for the app', () => {
    const onKeyOut = vi.fn();
    const { contents } = create({ onKeyOut });
    for (const key of ['Escape', 'F6', 'a']) {
      for (const type of ['keyDown', 'keyUp']) {
        const event = { preventDefault: vi.fn() };
        contents.emit('before-input-event', event, { key, type, isAutoRepeat: false });
        expect(event.preventDefault).toHaveBeenCalledTimes(key === 'a' ? 0 : 1);
      }
    }
    expect(onKeyOut.mock.calls).toEqual([['Escape'], ['F6']]);
  });

  it('lets Escape through while text is composed, not F6', () => {
    const onKeyOut = vi.fn();
    const { contents } = create({ onKeyOut });
    for (const key of ['Escape', 'F6']) {
      const event = { preventDefault: vi.fn() };
      contents.emit('before-input-event', event, { key, type: 'keyDown', isAutoRepeat: false, isComposing: true });
      expect(event.preventDefault).toHaveBeenCalledTimes(key === 'F6' ? 1 : 0);
    }
    expect(onKeyOut.mock.calls).toEqual([['F6']]);
  });

  it('says how a page ended, and nothing after close', () => {
    const gone = vi.fn();
    create({ onGone: gone }).contents.emit('destroyed');
    create({ onGone: gone }).contents.emit('render-process-gone', {}, { reason: 'crashed' });
    create({ onGone: gone }).contents.emit('render-process-gone', {}, { reason: 'oom' });
    expect(gone.mock.calls).toEqual([['closed'], ['crashed'], ['memory']]);
    const onGone = vi.fn();
    const { view, contents, session } = create({ onGone });
    view.close();
    view.close();
    contents.emit('destroyed');
    expect(onGone).not.toHaveBeenCalled();
    expect(contents.dead).toBe(true);
    expect(session.protocol.unhandle).toHaveBeenCalledExactlyOnceWith('coa-preview');
    expect(session.clearStorageData).toHaveBeenCalled();
  });
});
