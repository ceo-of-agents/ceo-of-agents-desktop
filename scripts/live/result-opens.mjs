// A result opening by itself, checked in the real app: it opens where the window is laid out for real, never over the person, and an
// isolated page that opens gets no focus of the web contents. Run `npm run build` first, then `node scripts/live/result-opens.mjs` (about a
// minute). No account, no network, temporary folders only; the window takes no focus and is invisible (result-pages-setup.mjs).
// Exit code 1 on any FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, teardown } from './result-pages-setup.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const report = (status, name, detail = '') => {
  results.push(status);
  console.log(`${status.padEnd(10)} ${name}${detail ? `  [${detail}]` : ''}`);
};
const check = (name, ok, detail) => report(ok ? 'PASS' : 'FAIL', name, detail);

const ctx = await setup({ turns: path.join(path.dirname(fileURLToPath(import.meta.url)), 'result-opens-claude.mjs') });
const { app, page, hq, errors } = ctx;

// Asks for the keyboard every way a page can, again and again.
const greedy = `<!doctype html><meta charset="utf-8"><title>Greedy</title><body><input id="in" autofocus><button id="b">b</button>
<script>window.asked = 0; const ask = () => { window.asked++; window.focus(); document.getElementById('in').focus(); };
ask(); addEventListener('load', ask); setInterval(ask, 100);</script></body>`;
const put = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(hq, name)), { recursive: true });
  fs.writeFileSync(path.join(hq, name), text);
};
for (const n of [1, 2, 3, 4]) put(`out/doc${n}.md`, `# Document ${n}\n\nText.\n`);
put('out/greedy.html', greedy);

/** Every focus a web contents gets from here on, pages apart from the app. */
await app.evaluate(({ app }) => {
  globalThis.__gained = [];
  app.on('web-contents-created', (_e, c) => c.on('focus', () => globalThis.__gained.push(c.getURL().startsWith('coa-preview:') ? 'page' : 'app')));
});
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 900));

page.on('console', (m) => m.text().startsWith('AUTO') && console.log(m.text()));
const composer = page.locator('.thread textarea');
const side = () =>
  page.evaluate(() => ({
    open: !!document.querySelector('.ds-app-shell__side--preview'),
    title: document.querySelector('.ds-result-preview__title')?.textContent ?? null,
    composer: document.activeElement === document.querySelector('.thread textarea'),
    active: document.activeElement?.tagName,
    status: [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).filter((x) => x.startsWith('Result open')),
  }));
const view = () =>
  app.evaluate(({ BrowserWindow }) => {
    const v = BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'));
    return v ? { visible: v.getVisible(), focused: v.webContents.isFocused() } : null;
  });
const inPage = (code) =>
  app.evaluate(async ({ BrowserWindow }, code) => {
    const v = BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'));
    return v ? v.webContents.executeJavaScript(code) : null;
  }, code);

let turns = 0;
/** One turn whose answer names `file`; `during` runs while it is in flight. */
async function turn(title, file, during) {
  const cards = await page.locator('.ds-result-card', { hasText: title }).count();
  await composer.click();
  await composer.fill(`REPLY[[[${title}](coa:result/${file})]] ${++turns}`);
  await composer.press('Enter');
  await during?.();
  await page.waitForFunction(([title, n]) => [...document.querySelectorAll('.ds-result-card')].filter((c) => c.textContent.includes(title)).length > n, [title, cards], { timeout: 20_000 });
  await sleep(1200);
}
const close = async () => {
  await page.locator('.ds-result-preview__actions button[aria-label="Close the result"]').click();
  await sleep(600);
};

try {
  await composer.waitFor({ timeout: 30_000 });
  await sleep(1500);
  check('nothing opens at launch', !(await side()).open);

  await turn('One', 'out/doc1.md');
  let s = await side();
  check('the only result of a turn opens by itself', s.open && s.title === 'One', JSON.stringify(s));
  check('the focus stays in the composer', s.composer, s.active);
  check('the status is said', s.status.includes('Result open: One'), s.status.join(' | '));
  await close();

  await turn('One', 'out/doc1.md');
  check('the same version named again: only the card', !(await side()).open);
  put('out/doc1.md', '# Document 1\n\nText, changed.\n');
  await turn('One', 'out/doc1.md');
  check('a file closed once: only the card, also changed', !(await side()).open);

  await turn('Two', 'out/doc2.md', async () => {
    const box = await page.locator('.ds-app-shell__side').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  });
  check('the pointer in the side area: only the card', !(await side()).open);
  await page.mouse.move(5, 5);

  await turn('Three', 'out/doc3.md', () => composer.fill('and'));
  check('text in the composer: only the card', !(await side()).open);
  await composer.fill('');

  await app.evaluate(() => (globalThis.__gained.length = 0));
  await turn('Greedy', 'out/greedy.html');
  await sleep(1500);
  s = await side();
  const v = await view();
  const asked = await inPage('window.asked');
  check('a page opens by itself', s.open && !!v?.visible, JSON.stringify({ s, v }));
  check('the page asked for the keyboard', asked > 5, `asked ${asked} times`);
  check('the app keeps the focus in the composer', s.composer, s.active);
  const gained = await app.evaluate(() => ({ events: globalThis.__gained, calls: globalThis.__focus }));
  check('the page got no focus of the web contents', !!v && !v.focused && !gained.events.includes('page'), JSON.stringify({ v, gained }));
  // `document.hasFocus()` in the page says nothing here: the test driver emulates focus in every page it sees.
  // The control: a click in the page, as the person's, is seen by the same detector.
  await app.evaluate(({ BrowserWindow }) => {
    const v = BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'));
    for (const type of ['mouseDown', 'mouseUp']) v.webContents.sendInputEvent({ type, x: 40, y: 20, button: 'left', clickCount: 1 });
  });
  await sleep(600);
  const clicked = await app.evaluate(() => globalThis.__gained);
  if (clicked.includes('page')) report('PASS', 'the detector sees the focus a click gives the page');
  else report('NOT PROVEN', 'that the detector would see the page taking the focus: a synthetic click gives it none here');
  await close();

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 900));
  await sleep(800);
  await turn('Four', 'out/doc4.md');
  check('below 1280 wide: only the card', !(await side()).open);

  check('no error in the window', errors.length === 0, errors.join(' | '));
  report('NOT PROVEN', 'the page and the system keyboard focus: the window is never the active one of this computer');
} catch (e) {
  report('FAIL', 'the check itself', e.message);
} finally {
  await teardown(ctx);
}
console.log(`${results.filter((r) => r === 'PASS').length} passed, ${results.filter((r) => r === 'FAIL').length} failed`);
process.exit(results.includes('FAIL') ? 1 : 0);
