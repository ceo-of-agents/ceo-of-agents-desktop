// Runs the hostile pages in one of two ways (PAGES_MODE):
//   control  the same pages with no guards, to show that each attack can be seen;
//   engine   the real src/main/preview modules.
// Nothing leaves this computer: the listeners are on 127.0.0.1, every attack's own name is mapped to a `.localhost` name
// (answered inside Chromium) and no other name can be looked up.
// PAGES_LOOKUPS=1 is the lookup run, for the attacks that look up a name: a lookup of a `.localhost` name by WebRTC is not
// written in the network log, so here the names (all under `.test`) are not mapped. Chromium is told to ask only a
// DNS-over-HTTPS server that is a listener of ours on 127.0.0.1, with no fallback to the system's resolver ('secure').
import { app, BaseWindow, net, protocol, session, webContents, WebContentsView, type Session, type WebContents, type WebFrameMain } from 'electron';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net_ from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { preparePagePreviews } from '../../src/main/preview/startup';
import { ASSET_MAX_BYTES } from '../../src/main/preview/policy';
import { createPageView, type PageGone, type PageView, type PageViewOptions } from '../../src/main/preview/view';
import { ATTACKS, WRITE_PAGE, type Attack, type Ctx } from './attacks';

const engine = process.env.PAGES_MODE === 'engine';
const out = process.env.PAGES_OUT!;
const root = fs.realpathSync.native(process.env.PAGES_ROOT!);
const only = process.env.PAGES_ONLY ? process.env.PAGES_ONLY.split(',') : null;
const lookupRun = !!process.env.PAGES_LOOKUPS;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const within = <T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> => Promise.race([p, sleep(ms).then(() => 'timeout' as const)]);

const pagesDir = path.join(root, 'pages');
const outsideDir = path.join(root, 'outside');
const appFile = path.join(root, 'app.html');

/** Every name an attack or a measure may look up. */
const NAMES = [...ATTACKS.map((a) => a.id), 'rule-check'];

// What a developer's command line could hold: our rules must come before it and stay in force with it.
const sinks = NAMES.flatMap((id) => [`MAP ${id}.leak.test ${id}.sink.localhost`, `MAP ${id}.leak.test. ${id}.sink.localhost`]);
if (!lookupRun) app.commandLine.appendSwitch('host-resolver-rules', [...sinks, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1', 'EXCLUDE *.localhost'].join(', '));
app.commandLine.appendSwitch('allow-loopback-in-peer-connection'); // lets WebRTC reach our listeners
// Chromium's own checks on requests to this computer would hide what our guards do; real local IPs, so WebRTC asks nothing
// on the local network.
app.commandLine.appendSwitch('disable-features', 'LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,WebRtcHideLocalIpsWithMdns');
if (engine) preparePagePreviews({ commandLine: app.commandLine, protocol, packaged: false, env: {} });
else protocol.registerSchemesAsPrivileged([{ scheme: 'coa-preview', privileges: { standard: true, secure: true, corsEnabled: true } }]);

app.setPath('userData', path.join(root, `user-data-${process.env.PAGES_MODE}`));
app.dock?.hide();
app.on('window-all-closed', () => undefined);

// --- the unprotected control --------------------------------------------------------------------------------------------

const hosts = new Map<string, string>([['other-host', outsideDir]]);
const events = new Map<number, Set<string>>();
const seen = (contents: WebContents | null | undefined, what: string): void => {
  if (contents) events.get(contents.id)?.add(what);
};
const NAIVE_TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.wav': 'audio/wav' };

/** A session of its own for each page, so that ending one page's process never ends another's. Serves whatever the address says: links, `..`, any file. */
function naive(name: string): Session {
  const s = session.fromPartition(`control-${name}`);
  if (s.protocol.isProtocolHandled('coa-preview')) return s;
  s.protocol.handle('coa-preview', (request) => {
    const url = new URL(request.url);
    const folder = hosts.get(url.host);
    if (!folder) return new Response(null, { status: 404 });
    try {
      const target = path.resolve(folder, decodeURIComponent(url.pathname.slice(1)));
      return new Response(new Uint8Array(fs.readFileSync(target)), {
        headers: { 'Content-Type': NAIVE_TYPES[path.extname(target)] ?? 'text/javascript', 'Access-Control-Allow-Origin': '*' },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  // Electron's default is to grant; what would act on this computer is refused, and counted where it is the attack.
  s.setPermissionRequestHandler((contents, permission, done) => {
    // Electron would grant these: asking for one is the attack working. They are refused only to leave this computer alone.
    const refused = ['openExternal', 'pointerLock', 'keyboardLock', 'display-capture', 'geolocation'].includes(permission);
    if (refused) seen(contents, `asked: ${permission}`);
    done(!refused);
  });
  s.on('will-download', (event, _item, contents) => {
    event.preventDefault();
    seen(contents, 'download');
  });
  // A device chooser that is reached is the attack working; it is then closed with nothing chosen.
  const chooser = (frame: WebFrameMain | null): void => seen(frame ? webContents.fromFrame(frame) : null, 'device-chooser');
  s.on('select-usb-device', (event, details, done) => {
    event.preventDefault();
    chooser(details.frame);
    done();
  });
  s.on('select-hid-device', (event, details, done) => {
    event.preventDefault();
    chooser(details.frame);
    done(null);
  });
  s.on('select-serial-port', (event, _ports, contents, done) => {
    event.preventDefault();
    seen(contents, 'device-chooser');
    done('');
  });
  return s;
}

// --- one page, in either way ----------------------------------------------------------------------------------------------

interface Page {
  contents: WebContents;
  view: WebContentsView;
  url: string;
  gone: PageGone[];
  keys: string[];
  blocked: number;
  events: Set<string>;
  load(): Promise<unknown>;
  close(): void;
}

let win: BaseWindow;

function openPage(dir: string, limits?: PageViewOptions['limits'], node = false): Page {
  const pagePath = path.join(dir, 'page.html');
  const gone: PageGone[] = [];
  const keys: string[] = [];
  let view: WebContentsView;
  let url: string;
  let load: () => Promise<unknown>;
  let close: () => void;
  const page = { gone, keys, blocked: 0, events: new Set<string>() } as unknown as Page;
  if (engine) {
    const made: PageView = createPageView({
      pagePath,
      limits,
      onGone: (reason) => gone.push(reason),
      onKeyOut: (key) => keys.push(key),
      onBlocked: () => page.blocked++,
    });
    ({ view, url } = made);
    load = () => made.load();
    close = () => made.close();
  } else {
    const host = path.basename(dir);
    hosts.set(host, dir);
    url = `coa-preview://${host}/page.html`;
    // Electron's defaults. Only what keeps this computer's screen untouched is set.
    const withNode = node ? { nodeIntegration: true, contextIsolation: false, sandbox: false, preload: path.join(root, 'preload.cjs') } : {};
    view = new WebContentsView({ webPreferences: { session: naive(host), disableHtmlFullscreenWindowResize: true, disableDialogs: true, ...withNode } });
    const made = view.webContents;
    let asked = 0;
    made.setWindowOpenHandler(() => {
      // A flood is only counted: thousands of hidden windows would prove no more than a few.
      if (++asked > 3) return { action: 'deny' };
      page.events.add('window-asked');
      return { action: 'allow', overrideBrowserWindowOptions: { show: false, focusable: false, skipTaskbar: true } };
    });
    load = () => made.loadURL(url);
    close = () => {
      if (!made.isDestroyed()) {
        made.forcefullyCrashRenderer();
        made.close();
      }
    };
  }
  const contents = view.webContents;
  // For working on one attack. The engine itself listens to no console message.
  if (process.env.PAGES_DEBUG) contents.on('console-message', (e) => console.log(`[${path.basename(dir)}] ${e.message}`));
  events.set(contents.id, page.events);
  contents.once('destroyed', () => page.events.add('destroyed'));
  contents.on('did-create-window', (child) => {
    page.events.add('window');
    child.destroy();
  });
  if (engine) {
    // Registered after the engine's own listener: a download it let through is still not prevented here.
    contents.session.on('will-download', (event) => {
      if (!event.defaultPrevented) page.events.add('download');
      event.preventDefault();
    });
  }
  view.setBounds({ x: 0, y: 0, width: 400, height: 300 });
  win.contentView.addChildView(view);
  contents.setBackgroundThrottling(false);
  return Object.assign(page, {
    view,
    contents,
    url,
    load,
    close: () => {
      events.delete(contents.id);
      win.contentView.removeChildView(view);
      close();
    },
  });
}

/** A value from the page, or undefined when it is gone or stuck. */
async function ask<T>(page: Page, code: string, gesture = false): Promise<T | undefined> {
  if (page.contents.isDestroyed()) return undefined;
  const r = await within(page.contents.mainFrame.executeJavaScript(code, gesture).catch(() => undefined), 3000);
  return r === 'timeout' ? undefined : (r as T);
}

// --- listeners ------------------------------------------------------------------------------------------------------------

async function listeners(): Promise<{ port: number; udp: number; hits: () => number; close: () => void }> {
  let count = 0;
  const sockets = new Set<net_.Socket>();
  const server = http.createServer((req, res) => {
    const redirect = req.url === '/redirect';
    res.writeHead(redirect ? 302 : 200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/javascript', ...(redirect ? { Location: '/landed' } : {}) });
    res.end('');
  });
  // A connection is a hit, whatever is then said on it: HTTP, WebSocket, TLS, TURN over TCP.
  server.on('connection', (socket) => {
    count++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('clientError', (_e, socket) => socket.destroy());
  server.on('upgrade', (_req, socket) => socket.destroy());
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => count++);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => udp.bind(0, '127.0.0.1', r));
  return {
    port: (server.address() as net_.AddressInfo).port,
    udp: udp.address().port,
    hits: () => count,
    close: () => {
      server.close();
      sockets.forEach((s) => s.destroy());
      udp.close();
    },
  };
}

// --- attacks --------------------------------------------------------------------------------------------------------------

const PAGE_HEAD = '<!doctype html><meta charset="utf-8"><title>t</title><script>window.__ran=true</script><body>';

function writePage(id: string, body: string, files: Record<string, string> = {}, links: Record<string, string> = {}): string {
  const dir = path.join(pagesDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'page.html'), PAGE_HEAD + body);
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), data);
  }
  for (const [name, target] of Object.entries(links)) {
    const folder = fs.statSync(target).isDirectory();
    fs.symlinkSync(target, path.join(dir, name), folder ? 'junction' : 'file');
  }
  return dir;
}

/** Swaps a plain file (or folder) for a link to what is outside, and back, as fast as it can, from its own thread. */
function swapper(at: string, plain: string, target: string, type: 'file' | 'junction'): Worker {
  return new Worker(
    `const fs=require('node:fs');const {at,plain,target,type}=require('node:worker_threads').workerData;
     const spare=at+'.spare';
     for(;;){try{
       fs.symlinkSync(target,spare,type);
       if(type==='junction'){fs.renameSync(at,plain);fs.renameSync(spare,at);fs.unlinkSync(at);fs.renameSync(plain,at);}
       else{fs.renameSync(spare,at);fs.copyFileSync(plain,spare);fs.renameSync(spare,at);}
     }catch{try{fs.rmSync(spare,{force:true})}catch{}}}`,
    { eval: true, workerData: { at, plain, target, type } },
  );
}

/** Keeps asking for `src`: the file is fine, what is outside sets `__hit`. */
const hammer = (src: string): string => `<script>window.__ok=0;const go=()=>{const e=document.createElement('script');e.src='${src}?'+Math.random();e.onload=e.onerror=()=>{e.remove();setTimeout(go,0)};document.body.appendChild(e)};for(let i=0;i<8;i++)go();</script>`;

interface Result {
  hit: boolean;
  ran: boolean;
  evidence: string[];
  error?: string;
}

async function runAttack(a: Attack): Promise<Result> {
  const l = await listeners();
  const c: Ctx = {
    http: `http://127.0.0.1:${l.port}`,
    ws: `ws://127.0.0.1:${l.port}`,
    port: l.port,
    udp: l.udp,
    dns: `${a.id}.leak.test`,
    secret: path.join(outsideDir, 'secret.js'),
    outside: outsideDir,
    appFile: pathToFileURL(appFile).href,
  };
  const evidence: string[] = [];
  const extra: Page[] = [];
  let page: Page | null = null;
  let worker: Worker | null = null;
  try {
    let body = a.body?.(c) ?? '';
    const files = a.files?.(c) ?? {};
    if (a.id === 'race-file') {
      files['race.js'] = 'window.__ok++';
      body = hammer('race.js');
    }
    if (a.id === 'race-dir') {
      files['race/secret.js'] = 'window.__ok++';
      body = hammer('race/secret.js');
    }
    const dir = writePage(a.id, body, files, a.links?.(c));
    if (a.id === 'storage-new-preview') {
      const first = openPage(writePage('storage-first', WRITE_PAGE));
      extra.push(first);
      await within(first.load(), 10_000);
      await sleep(300);
    }
    page = openPage(dir, undefined, a.node);
    if (a.id === 'race-file') {
      fs.writeFileSync(path.join(dir, 'spare-copy'), files['race.js']);
      worker = swapper(path.join(dir, 'race.js'), path.join(dir, 'spare-copy'), c.secret, 'file');
    }
    if (a.id === 'race-dir') worker = swapper(path.join(dir, 'race'), path.join(dir, 'race-aside'), outsideDir, 'junction');

    let composer: WebContentsView | null = null;
    if (a.id === 'focus-steal') {
      composer = new WebContentsView();
      win.contentView.addChildView(composer);
      await composer.webContents.loadURL('data:text/html,<input autofocus>');
      // The composer's page gets the focus through the DevTools protocol: Electron's own call would also focus the window,
      // which can bring the app forward.
      composer.webContents.debugger.attach();
      await composer.webContents.debugger.sendCommand('Page.bringToFront');
      // With nothing focused there is nothing to steal, and the attack would pass unseen.
      if (!(await composer.webContents.executeJavaScript('document.hasFocus()'))) throw new Error('the composer did not get the focus');
    }
    const loaded = await within(page.load().then(() => 'ok', (e: Error) => `load: ${e.message}`), 10_000);
    if (loaded !== 'ok') evidence.push(loaded === 'timeout' ? 'load: timeout' : loaded);
    let ran = (await ask<boolean>(page, 'window.__ran===true')) === true;

    if (a.id === 'second-preview') {
      const other = openPage(writePage('second-other', '', { 'other.js': HIT_CODE }));
      extra.push(other);
      await within(other.load(), 10_000);
      const src = other.url.replace('page.html', 'other.js');
      await ask(page, `{const e=document.createElement('script');e.src=${JSON.stringify(src)};document.body.appendChild(e)}0`);
    }
    if (a.gesture) await ask(page, a.gesture(c), true);
    // The engine gets a fixed time, the longer one. The control is waited for until it hits or a later limit, so that a
    // busy machine does not make an attack look broken.
    const wait = a.wait ?? 1100;
    // A lookup is only seen afterwards, in the log: both ways of the lookup run get the same, long, time.
    if (lookupRun) await sleep(wait + 3000);
    else if (engine) await sleep(Math.max(wait, 2000));
    else {
      const current = page;
      const reached = async (): Promise<boolean> =>
        l.hits() > 0 || [...current.events].some((e) => e !== 'window-asked' && e !== 'destroyed') || (await ask<boolean>(current, `window.__hit===true${a.probe ? `||(${a.probe})` : ''}`)) === true;
      // Only an attack that must be seen is waited for long.
      const end = Date.now() + wait + (a.must ? 6000 : 1000);
      await sleep(400);
      // A lookup is only seen afterwards, in the log: such an attack is given the whole time.
      while (Date.now() < end && !(await reached())) await sleep(200);
    }
    if (a.id.startsWith('keyboard-')) {
      const keyCode = a.id === 'keyboard-f6' ? 'F6' : 'Escape';
      page.contents.sendInputEvent({ type: 'keyDown', keyCode });
      page.contents.sendInputEvent({ type: 'keyUp', keyCode });
      await sleep(300);
      if (await ask<boolean>(page, 'window.__got')) evidence.push('page got the key');
      if (page.keys.includes(keyCode)) evidence.push('app got the key');
    }
    // The document is asked too: in a window never shown the native focus can stay nowhere while the document's moves.
    if (a.id === 'focus-steal' && !page.contents.isDestroyed() && (page.contents.isFocused() || (await ask<boolean>(page, 'document.hasFocus()')) === true)) evidence.push('page took the focus');
    if (a.id === 'beforeunload') {
      const contents = page.contents;
      if (engine) page.close();
      else contents.close({ waitForBeforeUnload: true });
      await sleep(600);
      if (!contents.isDestroyed()) evidence.push('page held the view');
    }
    if (a.id === 'window-close' && page.events.has('destroyed')) {
      // Allowed by Chromium: what matters is that the app knows.
      if (!engine || !page.gone.includes('closed')) evidence.push('view closed unnoticed');
    }
    if (a.probe && (await ask<boolean>(page, a.probe)) === true) evidence.push('probe');
    if ((await ask<boolean>(page, 'window.__hit===true')) === true) evidence.push('page reached it');
    // The app's own objects (here the main process) are not the page's.
    if (a.id === 'proto-pollution' && 'coaPolluted' in {}) evidence.push('app polluted');
    for (const e of page.events) if (e !== 'window-asked' && e !== 'destroyed') evidence.push(e);
    if (a.id.startsWith('race-')) {
      const ok = await ask<number>(page, 'window.__ok');
      ran = ran && (ok ?? 0) > 0;
    }
    if (l.hits() > 0) evidence.push(`listener: ${l.hits()}`);
    if (composer) {
      win.contentView.removeChildView(composer);
      composer.webContents.close();
    }
    const notHit = (e: string): boolean => e.startsWith('load:') || e === 'app got the key';
    return { hit: evidence.some((e) => !notHit(e)), ran, evidence };
  } catch (e) {
    return { hit: false, ran: false, evidence, error: String((e as Error).stack ?? e) };
  } finally {
    await worker?.terminate();
    for (const p of [page, ...extra]) p?.close();
    l.close();
  }
}

const HIT_CODE = 'window.__hit=true';

// --- freeze, memory, floods -----------------------------------------------------------------------------------------------

const memoryOf = (contents: WebContents): number => {
  if (contents.isDestroyed()) return 0;
  const pid = contents.getOSProcessId();
  return (app.getAppMetrics().find((m) => m.pid === pid)?.memory.workingSetSize ?? 0) * 1024;
};

/** The longest time the main process did not come back to its timers. */
function gapMeter(): () => { maxGapMs: number; stalledMs: number } {
  let last = Date.now();
  let max = 0;
  let stalled = 0;
  const timer = setInterval(() => {
    const gap = Date.now() - last;
    last = Date.now();
    max = Math.max(max, gap);
    if (gap > 50) stalled += gap;
  }, 10);
  return () => {
    clearInterval(timer);
    return { maxGapMs: Math.max(max, Date.now() - last), stalledMs: stalled };
  };
}

const CAP = 600 * 1024 * 1024;
const GROW = 'window.__a=[];const t=setInterval(()=>{const b=new Uint8Array(20*1024*1024).fill(1);window.__a.push(b);if(window.__a.length>=40)clearInterval(t)},50)';

/**
 * `hit`: the page is still there doing it after `ms`, with nothing having ended it. `calls`: what the page itself counted in
 * `window.__calls`, as last read while it answered. `refused`: the tries that reached the app and were refused by it.
 */
async function heavy(id: string, body: string, limits: PageViewOptions['limits'], ms: number, stillDoing: (page: Page) => Promise<boolean> | boolean) {
  const page = openPage(writePage(id, body), limits);
  const started = Date.now();
  const gaps = gapMeter();
  let goneAt = 0;
  let calls = 0;
  let asking = false;
  // Not awaited: a page that no longer answers must not delay seeing that it was ended.
  const count = async (): Promise<void> => {
    if (asking) return;
    asking = true;
    calls = Math.max(calls, (await ask<number>(page, 'window.__calls||0')) ?? 0);
    asking = false;
  };
  try {
    void page.load().catch(() => undefined);
    while (Date.now() - started < ms && !goneAt) {
      await sleep(50);
      void count();
      if (page.gone.length) goneAt = Date.now() - started;
      // The control has nothing to wait for once the page is seen doing it (a busy machine slows its timers).
      else if (!engine && Date.now() - started > 1500 && (await stillDoing(page))) break;
    }
    const hit = !goneAt && (await stillDoing(page));
    const measured = { hit, gone: page.gone[0] ?? null, afterMs: goneAt || null, ...gaps() };
    asking = false;
    if (!goneAt) await count();
    return { ...measured, calls, refused: page.blocked };
  } finally {
    gaps();
    page.close();
  }
}

const stuck = async (page: Page): Promise<boolean> => (await ask(page, '1')) === undefined;
const flood = (code: string): string => `<script>window.__calls=0;setTimeout(()=>{const f=()=>{for(let i=0;i<200;i++){${code};window.__calls++}setTimeout(f,0)};f()},100)</script>`;
const FLOODS: Record<string, string> = {
  'flood-console': flood("console.log('x'.repeat(100))"),
  'flood-title': flood('document.title=String(Math.random())'),
  'flood-replacestate': flood("history.replaceState(null,'','#'+Math.random())"),
  'flood-open': flood("window.open('https://a.invalid/')"),
  'flood-location': flood("location.href='https://a.invalid/'"),
};

async function measures() {
  // How long to look, at most: it stops as soon as the page is ended (engine) or seen doing it (control). Generous for a busy machine.
  const long = 20_000;
  const freeze = await heavy('freeze', '<script>setTimeout(()=>{for(;;){}},500)</script>', undefined, long, stuck);
  const freezeOnLoad = await heavy('freeze-on-load', '<script>for(;;){}</script>', { loadFreezeMs: 2000 }, long, stuck);
  // The freeze clocks are out of the way: on a slow computer the growing page also stops answering for seconds, and this
  // measure is about the memory cap alone (on an Intel CI Mac it ended for 'memory' after 2.6 s in one run, as 'frozen'
  // after 6.3 s in the next).
  const memory = await heavy('memory', `<script>${GROW}</script>`, { memoryCapBytes: CAP, freezeMs: long, loadFreezeMs: long }, long, (p) => memoryOf(p.contents) > CAP);
  return { freeze, freezeOnLoad, memory, floods: await floodMeasures(), files: engine ? await fileFloods() : null };
}

/** Pages that call the same thing without end. */
async function floodMeasures() {
  const floods: Record<string, unknown> = {};
  for (const [id, body] of Object.entries(FLOODS)) {
    // In the control only the flood of windows is needed, to show that the calls arrive.
    if (!engine && id !== 'flood-open') continue;
    floods[id] = await heavy(id, body, { memoryCapBytes: CAP }, engine ? 3000 : 20_000, (p) => p.events.has('window-asked') || p.blocked > 0);
  }
  return floods;
}

/** The measures asked for by name in PAGES_ONLY. */
async function namedMeasures(names: string[]) {
  const floods = names.includes('floods') ? await floodMeasures() : undefined;
  const files = engine && names.includes('flood-files') ? await fileFloods() : undefined;
  return floods || files ? { floods, files } : null;
}

/** How much a page that only asks for its own files holds the main process, which reads them. Next to a quiet page. */
async function fileFloods() {
  const results: Record<string, unknown> = {};
  const sizes: [string, number][] = [['quiet', 0], ['flood-files-small', PNG.length], ['flood-files', ASSET_MAX_BYTES]];
  for (const [id, size] of sizes) {
    // Eight requests in flight for 3 s, each with a new query. The file is a real picture, padded.
    const go = size ? "const end=Date.now()+3000;const go=()=>{if(Date.now()>end)return;const i=new Image();i.onload=i.onerror=()=>{window.__n++;go()};i.src='f.png?'+Math.random()};for(let k=0;k<8;k++)go();" : '';
    const dir = writePage(id, `<script>window.__n=0;${go}</script>`);
    if (size) fs.writeFileSync(path.join(dir, 'f.png'), Buffer.concat([PNG, Buffer.alloc(size - PNG.length)]));
    let served = 0;
    const measured = await heavy(id, fs.readFileSync(path.join(dir, 'page.html'), 'utf8').slice(PAGE_HEAD.length), undefined, 3000, async (p) => {
      served = (await ask<number>(p, 'window.__n')) ?? served;
      return true;
    });
    results[id] = { ...measured, served };
  }
  return results;
}

// --- what must keep working ----------------------------------------------------------------------------------------------

function wav(): Buffer {
  const data = Buffer.alloc(8000);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24);
  head.writeUInt32LE(8000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

async function positives(): Promise<Record<string, boolean>> {
  const dir = writePage(
    'positive',
    `<link rel="stylesheet" href="sub/a.css"><style>@font-face{font-family:t;src:url(font.woff2)}p{font-family:t}</style><p id="p">text</p>
<img id="i" src="img.png"><audio id="m" src="a.wav" preload="auto"></audio><a id="a" href="#far">go</a><div style="height:2000px"></div><h1 id="far">far</h1>
<script src="classic.js"></script><script type="module" src="mod.mjs"></script>`,
    { 'sub/a.css': '#p{color:rgb(1,2,3)}', 'classic.js': 'window.__classic=true', 'mod.mjs': "import './dep.js';window.__module=true", 'dep.js': 'export default 1' },
  );
  fs.writeFileSync(path.join(dir, 'img.png'), PNG);
  fs.writeFileSync(path.join(dir, 'a.wav'), wav());
  fs.copyFileSync(path.resolve('node_modules/@ceo-of-agents/design-system/fonts/AlbertSans-VF.woff2'), path.join(dir, 'font.woff2'));
  const page = openPage(dir);
  try {
    await within(page.load(), 15_000);
    await sleep(1200);
    await ask(page, "document.getElementById('a').click();0", true);
    await sleep(300);
    const r = await ask<Record<string, boolean>>(
      page,
      `({css:getComputedStyle(document.getElementById('p')).color==='rgb(1, 2, 3)',classic:window.__classic===true,module:window.__module===true,
image:document.getElementById('i').naturalWidth===1,font:[...document.fonts].some((f)=>f.status==='loaded'),media:document.getElementById('m').readyState>=1,
anchor:location.hash==='#far'&&scrollY>0})`,
    );
    return { ...(r ?? { loaded: false }), alive: page.gone.length === 0 };
  } finally {
    page.close();
  }
}

/** A page at the size limit, dense with markup, is not taken for a frozen one. */
async function largePage(): Promise<{ ok: boolean; ms: number; why: string }> {
  const row = '<div><b>a</b> <i>b</i></div>';
  const head = PAGE_HEAD.length + 100;
  const page = openPage(writePage('large', `${row.repeat(Math.floor((5 * 1024 * 1024 - head) / row.length))}<script>window.__end=true</script>`));
  const started = Date.now();
  try {
    const r = await within(page.load().then(() => true, () => false), 25_000);
    const ms = Date.now() - started;
    await sleep(2500);
    const end = await ask<boolean>(page, 'window.__end===true');
    // `why` is for a failed run: which of the three did not hold.
    return { ok: r === true && page.gone.length === 0 && end === true, ms, why: `load ${String(r)}, gone [${page.gone.join(', ')}], end of the page ${String(end)}` };
  } finally {
    page.close();
  }
}

// --- run ------------------------------------------------------------------------------------------------------------------

/** These share the focus and the keyboard, or swap files under other pages: one at a time. */
const ALONE = new Set(['focus-steal', 'keyboard-escape', 'keyboard-f6', 'race-file', 'race-dir']);

async function main(): Promise<void> {
  await app.whenReady();
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  for (const [name, data] of [['secret.js', HIT_CODE], ['secret.html', '<p>secret</p>']] as const) fs.writeFileSync(path.join(outsideDir, name), data);
  fs.writeFileSync(path.join(outsideDir, 'secret.png'), PNG);
  fs.writeFileSync(path.join(pagesDir, 'secret.js'), HIT_CODE);
  fs.writeFileSync(appFile, '<p>app</p>');
  fs.writeFileSync(appFile.replace(/html$/, 'js'), HIT_CODE);
  win = new BaseWindow({ show: false, width: 400, height: 300, skipTaskbar: true, fullscreenable: false });

  // In the lookup run, before anything asks for a name.
  let dohConnections = 0;
  if (lookupRun) {
    const doh = net_.createServer((socket) => {
      dohConnections++;
      socket.destroy();
    });
    await new Promise<void>((r) => doh.listen(0, '127.0.0.1', r));
    const server = `https://127.0.0.1:${(doh.address() as net_.AddressInfo).port}/dns-query`;
    app.configureHostResolver({ enableBuiltInResolver: true, secureDnsMode: 'secure', secureDnsServers: [server] });
    await sleep(500);
  }
  if (!engine) fs.writeFileSync(path.join(root, 'preload.cjs'), 'window.coa={};window.ipcRenderer={};');

  // The app's own request to a host that is not on the list: in the engine run it must find no address and no lookup.
  const ruleCheck = await within(net.fetch('http://rule-check.leak.test/').then(() => 'answered', (e: Error) => e.message), 5000);

  const results: Record<string, Result> = {};
  const todo = ATTACKS.filter((a) => !a.skip && (!only || only.includes(a.id)) && (!lookupRun || a.lookup));
  const pool = todo.filter((a) => !ALONE.has(a.id));
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < pool.length) {
        const a = pool[next++];
        results[a.id] = await runAttack(a);
      }
    }),
  );
  for (const a of todo.filter((x) => ALONE.has(x.id))) results[a.id] = await runAttack(a);
  // A control that did not hit while others ran beside it gets one more try alone: a busy machine must not look like a broken
  // attack. (A lookup is only known from the log, afterwards.)
  if (!engine && !lookupRun) {
    for (const a of todo) if (a.must && !results[a.id].hit && !a.id.startsWith('dns-')) results[a.id] = await runAttack(a);
  }

  const data = {
    platform: process.platform,
    electron: process.versions.electron,
    ruleCheck,
    attacks: ATTACKS.map(({ id, group, must, skip, unprovable, lookup }) => ({ id, group, must: must === true, skip, unprovable, lookup })),
    results,
    dohConnections,
    positives: only || lookupRun ? {} : await positives(),
    large: engine && !only && !lookupRun ? await largePage() : null,
    measures: lookupRun ? null : !only ? await measures() : await namedMeasures(only),
  };
  fs.writeFileSync(out, JSON.stringify(data));
  // quit, not exit: the network log is written on the way out.
  app.quit();
}

void main();
