// The announcement GIF and MP4 of the Scheduled section, from the stills of the media-scheduled-* scenes.
//   STILLS=<folder of the stills> OUT=<deliverables> WORK=<scratch> node scripts/shots/scheduled-gif/render.mjs
// Needs ffmpeg and python3 with Pillow and numpy. Runs one hidden Electron at a time.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon, Logo } from '@ceo-of-agents/design-system';
import { LookIcon } from '@ceo-of-agents/design-system/look-icons';
import quiet from '../../live/quiet.cjs';

const need = (name) => {
  if (!process.env[name]) throw new Error(`${name} is required`);
  return resolve(process.env[name]);
};
const stills = need('STILLS');
const out = need('OUT');
const work = need('WORK');
const here = import.meta.dirname;
// A Dock-less copy on macOS, as for the screenshots.
const electron = quiet.quietElectron();

const DURATION = 10000;
const FPS = 30;

/** GIF frame times: one frame for each still hold, 50 to 70 ms in motion (GIF delays are multiples of 10 ms). */
function gifTimes() {
  const times = [0];
  const move = (from, to, step) => {
    const n = Math.round((to - from) / step);
    for (let i = 0; i < n; i++) times.push(from + Math.round((i * (to - from)) / n / 10) * 10);
    times.push(to);
  };
  move(1500, 2400, 50); // zoom to the icons, then hold
  move(2650, 3680, 50); // clock, pointer, hover
  move(3800, 4820, 50); // press, the view opens, pull back, the pointer leaves the clock
  move(4820, 5900, 60); // the pointer's glide, zoom to the rows
  move(7300, 7440, 70); // out to the card
  move(7500, 7760, 70); // the two lines
  move(8500, 8640, 70); // lines out
  move(8700, 8900, 70); // logo in
  return [...new Set(times)].sort((a, b) => a - b);
}

const markup = {
  clock: renderToStaticMarkup(h(Icon, { name: 'clock', size: 16 })),
  pointer: renderToStaticMarkup(h(LookIcon, { name: 'mouse-pointer-2', size: 20 })),
  logo: renderToStaticMarkup(h(Logo, { size: 48 })),
};

for (const d of ['gif', 'mp4', 'sheet', 'bare']) {
  rmSync(join(work, d), { recursive: true, force: true });
  mkdirSync(join(work, d), { recursive: true });
}
mkdirSync(out, { recursive: true });

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})`);
};
const inElectron = (name, job) => {
  const file = join(work, `${name}.json`);
  writeFileSync(file, JSON.stringify(job));
  run(electron, [join(here, 'main.cjs')], { JOB: file });
};

const gif = gifTimes();
const frames = [
  ...gif.map((t) => ({ t, file: join(work, 'gif', `${t}.png`) })),
  ...Array.from({ length: Math.round((DURATION * FPS) / 1000) }, (_, i) => ({ t: Math.round((i * 1000 * 1000) / FPS) / 1000, file: join(work, 'mp4', `${String(i).padStart(4, '0')}.png`) })),
  // The landing of the hands: the last drawn frame and the first captured one, for the pixel check.
  { t: 3549.9, file: join(work, 'sheet', 'clock-drawn.png') },
  { t: 3550, file: join(work, 'sheet', 'clock-captured.png') },
];
// The same moments without the pointer: what differs from the MP4 and GIF frame is the pointer (see check.py).
for (let i = 0; i < Math.round((DURATION * FPS) / 1000); i++) {
  const t = Math.round((i * 1000 * 1000) / FPS) / 1000;
  if (t > 3666 && t <= 7300) frames.push({ t, bare: true, file: join(work, 'bare', `mp4-${String(i).padStart(4, '0')}.png`) });
}
for (const t of gif) if (t > 3666 && t <= 7300) frames.push({ t, bare: true, file: join(work, 'bare', `gif-${t}.png`) });
inElectron('frames', { mode: 'frames', stills, markup, frames, info: join(work, 'info.json') });

// Colours the GIF palette must keep exactly, however small their area: Ada's picture, the department looks, the accent.
const tokens = readFileSync(resolve('node_modules/@ceo-of-agents/design-system/dist/tokens.css'), 'utf8');
const keep = ['live-fg', 'look-blue-bg', 'look-pink-bg', 'look-lime-bg', 'status-warning-fg', 'text-primary', 'bg-page'].map((n) => new RegExp(`--color-${n}: (#[0-9A-Fa-f]{6});`).exec(tokens)[1]);
// The logo's own two colours are fixed artwork, not tokens.
keep.push('#2DD4BF', '#A78BFA');
writeFileSync(join(work, 'times.json'), JSON.stringify({ gif, duration: DURATION, fps: FPS, keep, picture: join(here, 'ada-avatar.png') }));
run('python3', [join(here, 'encode.py'), work, out]);

// The contact sheet, in the design system's type and colours, from frames of the final GIF.
const css = ['fonts.css', 'dist/tokens.css'].map((f) => `<link rel="stylesheet" href="file://${resolve('node_modules/@ceo-of-agents/design-system', f)}">`).join('');
const sheet = (name, items, columns, cell, file) => {
  const gap = 24;
  const rows = Math.ceil(items.length / columns);
  const width = columns * cell + (columns + 1) * gap;
  const height = rows * (cell + 24 + gap) + gap;
  const html = join(work, `${name}.html`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8">${css}<style>
    html,body{margin:0;background:var(--color-bg-side)}
    main{display:grid;grid-template-columns:repeat(${columns},${cell}px);gap:var(--space-24);padding:var(--space-24)}
    figure{margin:0} img{display:block;width:${cell}px;height:${cell}px}
    figcaption{font:var(--font-ui-strong);color:var(--color-text-secondary);text-align:center;margin-top:var(--space-4)}
  </style><main>${items.map((i) => `<figure><img src="file://${i.src}"><figcaption>${i.label}</figcaption></figure>`).join('')}</main>`);
  inElectron(name, { mode: 'sheet', html, width, height, file });
};
const item = (t) => ({ src: join(work, 'sheet', `at-${t}.png`), label: `${(t / 1000).toFixed(2)} s` });
sheet('contact-sheet', [0, 1900, 2800, 3700, 4300, 5200, 6500, 7800, 9500].map(item), 3, 400, join(out, 'contact-sheet.png'));
if (process.env.CHECK) {
  const check = resolve(process.env.CHECK);
  const at = [0, 1900, 2500, 2800, 3700, 4000, 4300, 4600, 4900, 5200, 5500, 6500, 7800, 9500];
  mkdirSync(check, { recursive: true });
  run('python3', [join(here, 'encode.py'), '--extract', work, join(out, 'scheduled-arrived.gif'), check, ...at.map(String)]);
  sheet('sheet-all', at.map((t) => ({ src: join(check, `at-${String(t).padStart(4, '0')}.png`), label: `${(t / 1000).toFixed(2)} s` })), 4, 600, join(check, 'sheet-all.png'));
}
