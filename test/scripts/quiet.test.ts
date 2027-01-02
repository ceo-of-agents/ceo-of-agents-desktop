// Test runs never take the focus: what the quiet stubs cover, and that every run goes through them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { nodeOptionsFuse } from '../../scripts/ci/electron-fuses.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const quiet = createRequire(import.meta.url)(path.join(root, 'scripts', 'live', 'quiet.cjs'));
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const files = (dir: string): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));

const FORWARD = ['focus', 'focusOnWebView', 'moveTop', 'restore', 'maximize', 'setFullScreen', 'setSimpleFullScreen', 'setKiosk', 'setAlwaysOnTop'];

function fakeElectron() {
  const calls: string[] = [];
  class BaseWindow {
    setOpacity(v: number) { calls.push(`opacity ${v}`); }
    setIgnoreMouseEvents(v: boolean) { calls.push(`ignoreMouse ${v}`); }
    showInactive() { calls.push('showInactive'); }
    show() { calls.push('show'); }
  }
  class BrowserWindow extends BaseWindow {}
  for (const name of FORWARD) (BaseWindow.prototype as unknown as Record<string, () => void>)[name] = () => calls.push(name);
  const listeners: Record<string, (...a: unknown[]) => void> = {};
  const app = {
    setActivationPolicy: (p: string) => calls.push(`policy ${p}`),
    dock: { hide: () => calls.push('dock.hide'), show: async () => calls.push('dock.show'), bounce: () => calls.push('dock.bounce') },
    focus: () => calls.push('app.focus'),
    show: () => calls.push('app.show'),
    on: (name: string, fn: (...a: unknown[]) => void) => { listeners[name] = fn; },
    whenReady: () => Promise.resolve(),
  };
  const dialog = {} as Record<string, (...a: unknown[]) => unknown>;
  const shell = {} as Record<string, (...a: unknown[]) => unknown>;
  class Notification { static isSupported = () => true; show() { calls.push('notification'); } }
  return { calls, listeners, app, BaseWindow, BrowserWindow, dialog, shell, Notification };
}
const childProcess = () => {
  const run: string[] = [];
  return { run, spawn: (c: string) => run.push(c), execFile: (c: string) => run.push(c) };
};

describe('the quiet stubs', () => {
  it('never activate the app, show no Dock icon and let no window come forward', async () => {
    const e = fakeElectron();
    quiet.install(e, {}, childProcess());
    expect(e.calls).toEqual(['policy accessory', 'dock.hide']);
    await new Promise((r) => setTimeout(r)); // the same again once the app is ready
    e.calls.length = 0;
    e.app.setActivationPolicy('regular');
    await e.app.dock.show();
    e.app.dock.bounce();
    e.app.focus();
    e.app.show();
    for (const Window of [e.BaseWindow, e.BrowserWindow]) {
      const win = new Window() as unknown as Record<string, () => void>;
      for (const name of FORWARD) win[name]!();
    }
    expect(e.calls).toEqual([]);
  });

  it('show a window invisible, click-through and inactive', () => {
    for (const method of ['show', 'showInactive'] as const) {
      const e = fakeElectron();
      quiet.install(e, {}, childProcess());
      e.calls.length = 0;
      new e.BrowserWindow()[method]();
      expect(e.calls).toEqual(['opacity 0', 'ignoreMouse true', 'showInactive']);
    }
  });

  it('note the calls that would move the keyboard', () => {
    const e = fakeElectron();
    quiet.install(e, {}, childProcess());
    const contents = { getURL: () => 'coa-preview://x', focus: () => e.calls.push('contents.focus') };
    e.listeners['web-contents-created']!({}, contents);
    contents.focus();
    expect((globalThis as unknown as { __focus: unknown[] }).__focus).toEqual([{ page: true }]);
    expect(e.calls).not.toContain('contents.focus');
  });

  it('answer every dialog with cancel and open nothing in another app', async () => {
    const e = fakeElectron();
    const cp = childProcess();
    quiet.install(e, {}, cp);
    expect(await e.dialog.showMessageBox!({}, { cancelId: 2 })).toMatchObject({ response: 2 });
    expect(await e.dialog.showOpenDialog!()).toMatchObject({ canceled: true });
    expect(await e.dialog.showSaveDialog!()).toMatchObject({ canceled: true });
    expect(e.dialog.showMessageBoxSync!({ cancelId: 1 })).toBe(1);
    expect(e.dialog.showOpenDialogSync!()).toBeUndefined();
    expect(await e.shell.openExternal!('https://example.com')).toBeUndefined();
    expect(await e.shell.openPath!('/x')).toBe('');
    expect(e.Notification.isSupported()).toBe(false);
    cp.execFile('open');
    cp.spawn('/usr/bin/open');
    cp.spawn('git');
    expect(cp.run).toEqual(['/usr/bin/true', '/usr/bin/true', 'git']);
  });

  it('leave the window alone only when real focus is asked for, and keep the dialogs stubbed', async () => {
    const e = fakeElectron();
    quiet.install(e, { [quiet.REAL_FOCUS_ENV]: '1' }, childProcess());
    new e.BrowserWindow().show();
    expect(e.calls).toEqual(['show']);
    expect(await e.dialog.showOpenDialog!()).toMatchObject({ canceled: true });
    expect(quiet.realFocus({})).toBe(false);
    expect(quiet.realFocus({ [quiet.REAL_FOCUS_ENV]: '0' })).toBe(false);
  });
});

describe('every run goes through them', () => {
  it('no live script starts the app outside the two launchers, and those start it quiet', () => {
    const scripts = files('scripts/live').filter((f) => /\.[cm]?js$/.test(f) && !f.endsWith('/quiet.cjs'));
    const launchers = scripts.filter((f) => /_electron|playwright/.test(read(f)));
    expect(launchers.sort()).toEqual(['scripts/live/launch.mjs', 'scripts/live/result-pages-setup.mjs']);
    for (const f of scripts) expect(read(f), f).not.toMatch(/electron\.launch\(|from 'electron'|require\('electron'\)/);
    for (const f of launchers) expect(read(f), f).toContain('quiet.launchQuiet(electron');
  });

  // The plain Electron of node_modules shows a Dock icon before any code of a script runs. A script's Electron main
  // process takes names from 'electron'; any other use of it is a start, which goes through quiet.cjs.
  const code = () =>
    files('scripts')
      // quiet.cjs makes the quiet copy; the packaging scripts only copy the bundle, and release-mac.mjs only fetches it
      // (it starts the packaged app through smoke-packaged.mjs, quiet).
      .filter((f) => /\.[cm]?[jt]s$/.test(f) && !/\/quiet\.cjs$|^scripts\/(package-(mac|win)|release-mac)\.mjs$/.test(f))
      .map((f) => [f, read(f).replace(/^\s*(\/\/|\/\*|\*).*$/gm, '')] as const);

  it('no script starts the plain Electron of node_modules', () => {
    const names = /(const \{[^}]*\} = (await import|require)\('electron'\)|import \{[^}]*\} from 'electron'|external: \['electron'\])/g;
    for (const [f, text] of code()) expect(text.replace(names, ''), f).not.toMatch(/['"`]electron['"` ]|node_modules\/(electron|\.bin\/electron)\b|npx electron/);
    expect(code().filter(([, text]) => /_electron|playwright/.test(text)).map(([f]) => f).sort()).toEqual(['scripts/live/launch.mjs', 'scripts/live/result-pages-setup.mjs']);
  });

  // Electron's focus calls also focus the window, or the app itself.
  it('no script makes a focus call that can bring the app forward', () => {
    for (const [f, text] of code()) expect(text, f).not.toMatch(/(webContents|contents|\bwc)\??\.focus\(|\bapp\??\.focus\(/);
  });

  // A window shown by its constructor does not go through `show`, so the stubs could not hide it.
  it('every window of the app is created hidden', () => {
    const made = files('src/main').flatMap((f) => [...read(f).matchAll(/new (?:BrowserWindow|BaseWindow)\(\{[\s\S]{0,400}/g)].map((m) => [f, m[0]] as const));
    expect(made.length).toBeGreaterThan(0);
    for (const [f, text] of made) expect(text, f).toContain('show: false');
  });
});

describe('the packaged start-up check', () => {
  let tmp = '';
  afterEach(() => {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    tmp = '';
  });

  const fuses = (state: string) => Buffer.from(`xxdL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\u0001\u0004\u0031\u0030${state}\u0031yy`, 'latin1');

  it('reads the NODE_OPTIONS fuse', () => {
    expect(nodeOptionsFuse(fuses('1'))).toBe(true);
    expect(nodeOptionsFuse(fuses('0'))).toBe(false);
    expect(nodeOptionsFuse(fuses('r'))).toBeNull();
    expect(nodeOptionsFuse(Buffer.from('no fuses'))).toBeNull();
  });

  /** A bundle of plain files: nothing in it can run. */
  function bundle(name: string, fuse: string): string {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-bundle-'));
    const contents = path.join(tmp, 'X.app', 'Contents');
    const put = (file: string, data: string | Buffer) => {
      fs.mkdirSync(path.dirname(path.join(contents, file)), { recursive: true });
      fs.writeFileSync(path.join(contents, file), data);
    };
    put(`MacOS/${name}`, '');
    put('Resources/plugin/ceo-of-agents/.claude-plugin/plugin.json', '{"version":"1.0.0"}');
    put('Frameworks/Electron Framework.framework/Electron Framework', fuses(fuse));
    return path.join(contents, 'MacOS', name);
  }
  const smoke = (...args: string[]) => spawnSync(process.execPath, ['scripts/ci/smoke-packaged.mjs', ...args], { cwd: root, encoding: 'utf8', timeout: 30_000 });

  it.runIf(process.platform === 'darwin')('does not start an app that would not load the quiet file', () => {
    for (const [name, fuse] of [['Other', '1'], ['Electron', '0']] as const) {
      const r = smoke(bundle(name, fuse));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Not started');
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails when the bundled plugin is missing', () => {
    const exe = bundle('Electron', '1');
    fs.rmSync(path.join(tmp, 'X.app', 'Contents', 'Resources'), { recursive: true });
    const r = smoke(exe);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('bundled plugin is missing');
  });
});
