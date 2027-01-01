// Renders assets/icon/icon.svg to icon-1024.png, icon.icns (macOS only) and icon.ico (Windows) with Electron's Chromium (no extra dependency).
// Every size is drawn straight from an SVG: the 16 x 16 size from the pixel-fitted assets/icon/icon-16.svg (drawn at its
// own size, never downsampled), every other size from the master. No window is ever shown. Usage: node scripts/render-icon.mjs
// The master's background is a soft gradient that 8 bits draw as rings, so its sizes are computed in floating point and
// dithered; the geometry, centres and stops are read from the SVG itself.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync as readFile, rmSync, writeFileSync as writeFile } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const SVG = resolve('assets/icon/icon.svg');
const SVG_16 = resolve('assets/icon/icon-16.svg');
const OUT_1024 = resolve('assets/icon/icon-1024.png');
const OUT_ICNS = resolve('assets/icon/icon.icns');
const OUT_ICO = resolve('assets/icon/icon.ico');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ICONSET = [
  [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
  [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'], [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
  [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
];

// Minimal ICO writer: ICONDIR + ICONDIRENTRY per image, PNG payloads (Windows Vista and later). Width/height 0 means 256.
function writeIco(file, images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3); // colour count, reserved
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); // planes, bits per pixel
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  writeFile(file, Buffer.concat([head, ...images.map((i) => i.png)]));
}

// Runs in the page (sent there as source text, so it uses nothing from this file): draws an SVG at size x size and
// returns a PNG data URL. With `dither`, the #background group (a solid rect, then rects filled with radial gradients)
// is computed here and placed inside the body; the shadow stays below, rim and mark go on top, and the alpha is the one
// of the plain render.
async function drawInPage(text, size, dither) {
  const draw = async (svg) => {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, size, size);
    return g;
  };
  const plain = await draw(text);
  if (!dither) return plain.canvas.toDataURL('image/png');

  const need = (value, what) => {
    if (value === null || value === undefined) throw new Error(`icon master: ${what} is missing`);
    return value;
  };
  const num = (el, name) => {
    const v = Number.parseFloat(need(el.getAttribute(name), name));
    if (!Number.isFinite(v)) throw new Error(`icon master: ${name} is not a number`);
    return v;
  };
  const rgb = (hex) => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`icon master: ${hex} is not a #RRGGBB colour`);
    return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  };
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const [solid, ...washes] = need(doc.querySelector('#background'), 'the #background group').querySelectorAll('rect');
  if (!solid || washes.length === 0) throw new Error('icon master: the #background rects are missing');
  const ink = rgb(need(solid.getAttribute('fill'), 'the body fill'));
  const body = { x: num(solid, 'x'), y: num(solid, 'y'), width: num(solid, 'width'), height: num(solid, 'height') };
  const layers = washes.map((rect) => {
    const id = need(/^url\(#(.+)\)$/.exec(rect.getAttribute('fill')), 'a gradient fill')[1];
    const el = need(doc.getElementById(id), `gradient ${id}`);
    const at = need(/^translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+) ([\d.]+)\)$/.exec(el.getAttribute('gradientTransform')),
      `"translate(x y) scale(x y)" on ${id}`).slice(1).map(Number);
    const unit = el.getAttribute('gradientUnits') === 'objectBoundingBox' && num(el, 'cx') === 0 && num(el, 'cy') === 0 && num(el, 'r') === 1;
    if (!unit) throw new Error(`icon master: ${id} is not a unit circle on the bounding box`);
    const stops = [...el.querySelectorAll('stop')].map((s) => ({ t: num(s, 'offset'), a: num(s, 'stop-opacity'), colour: rgb(s.getAttribute('stop-color')) }));
    if (stops.length < 2) throw new Error(`icon master: the stops of ${id} are missing`);
    return { at, stops };
  });

  // The two halves of the drawing around the gradient, and the body's coverage.
  const variant = async (edit) => {
    const copy = doc.cloneNode(true);
    edit(copy.querySelector('#background'), copy);
    return (await draw(new XMLSerializer().serializeToString(copy))).getImageData(0, 0, size, size).data;
  };
  const only = (group) => [...group.querySelectorAll('rect')].slice(1).forEach((r) => r.remove());
  const under = await variant((group, copy) => {
    only(group);
    [...copy.documentElement.children].filter((el) => el !== group && el.localName !== 'defs').forEach((el) => el.remove());
  });
  const mask = await variant((group, copy) => {
    only(group);
    group.removeAttribute('filter');
    [...copy.documentElement.children].filter((el) => el !== group).forEach((el) => el.remove());
  });
  const over = await variant((group) => group.remove());

  // Seeded blue-ish noise, uniform in 0..1: white noise minus its 3 x 3 mean, then ranked.
  let seed = 7;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const count = size * size;
  const white = Float64Array.from({ length: count }, random);
  const high = Float64Array.from(white, (v, i) => {
    let sum = 0;
    for (const dy of [-1, 0, 1]) {
      for (const dx of [-1, 0, 1]) sum += white[((Math.floor(i / size) + dy + size) % size) * size + (((i % size) + dx + size) % size)];
    }
    return v - sum / 9;
  });
  const noise = new Float64Array(count);
  Array.from({ length: count }, (_, i) => i).sort((a, b) => high[a] - high[b]).forEach((i, rank) => { noise[i] = (rank + 0.5) / count; });

  const opacity = (stops, t) => {
    const next = stops.findIndex((s) => s.t >= t);
    if (next <= 0) return stops.at(next).a;
    const a = stops[next - 1], b = stops[next];
    return a.a + ((b.a - a.a) * (t - a.t)) / (b.t - a.t);
  };
  const out = plain.getImageData(0, 0, size, size); // its alpha is kept
  const unit = doc.documentElement.viewBox.baseVal.width / size;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const x = (((i % size) + 0.5) * unit - body.x) / body.width;
    const y = ((Math.floor(i / size) + 0.5) * unit - body.y) / body.height;
    let colour = ink;
    for (const { at: [cx, cy, rx, ry], stops } of layers) {
      const t = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const a = opacity(stops, t);
      colour = colour.map((c, k) => c * (1 - a) + stops[0].colour[k] * a);
    }
    const m = mask[o + 3] / 255, u = (under[o + 3] / 255) * (1 - m), top = over[o + 3] / 255;
    const alpha = top + (m + u) * (1 - top);
    if (alpha === 0) continue;
    for (let k = 0; k < 3; k++) {
      const below = Math.floor(colour[k] + noise[i]) * m + under[o + k] * u;
      out.data[o + k] = Math.round((over[o + k] * top + below * (1 - top)) / alpha);
    }
  }
  plain.putImageData(out, 0, 0);
  return plain.canvas.toDataURL('image/png');
}

if (process.versions.electron) {
  // Electron main process.
  const { app, BrowserWindow, dialog } = await import('electron');
  // First: from here on, nothing this script does can open a dialog.
  createRequire(import.meta.url)('./shots/guard.cjs').guardMainProcess({ app, dialog });
  const { readFileSync, writeFileSync: write } = await import('node:fs');
  app.dock?.hide();
  app.whenReady().then(async () => {
    const jobs = JSON.parse(process.env.ICON_JOBS); // [{ size, file, svg }]: every svg but SVG_16 is dithered
    const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { offscreen: true } });
    await win.loadURL('data:text/html,<html></html>');
    for (const { size, file, svg } of jobs) {
      const args = [readFileSync(svg, 'utf8'), size, resolve(svg) !== SVG_16];
      const png = await win.webContents.executeJavaScript(`(${drawInPage})(...${JSON.stringify(args)})`);
      write(file, Buffer.from(png.split(',')[1], 'base64'));
    }
    app.quit();
  }).catch((e) => { console.error(e); app.exit(1); });
} else {
  for (const f of [SVG, SVG_16]) if (!existsSync(f)) throw new Error(`${f} is missing`);
  // Dock-less on macOS: the Dock icon would show before any code runs.
  const electron = createRequire(import.meta.url)('./live/quiet.cjs').quietElectron();
  const tmp = mkdtempSync(join(tmpdir(), 'coa-icon-'));
  try {
    const iconset = join(tmp, 'icon.iconset');
    mkdirSync(iconset);
    // Only the 16 x 16 file takes the pixel-fitted variant; its @2x (32 px) keeps the master.
    const jobs = ICONSET.map(([size, name]) => ({ size, file: join(iconset, name), svg: name === 'icon_16x16.png' ? SVG_16 : SVG }));
    jobs.push({ size: 1024, file: OUT_1024, svg: SVG });
    const icoDir = join(tmp, 'ico');
    mkdirSync(icoDir);
    const icoJobs = ICO_SIZES.map((size) => ({ size, file: join(icoDir, `${size}.png`), svg: size === 16 ? SVG_16 : SVG }));
    jobs.push(...icoJobs);
    const self = resolve(process.argv[1]);
    execFileSync(electron, [self], { stdio: 'inherit', env: { ...process.env, ICON_JOBS: JSON.stringify(jobs) } });
    for (const j of jobs) if (!existsSync(j.file)) throw new Error(`render failed: ${j.file}`);
    writeIco(OUT_ICO, icoJobs.map((j) => ({ size: j.size, png: readFile(j.file) })));
    console.log(`wrote ${OUT_1024}\nwrote ${OUT_ICO}`);
    if (process.platform === 'darwin') {
      execFileSync('iconutil', ['-c', 'icns', iconset, '-o', OUT_ICNS]);
      console.log(`wrote ${OUT_ICNS}`);
    } else {
      console.log('skipped icon.icns (iconutil exists only on macOS)');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
