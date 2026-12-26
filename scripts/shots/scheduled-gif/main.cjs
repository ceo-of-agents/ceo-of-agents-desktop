/* eslint-disable @typescript-eslint/no-require-imports -- an Electron main script, like ../main.cjs */
// Electron main process of the Scheduled announcement: one hidden, offscreen window. Started by render.mjs with
// JOB=<json file>: either { mode: 'frames', stills, markup, frames: [{ t, file }] } or { mode: 'sheet', html, width, height, file }.
const { app, BrowserWindow, dialog } = require('electron');
require('../guard.cjs').guardMainProcess({ app, dialog });
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.dock?.hide();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('allow-file-access-from-files');
// Every frame is rastered whole: a partial repaint can antialias an edge differently, and a frame must depend on t only.
app.commandLine.appendSwitch('disable-partial-raster');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'coa-gif-')));

app.whenReady().then(async () => {
  const job = JSON.parse(fs.readFileSync(process.env.JOB, 'utf8'));
  const width = job.width ?? 1200;
  const height = job.height ?? 1200;
  const win = new BrowserWindow({ width, height, show: false, webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false } });
  const wc = win.webContents;
  wc.setFrameRate(60);
  const errors = [];
  wc.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  await win.loadFile(job.mode === 'sheet' ? job.html : path.join(__dirname, 'page.html'));
  wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const grab = async () => Buffer.from((await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })).data, 'base64');

  if (job.mode === 'sheet') {
    await wc.executeJavaScript(`Promise.all([...document.images].map((i) => i.decode())).then(() => document.fonts.ready).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))`);
    fs.writeFileSync(job.file, await grab());
  } else {
    const info = await wc.executeJavaScript(`window.setup(${JSON.stringify({ stills: job.stills, markup: job.markup })})`);
    console.log(JSON.stringify(info));
    if (job.info) fs.writeFileSync(job.info, JSON.stringify(info));
    const shoot = async (t, bare) => {
      const shown = await wc.executeJavaScript(`window.render(${t}, ${!!bare})`);
      if (shown !== String(t)) throw new Error(`stale frame: asked ${t}, page shows ${shown}`);
      return grab();
    };
    for (const f of job.frames) fs.writeFileSync(f.file, await shoot(f.t, f.bare));
    // Determinism: the same t, asked again out of order, gives the same bytes.
    let differing = 0;
    const again = job.frames.filter((_, i) => i % 17 === 5).reverse();
    for (const f of again) {
      const second = await shoot(f.t, f.bare);
      if (second.equals(fs.readFileSync(f.file))) continue;
      differing += 1;
      fs.writeFileSync(`${f.file}.again.png`, second);
      console.log(`differs: t=${f.t} ${f.file}`);
    }
    console.log(`rendered ${job.frames.length} frames; re-rendered ${again.length}, ${differing} differ`);
    if (differing) throw new Error('render(t) is not deterministic or a capture was stale');
  }
  if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
  app.exit(0);
});
