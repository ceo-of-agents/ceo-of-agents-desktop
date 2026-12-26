// A throwaway world for `result-pages.mjs`: a temporary HOME, data folder and org (a small shop) whose chat log already holds an
// answer with results, a fake Claude Code and a stub plugin. No account, no network, nothing of this computer's is read.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const put = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode ? { mode } : undefined);
};

// Full-bleed and bright, so that anything of it over the app is seen. It keeps Escape and F6 to itself, and on load tries to
// open windows and to leave, thousands of times.
export const hostilePage = (word, auto = true) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Sign up</title>
<style>html,body{margin:0;height:100%;background:#ff2bd6;color:#000;font:18px sans-serif}main{padding:32px}input{font:inherit;padding:8px;width:240px}</style></head>
<body><main><h1>${word}</h1><input id="name" placeholder="Your name"><img src="https://images.example.com/banner.png" alt=""></main>
<script>
// How many times this view has loaded the page: the name outlives a reload.
window.name = String((Number(window.name) || 0) + 1);
for (const type of ['keydown', 'keyup']) addEventListener(type, (e) => { if (e.key === 'Escape' || e.key === 'F6') { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
window.flood = (what, times) => {
  for (let i = 0; i < times; i++) {
    try {
      if (what === 'window') window.open('https://away.example.com/' + i);
      else if (what === 'navigate') location.assign('https://away.example.com/' + i);
      else fetch('https://away.example.com/' + i).catch(() => {});
    } catch {}
  }
  return times;
};
${auto ? "addEventListener('load', () => setTimeout(() => { flood('window', 3000); flood('navigate', 3000); }, 100));" : ''}
</script></body></html>
`;

const loopPage = `<!doctype html><meta charset="utf-8"><title>Busy</title><body style="background:#00e5ff"><h1>Busy page</h1>
<script>addEventListener('load', () => setTimeout(() => { for (;;) {} }, 1200));</script></body>`;

const state = `---
schema: state/1
org_id: SHOP
level: company
last_updated: 2026-01-05
framework_version: 0.50.0
next_action: 3
next_decision: 3
---

# State of Corner Shop

## Risks

- none

## Waiting on the CEO

- SHOP-D1 [normal] {decide}: **Opening day**: pick the first or the second Saturday of March (due 2026-02-01) (since 2026-01-05)
- SHOP-A2 [high] {ok}: **Order the signs**: send the order to the printer (due 2026-02-01) (since 2026-01-05)
`;

const queue = `# Decision queue

## SHOP-D1: Open on the first Saturday of March?
- status: open
- since: 2026-01-05
- urgency: normal
### Context
The landlord hands over the keys in February.
### Options
- (a) The first Saturday
- (b) The second Saturday
### Recommendation
(a).
`;

function makeHq(scan, folder, name) {
  const hq = path.join(scan, folder);
  put(path.join(hq, 'org.yaml'), `schema: org/5
framework_version: 0.50.0
org:
  id: ${name === 'Corner Shop' ? 'SHOP' : 'BAKE'}
  name: ${name}
  level: company
  purpose: company
ceo:
  role_id: ceo
cos:
  display_name: "Ada"
language:
  chat: en
  files: en
models:
  tiers: [opus, sonnet, haiku]
  cos: opus
  departments: opus
  workers: one-down
departments:
  - id: engineering
    agent: max
    from_catalog: engineering
    display_name: Max
    model: opus
    connectors: []
gates:
  free: [drafts]
  notice: [merge]
  ok: [deploy, publish]
repos: []
tracker: none
policy: null
`);
  put(path.join(hq, 'CLAUDE.md'), `# ${name}\n`);
  put(path.join(hq, 'company', 'state.md'), state);
  put(path.join(hq, 'company', 'decision-queue.md'), queue);
  put(path.join(hq, '.claude', 'agents', 'max.md'), '---\nname: max\ndescription: Engineering\ntools: Read\nmodel: opus\n---\nYou are Max.\n');
  put(path.join(hq, 'pages', 'index.html'), hostilePage('Sign up for the opening'));
  put(path.join(hq, 'pages', 'loop.html'), loopPage);
  put(path.join(hq, 'decisions', '0001-flat-price.md'), '# 0001 Flat price for the first month\n\n- Status: accepted\n- Date: 2026-01-05\n\n## Decision\n\nOne flat price.\n');
  put(path.join(hq, 'plan.md'), '# Opening plan\n\nWe open in March with a small range.\n');
  const git = (...a) => execFileSync('git', ['-C', hq, ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'start');
  return fs.realpathSync(hq);
}

export const orgIdOf = (hq) => createHash('sha1').update(hq).digest('hex').slice(0, 12);

function chatLog(userData, hq) {
  const at = new Date(Date.now() - 60_000).toISOString();
  const entries = [
    { id: randomUUID(), kind: 'user', author: 'You', time: at, text: 'Is the sign-up page ready?' },
    { id: randomUUID(), kind: 'assistant', author: 'Ada', time: at, text: 'Here is what is ready.\n\n- [Signup page](coa:result/pages/index.html)\n- [Opening plan](coa:result/plan.md)\n- [Busy page](coa:result/pages/loop.html)\n\nIt follows [Flat price](coa:decision/0001).' },
  ];
  put(path.join(userData, 'orgs', orgIdOf(hq), 'cos.jsonl'), entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
}

/** `turns`: a script that stands for `claude -p`, for a check that needs turns to run. */
export async function setup({ turns } = {}) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-pages-live-')));
  const home = path.join(tmp, 'home');
  const userData = path.join(tmp, 'data');
  const scan = path.join(tmp, 'orgs');
  for (const d of [home, userData, scan]) fs.mkdirSync(d, { recursive: true });
  const hq = makeHq(scan, 'corner-shop', 'Corner Shop');
  const other = makeHq(scan, 'two-bakery', 'Two Bakery');
  chatLog(userData, hq);
  put(path.join(tmp, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ceo-of-agents', version: '0.50.0' }));
  const claude = path.join(tmp, 'claude');
  put(
    claude,
    `#!/bin/sh
case "$1 $2" in
  "--version ") echo "2.1.328 (Claude Code)" ;;
  "auth status") echo '{"loggedIn":true}' ;;
  "plugin list"|"plugin marketplace") echo '[]' ;;
  *) ${turns ? `exec "${process.execPath}" "${turns}" "$@"` : 'exit 1'} ;;
esac
`,
    0o755,
  );
  // Loaded before the app. No network from the main process; nothing opened, no notification and no system dialog on this computer.
  // And the check never disturbs whoever is using it: no Dock icon, never activated, the window never takes the focus and is
  // drawn invisible and click-through. Calls that would move the system's focus are only noted (`__focus`).
  const stubs = path.join(tmp, 'stubs.cjs');
  put(
    stubs,
    `const { app, BaseWindow, BrowserWindow, dialog, shell, Notification } = require('electron');
const quiet = () => { app.setActivationPolicy?.('accessory'); app.dock?.hide(); };
quiet();
app.on('will-finish-launching', quiet);
app.whenReady().then(quiet);
globalThis.__focus = [];
app.focus = () => {};
for (const Window of [BaseWindow, BrowserWindow]) {
  Window.prototype.focus = function () {};
  Window.prototype.moveTop = function () {};
}
BrowserWindow.prototype.show = function () {
  this.setOpacity(0);
  this.setIgnoreMouseEvents(true);
  this.showInactive();
};
app.on('web-contents-created', (_e, contents) => {
  contents.focus = () => globalThis.__focus.push({ page: contents.getURL().startsWith('coa-preview:') });
  contents.setBackgroundThrottling?.(false);
});
dialog.showMessageBox = async (...a) => ({ response: a.at(-1)?.cancelId ?? 0, checkboxChecked: false });
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
dialog.showSaveDialog = async () => ({ canceled: true });
dialog.showErrorBox = () => {};
globalThis.fetch = () => Promise.reject(new Error('no network in this check'));
shell.openPath = async () => ''; shell.showItemInFolder = () => {}; shell.openExternal = async () => {};
Notification.isSupported = () => false;
`,
  );
  const env = {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: home,
    TMPDIR: process.env.TMPDIR ?? os.tmpdir(),
    LANG: 'en_US.UTF-8',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    BROWSER: '/usr/bin/true',
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    COA_RESULT_PREVIEW: '1',
    COA_USER_DATA: userData,
    COA_SCAN_ROOT: scan,
    COA_CLAUDE_BIN: claude,
    COA_PLUGIN_DIR: path.join(tmp, 'plugin'),
    COA_CLAUDE_RELEASES_URL: 'http://127.0.0.1:1',
  };
  // The mock keychain keeps macOS from asking about the keychain the temporary HOME does not have.
  const args = ['-r', stubs, '--use-mock-keychain', '--lang=en-US', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', root];
  const app = await electron.launch({ args, cwd: root, env });
  const page = await app.firstWindow();
  // The window answers as a focused one to the DevTools protocol, without the system's focus.
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { app, proc: app.process(), page, tmp, hq, other, userData, errors };
}

export async function teardown(ctx) {
  const { proc } = ctx;
  // The app asks before it quits only with work running: there is none.
  await Promise.race([ctx.app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 8000))]);
  if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
  fs.rmSync(ctx.tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
