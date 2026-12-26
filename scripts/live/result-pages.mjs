// The isolated page in the side area, checked in the real app: it never covers what the app draws. Run `npm run build` first, then
// `node scripts/live/result-pages.mjs` (about two minutes). No account, no network, temporary folders only. The window takes no
// focus and is invisible (see the setup file), so it can run while the computer is used; what needs the system's real focus is
// listed as NOT PROVEN. The native view is read from the main process (its real bounds and visibility). Exit code 1 on any FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { hostilePage, setup, teardown } from './result-pages-setup.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const report = (status, name, detail = '') => {
  results.push({ status, name });
  console.log(`${status.padEnd(10)} ${name}${detail ? `  [${detail}]` : ''}`);
};
const check = (name, ok, detail) => report(ok ? 'PASS' : 'FAIL', name, detail);

const ctx = await setup();
const { app, page, hq } = ctx;
const indexFile = path.join(hq, 'pages', 'index.html');

// ---------- the main process ----------

/** Notes every call that shows, hides or moves a native view, with its time. */
async function instrument() {
  await app.evaluate(({ View }) => {
    const now = () => performance.timeOrigin + performance.now();
    globalThis.__views = [];
    for (const name of ['setVisible', 'setBounds']) {
      const own = View.prototype[name];
      View.prototype[name] = function (value) {
        if (this.webContents) globalThis.__views.push({ t: now(), name, value });
        return own.call(this, value);
      };
    }
  });
}

/** The page's view as it is now, or null. */
const view = () =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const found = w.contentView.children.filter((c) => c.webContents?.getURL().startsWith('coa-preview:'));
    if (found.length === 0) return null;
    const v = found[0];
    return { count: found.length, url: v.webContents.getURL(), bounds: v.getBounds(), visible: v.getVisible(), focused: v.webContents.isFocused(), pid: v.webContents.getOSProcessId(), id: v.webContents.id };
  });

/** Runs code in the page itself (the test's own hand in it; the page's policy does not apply to this). */
const inPage = (code) =>
  app.evaluate(async ({ BrowserWindow }, code) => {
    const v = BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'));
    return v ? v.webContents.executeJavaScript(code) : null;
  }, code);

const keyInPage = (keyCode, modifiers = []) =>
  app.evaluate(({ BrowserWindow }, { keyCode, modifiers }) => {
    const v = BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'));
    for (const type of ['keyDown', 'keyUp']) v.webContents.sendInputEvent({ type, keyCode, modifiers });
  }, { keyCode, modifiers });

const window_ = (fn, arg) => app.evaluate(({ BrowserWindow }, { fn, arg }) => new Function('w', 'arg', `return (${fn})(w, arg)`)(BrowserWindow.getAllWindows()[0], arg), { fn: String(fn), arg });

const emit = (event) => window_((w, e) => w.webContents.send('event', e), event);

// ---------- the window ----------

const rects = () =>
  page.evaluate(() => {
    const of = (s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r && r.width > 0 ? { x: r.left, y: r.top, right: r.right, bottom: r.bottom } : null;
    };
    return { slot: of('.result-page'), chat: of('.ds-app-shell__centre'), handle: of('.ds-resize-handle'), head: of('.ds-result-preview__head'), line: of('.ds-result-preview__head ~ *:not(:has(.result-page))'), inner: innerWidth };
  });

const zoom = () => window_((w) => w.webContents.getZoomFactor());

/** Whether the view is inside the slot and clear of the chat, the header and the resize handle. */
async function placed() {
  const [v, r, z] = [await view(), await rects(), await zoom()];
  if (!v?.visible || !r.slot) return { ok: false, detail: `visible=${v?.visible} slot=${!!r.slot}` };
  const b = v.bounds;
  const inside = b.x >= r.slot.x * z - 1 && b.y >= r.slot.y * z - 1 && b.x + b.width <= r.slot.right * z + 1 && b.y + b.height <= r.slot.bottom * z + 1;
  const left = Math.max(r.chat?.right ?? 0, r.handle?.right ?? 0) * z;
  const top = (r.head?.bottom ?? 0) * z;
  // It also fills the part of the slot that is inside the window (all of it but the handle's few pixels): on the narrowest window
  // zoomed in, the app's own layout is wider than the window.
  const fills = b.width >= (Math.min(r.slot.right, r.inner) - r.slot.x) * z - 14 * z && b.height >= (r.slot.bottom - r.slot.y) * z - 3;
  const ok = inside && b.x >= left - 1 && b.y >= top - 1 && fills;
  return { ok, detail: `view ${b.x},${b.y} ${b.width}x${b.height}; window ${Math.round(r.inner * z)} wide; slot*zoom ${Math.round(r.slot.x * z)},${Math.round(r.slot.y * z)} to ${Math.round(r.slot.right * z)},${Math.round(r.slot.bottom * z)}; chat+handle end ${Math.round(left)}; header end ${Math.round(top)}` };
}

async function until(fn, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await fn().catch(() => null);
    if (got) return got;
    if (Date.now() > end) return null;
    await sleep(50);
  }
}
const shown = () => until(async () => (await view())?.visible);

const card = (title) => page.getByRole('button', { name: `${title}: Open beside the chat` }).or(page.locator('.result-slot', { hasText: title }).locator('.ds-result-card__open')).first();
const closeResult = async () => {
  const x = page.locator('.ds-result-preview__actions button[aria-label="Close the result"]');
  if (await x.isVisible().catch(() => false)) await x.click();
  await until(async () => !(await view()));
};
async function openPageResult(title = 'Signup page') {
  await card(title).click();
  return shown();
}
/** A page freshly loaded from the file as it is now. */
async function reopen(title = 'Signup page') {
  await closeResult();
  return openPageResult(title);
}
const type = (text) => inPage(`document.getElementById('name').value = ${JSON.stringify(text)}`);
const typed = () => inPage(`document.getElementById('name')?.value ?? null`);

// ---------- overlays ----------

/** Times the first moment something matching `selector` is drawn, and says whether it is modal or over the slot. */
async function probe(selector) {
  await page.evaluate((selector) => {
    const drawn = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return false;
      for (let at = el; at; at = at.parentElement) {
        const s = getComputedStyle(at);
        // Something still fading in counts: it is in the document.
        if (s.display === 'none' || s.visibility === 'hidden') return false;
      }
      return true;
    };
    const p = (window.__probe = { at: null, pressed: null, over: false, modal: false, seen: false });
    const pressed = () => (p.pressed ??= performance.timeOrigin + performance.now());
    for (const type of ['click', 'dragenter']) window.addEventListener(type, pressed, { capture: true, once: true });
    const look = () => {
      const found = [...document.querySelectorAll(selector)].filter(drawn);
      if (found.length === 0) return;
      p.seen = true;
      p.at ??= performance.timeOrigin + performance.now();
      const slot = document.querySelector('.result-page')?.getBoundingClientRect();
      for (const el of found) {
        const r = el.getBoundingClientRect();
        if (el.closest('[aria-modal="true"], dialog[open], .modal-backdrop')) p.modal = true;
        if (slot && slot.width > 0 && r.left < slot.right && r.right > slot.left && r.top < slot.bottom && r.bottom > slot.top) p.over = true;
      }
    };
    const watch = new MutationObserver(look);
    watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
    let frame = 0;
    const tick = () => {
      look();
      frame = requestAnimationFrame(tick);
    };
    tick();
    p.stop = () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, selector);
}
const probed = () => page.evaluate(() => (window.__probe.stop(), { at: window.__probe.at, pressed: window.__probe.pressed, over: window.__probe.over, modal: window.__probe.modal, seen: window.__probe.seen }));

const delays = [];
/**
 * Opens one thing the app draws and closes it. `hides`: 'must' when it takes the page's place whatever its box (the slot is
 * gone or the whole window is taken); by default the view must be hidden when the thing is modal or over the slot.
 */
async function overlay(name, { what, open, close, hides, reloads = false, fromPress = false }) {
  try {
    if (!(await view())?.visible) {
      if (!(await reopen())) throw new Error('the page could not be shown before this case');
    }
    const mark = `kept ${name}`;
    await type(mark);
    const before = await view();
    await probe(what);
    const start = await app.evaluate(() => globalThis.__views.length);
    await open();
    await sleep(700);
    const seen = await probed();
    const during = await view();
    if (!seen.seen) {
      report('FAIL', name, `nothing matching ${what} appeared`);
      await close?.();
      return;
    }
    const expectHidden = hides === 'must' || seen.modal || seen.over;
    const hidden = !during?.visible;
    const hide = await app.evaluate((_e, start) => globalThis.__views.slice(start).find((x) => x.name === 'setVisible' && x.value === false)?.t ?? null, start);
    let delay = '';
    // Where `what` was on screen before (the drag, the area hidden, another org) the time is from the press.
    const from = fromPress ? seen.pressed : seen.at;
    if (expectHidden && hide !== null && from !== null) {
      // Below zero: hidden before the probe's own first look.
      const ms = hide - from;
      if (!fromPress) delays.push({ name, ms });
      delay = `, hidden ${ms.toFixed(1)} ms after ${fromPress ? 'the press' : 'it was in the document'}`;
    }
    await close();
    const back = await shown();
    const after = await view();
    const kept = !reloads && (await typed()) === mark && after?.url === before.url;
    const place = back ? await placed() : { ok: false, detail: 'not visible again' };
    const ok = (!expectHidden || hidden) && !!back && place.ok && (reloads || kept);
    check(name, ok, `${seen.modal ? 'modal' : seen.over ? 'over the slot' : 'beside the slot'}: view ${hidden ? 'hidden' : 'visible'}${delay}; after close ${back ? 'visible' : 'HIDDEN'}${place.ok ? ' in place' : ` (${place.detail})`}, ${reloads ? 'page reopened (by design)' : kept ? 'not reloaded, text kept' : 'RELOADED OR TEXT LOST'}`);
  } catch (e) {
    check(name, false, String(e.message).split('\n')[0]);
    await close?.().catch(() => undefined);
    await page.keyboard.press('Escape').catch(() => undefined);
  }
}

const press = (selector) => () => page.locator(selector).first().click({ timeout: 4000 });
const byLabel = (label) => `button[aria-label="${label}"]`;
const escape = () => page.keyboard.press('Escape');
const away = async () => {
  await page.mouse.move(5, 300);
  await sleep(300);
};
const menuClick = (match) =>
  app.evaluate(({ Menu, BrowserWindow, webContents }, match) => {
    const all = (items) => items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu.items) : [])]);
    const item = all(Menu.getApplicationMenu().items).find((i) => i.accelerator === match.accelerator);
    // As a key press does it: the menu gets the window and the contents that have the keyboard.
    const w = BrowserWindow.getAllWindows()[0];
    const inPage = w.contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:') && c.getVisible());
    item.click(undefined, w, inPage?.webContents ?? w.webContents);
  }, match);
const drag = (on) =>
  page.evaluate((on) => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'note.txt', { type: 'text/plain' }));
    document.querySelector('section.thread').dispatchEvent(new DragEvent(on ? 'dragenter' : 'dragleave', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, on);

async function overlays() {
  await overlay('Settings', { what: '[aria-modal="true"], .modal-backdrop, dialog[open]', open: press(byLabel('Settings')), close: escape, hides: 'must' });
  await overlay('Waiting items, full view', { what: '.ds-focus-view', open: () => menuClick({ accelerator: 'CmdOrCtrl+Shift+F' }), close: escape, hides: 'must' });
  await overlay('Decision dialog', { what: '.ds-dialog, [role="dialog"]', open: () => page.getByRole('button', { name: 'Flat price' }).first().click(), close: escape });
  // The one confirmation inside a chat: asked when Auto mode is chosen over another mode.
  const mode = () => page.getByRole('button', { name: /^Mode:/ });
  const pick = async (name) => {
    await mode().click();
    await page.getByRole('menuitem', { name }).or(page.getByRole('menuitemradio', { name })).first().click();
  };
  try {
    if (!(await view())) await openPageResult();
    await pick(/^Default/);
    await sleep(800);
    await overlay('Confirm (Auto mode)', { what: '.ds-confirm-bar', open: () => pick(/^Auto/), close: () => page.locator('.ds-confirm-bar').getByRole('button', { name: 'Cancel' }).click() });
  } catch (e) {
    check('Confirm (Auto mode)', false, String(e.message).split('\n')[0]);
  }
  report('NOT PROVEN', 'the confirmation of a ! command and the question before quitting', 'they are system dialogs: a script cannot see or answer them, and the system draws them above every view');
  await overlay('New org', {
    what: '[role="menu"], [aria-modal="true"], dialog[open]',
    open: press(byLabel('Add an org')),
    close: escape,
  });
  await overlay('New org, the create view', {
    what: '[aria-modal="true"], .modal-backdrop, dialog[open]',
    open: async () => {
      await page.locator(byLabel('Add an org')).click();
      await page.getByRole('menuitem', { name: /create/i }).first().click();
    },
    close: async () => {
      const x = page.locator('[aria-modal="true"] button[aria-label^="Close"]').first();
      if (await x.isVisible().catch(() => false)) await x.click();
      else await escape();
    },
    hides: 'must',
  });
  await overlay('Skills', {
    what: '[aria-modal="true"], .modal-backdrop, dialog[open]',
    open: press(byLabel('Skills')),
    close: escape,
    hides: 'must',
  });
  await overlay('About the app', { what: '.ds-dialog, [role="dialog"]', open: press(byLabel('CEO of Agents, about this app')), close: escape });
  await overlay("A card's More menu", { what: '[role="menu"]', open: press(byLabel('More actions for Signup page')), close: escape });
  await overlay('Model menu', { what: '[role="menu"], [role="listbox"], [role="dialog"]', open: () => page.getByRole('button', { name: /^Opus|^Model/ }).last().click(), close: escape });
  await overlay('Mode menu', { what: '[role="menu"], [role="listbox"], [role="dialog"]', open: () => page.getByRole('button', { name: /^Mode:/ }).click(), close: escape });
  await overlay('Top bar: usage popover', { what: '[role="dialog"], .popover, .ds-popover, [popover]:popover-open', open: press('.ds-usage-chip'), close: async () => (await escape(), await away()) });
  await overlay('Top bar: health popover', { what: '[role="dialog"], .popover, .ds-popover, [popover]:popover-open', open: () => page.getByRole('button', { name: /^hq health/ }).click(), close: async () => (await escape(), await away()) });
  for (const [name, selector] of [['usage', '.ds-usage-chip'], ['rail Settings', byLabel('Settings')], ['side panel', byLabel('Hide side panel')]])
    await overlay(`Top bar tooltip: ${name}`, { what: '[role="tooltip"], .ds-tooltip', open: () => page.locator(selector).first().hover(), close: away });
  for (const label of ['Show in Finder', 'Close the result'])
    await overlay(`Side area header tooltip: ${label}`, { what: '[role="tooltip"], .ds-tooltip', open: () => page.locator(`.ds-result-preview__actions ${byLabel(label)}`).hover(), close: away });
  await overlay('Toast', {
    what: '.ds-toast-stack > *',
    open: () => emit({ type: 'notice', orgId: null, text: 'The price list was saved in the shop folder, and the two signs are ready for the printer.' }),
    // It goes by itself.
    close: () => page.locator('.ds-toast-stack .ds-toast').waitFor({ state: 'detached', timeout: 15000 }),
  });
  await overlay('Full screen picture', {
    what: '.ds-lightbox, [aria-modal="true"], dialog[open]',
    open: async () => {
      await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        const data = new DataTransfer();
        data.items.add(new File([blob], 'sign.png', { type: 'image/png' }));
        document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
      });
      await page.locator('img[src^="data:image"], img[src^="blob:"]').last().click();
    },
    close: async () => {
      await escape();
      await page.locator('button[aria-label^="Remove"]').first().click().catch(() => undefined);
      await away();
    },
    hides: 'must',
  });
  await overlay('Org chart', { what: '.ds-org-chart, [class*="org-chart"]', open: press(`${byLabel('Open org chart')} >> nth=0`), close: () => menuClick({ accelerator: 'CmdOrCtrl+Shift+O' }).then(away), hides: 'must' });
  await overlay('Scheduled', { what: '[class*="scheduled"]:not(button)', open: press(byLabel('Open scheduled tasks')), close: () => menuClick({ accelerator: 'CmdOrCtrl+Shift+S' }).then(away), hides: 'must' });
  await overlay('File drag (drop zone)', { what: '.composer, .ds-composer, section.thread textarea', open: () => drag(true), close: () => drag(false), hides: 'must', fromPress: true });
  await overlay('Panel tab', { what: '.side-panel', open: () => page.getByRole('tab', { name: /^Panel/ }).click(), close: () => page.getByRole('tab', { name: 'Result' }).click(), hides: 'must' });
  await overlay('Hidden side area', {
    what: '.ds-app-shell__centre',
    open: press(byLabel('Hide side panel')),
    close: () => page.locator(byLabel('Show side panel')).click().then(away),
    hides: 'must',
    fromPress: true,
  });
  await overlay('Another org', { what: '.ds-app-shell__centre', open: () => page.getByRole('button', { name: /^Two Bakery/ }).click(), close: () => page.getByRole('button', { name: /^Corner Shop/ }).click(), hides: 'must', reloads: true, fromPress: true });
}

/** The floating timeline exists on a narrow window only. */
async function floatingTimeline() {
  await window_((w) => w.setSize(960, 700));
  await sleep(700);
  await overlay('Floating timeline (960 wide)', { what: '.ds-tl-panel--overlay, .ds-tl-scrim', open: () => menuClick({ accelerator: 'CmdOrCtrl+J' }), close: () => menuClick({ accelerator: 'CmdOrCtrl+J' }) });
  await window_((w) => w.setSize(1280, 820));
  await sleep(700);
}

// ---------- the checks ----------

async function sizes() {
  for (const width of [1280, 960])
    for (const factor of [1, 1.25, 0.8]) {
      await window_((w, a) => (w.setSize(a.width, 820), w.webContents.setZoomFactor(a.factor)), { width, factor });
      await sleep(900);
      const p = await placed();
      check(`1. placement at ${width} wide, zoom ${factor}`, p.ok, p.detail);
    }
  await window_((w) => (w.setSize(1280, 820), w.webContents.setZoomFactor(1)));
  await sleep(900);
}

/** Samples the view in the main process and the chat's edge in the window, while something moves. */
async function sampled(name, move) {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    globalThis.__samples = [];
    globalThis.__sampler = setInterval(() => {
      const v = w.contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'));
      if (v?.getVisible()) globalThis.__samples.push({ t: performance.timeOrigin + performance.now(), x: v.getBounds().x });
    }, 4);
  });
  await page.evaluate(() => {
    window.__frames = [];
    const tick = () => {
      const chat = document.querySelector('.ds-app-shell__centre')?.getBoundingClientRect();
      window.__frames.push({ t: performance.timeOrigin + performance.now(), right: chat?.right ?? 0 });
      window.__frame = requestAnimationFrame(tick);
    };
    tick();
  });
  await move();
  await sleep(700);
  const samples = await app.evaluate(() => (clearInterval(globalThis.__sampler), globalThis.__samples));
  const frames = await page.evaluate(() => (cancelAnimationFrame(window.__frame), window.__frames));
  const z = await zoom();
  let worst = 0;
  const over = [];
  for (const s of samples) {
    // The layout on screen at that moment: the last frame at or before it.
    let frame = null;
    for (const f of frames) if (f.t <= s.t) frame = f;
    const by = frame ? frame.right * z - s.x : 0;
    worst = Math.max(worst, by);
    if (by > 1) over.push(s.t);
  }
  const span = over.length ? `, over it for ${(over.at(-1) - over[0]).toFixed(0)} ms (${over.length} samples)` : '';
  check(`3. ${name}: never over the chat`, worst <= 1, `${samples.length} samples with the view visible, ${frames.length} frames, largest overlap ${worst.toFixed(1)} px${span}`);
}

async function dragHandle(dx) {
  const box = await page.locator('.ds-resize-handle').boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(x + (dx * i) / 20, y);
    await sleep(16);
  }
  await page.mouse.up();
  await sleep(500);
}

async function animations() {
  await sampled('closing the result', () => closeResult());
  await sampled('opening the result', () => openPageResult());
  await sampled('hiding and showing the area', async () => {
    await page.locator(byLabel('Hide side panel')).click();
    await sleep(600);
    await page.locator(byLabel('Show side panel')).click();
    await away();
  });
  await sampled('dragging the handle narrower and wider', async () => {
    await dragHandle(120);
    await dragHandle(-220);
  });
  const p = await placed();
  check('1. placement after dragging the handle', p.ok, p.detail);
}

async function keyboard() {
  await closeResult();
  await page.locator('textarea').click();
  await openPageResult();
  await sleep(300);
  const active = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.className || document.activeElement?.tagName);
  const asked = () => app.evaluate(() => globalThis.__focus.splice(0));
  let v = await view();
  check('4. opened with the mouse, the page does not take the keyboard', !v.focused && !(await asked()).some((f) => f.page), `page focused: ${v.focused}; focus in the window on "${await active()}"`);
  // Escape in the page, through the page's own input (the page tries to keep the key).
  await inPage(`document.getElementById('name').focus()`);
  await keyInPage('Escape');
  const gone = await until(async () => !(await view()), 3000);
  await sleep(300);
  const onCard = await page.evaluate(() => !!document.activeElement?.closest('.result-slot[data-result="1"]'));
  check('4. Escape in the page closes the result and focus is on the card', !!gone && onCard, `keys by webContents.sendInputEvent; view ${gone ? 'closed' : 'still there'}, focus on "${await active()}"`);

  await openPageResult();
  const close = page.locator(`.ds-result-preview__actions ${byLabel('Close the result')}`);
  await close.focus();
  await asked();
  await page.keyboard.press('F6');
  const into = await until(async () => (await asked()).some((f) => f.page), 3000);
  check('4. F6 in the side area asks for the keyboard to go to the page', !!into, `F6 by the DevTools protocol; focus() of the page called: ${!!into}`);
  await keyInPage('F6');
  await sleep(500);
  const out = (await asked()).some((f) => !f.page);
  v = await view();
  const where = await active();
  check('4. F6 in the page asks for the keyboard back, on where it was', out && where === 'Close the result' && v.visible, `focus() of the window's contents called: ${out}; focus in the window on "${where}"`);
  report('NOT PROVEN', "4. the system's keyboard focus moving between the window and the page", 'needs the real focus, which this check never takes: only the calls that move it are checked');
  await away();
}

/** Runs a menu item as its key press would with the keyboard in the page: the menu gets the window and the page's contents. */
async function menuShortcuts() {
  const appZoom = () => window_((w) => w.webContents.getZoomLevel());
  const pageZoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents?.getURL().startsWith('coa-preview:'))?.webContents.getZoomLevel() ?? null);

  await reopen();
  for (const [role, accelerator] of [['zoomin', 'CmdOrCtrl+Plus'], ['zoomout', 'CmdOrCtrl+-'], ['resetzoom', 'CmdOrCtrl+0']]) {
    if (role === 'resetzoom') await window_((w) => w.webContents.setZoomLevel(1));
    const [a, p] = [await appZoom(), await pageZoom()];
    await menuClick({ accelerator });
    await sleep(700);
    const [a2, p2] = [await appZoom(), await pageZoom()];
    const moved = role === 'zoomin' ? a2 > a : role === 'zoomout' ? a2 < a : a2 === 0;
    const place = await placed();
    check(`4. menu ${role} with the page focused zooms the app, not the page`, moved && p2 === p && place.ok, `app zoom level ${a} to ${a2}, page ${p} to ${p2}${place.ok ? '' : `; ${place.detail}`}`);
  }
  await window_((w) => w.webContents.setZoomLevel(0));
  await sleep(500);

  await type('kept');
  const first = await view();
  await menuClick({ accelerator: 'CmdOrCtrl+W' });
  await sleep(800);
  const same = await view();
  check('4. Cmd+W with the page focused neither reloads nor breaks the page', same?.url === first.url && (await typed()) === 'kept' && same.visible, `in the chief of staff chat it closes nothing: view ${same ? 'kept, same page' : 'gone'}`);

  for (const [role, accelerator] of [['reload', 'CmdOrCtrl+R'], ['forcereload', 'Shift+F5']]) {
    await reopen();
    const before = await view();
    await page.evaluate(() => (window.__mark = true));
    await menuClick({ accelerator });
    await sleep(2500);
    const appReloaded = !(await page.evaluate(() => window.__mark === true).catch(() => false));
    const after = await view();
    check(`4. menu ${role} with the page focused reloads the app, never the page alone`, appReloaded && !after, `app window reloaded: ${appReloaded}; page view ${after ? (after.url === before.url ? 'still there (same page address)' : 'there') : 'closed with it'}`);
    await page.waitForSelector('.ds-result-card__open', { timeout: 20000 });
    await sleep(1000);
  }
}

async function floods() {
  await page.evaluate(() => {
    window.__blocked = 0;
    window.coa.onEvent((e) => e.type === 'page-blocked' && window.__blocked++);
  });
  const clocks = async () => {
    await app.evaluate(() => {
      let last = Date.now();
      globalThis.__gap = 0;
      globalThis.__gapTimer = setInterval(() => ((globalThis.__gap = Math.max(globalThis.__gap, Date.now() - last)), (last = Date.now())), 10);
    });
    await page.evaluate(() => {
      let last = Date.now();
      window.__gap = 0;
      window.__gapTimer = setInterval(() => ((window.__gap = Math.max(window.__gap, Date.now() - last)), (last = Date.now())), 10);
      window.__blocked = 0;
    });
  };
  const read = async () => ({
    main: await app.evaluate(() => (clearInterval(globalThis.__gapTimer), globalThis.__gap)),
    renderer: await page.evaluate(() => (clearInterval(window.__gapTimer), window.__gap)),
    blocked: await page.evaluate(() => window.__blocked),
  });

  const run = async (name, expected, flood) => {
    await closeResult();
    await clocks();
    await openPageResult();
    if (flood) await inPage(flood);
    await sleep(3000);
    const got = await read();
    const alive = !!(await view())?.visible;
    check(`5. ${name}`, got.blocked === expected && alive && got.main < 1000 && got.renderer < 1000, `page-blocked events: ${got.blocked}; longest pause main ${got.main} ms, window ${got.renderer} ms; page ${alive ? 'still shown' : 'gone'}`);
  };
  await run('on load, 3000 window.open and 3000 navigations: one page-blocked', 1);
  fs.writeFileSync(indexFile, hostilePage('Quiet page', false));
  await run('window.open loop alone (the sandbox stops it inside the page: no event, page not ended)', 0, `flood('window', 5000)`);
  await run('navigation loop alone: one page-blocked', 1, `flood('navigate', 5000)`);
  await run("request loop alone (the page's policy stops it inside the page: no event)", 0, `flood('request', 5000)`);
  fs.writeFileSync(indexFile, hostilePage('Sign up for the opening'));
}

async function versions() {
  fs.writeFileSync(indexFile, hostilePage('Quiet page', false));
  await reopen();
  await type('still here');
  const before = await view();
  fs.writeFileSync(indexFile, hostilePage('A new heading', false));
  const line = await until(() => page.getByText('There is a new version').isVisible(), 8000);
  await sleep(500);
  const same = (await view())?.url === before.url && (await typed()) === 'still here' && (await inPage(`document.querySelector('h1').textContent`)) === 'Quiet page';
  let p = await placed();
  check('6. a changed file shows the line and does not reload the page', !!line && same && p.ok, `line: ${!!line}; page kept: ${same}; ${p.detail}`);
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  const updated = await until(async () => (await inPage(`document.querySelector('h1')?.textContent`)) === 'A new heading' && (await view())?.visible, 8000);
  p = updated ? await placed() : { ok: false, detail: 'not updated' };
  check('6. Update loads the new version in place', !!updated && p.ok, p.detail);
  await type('still here');
  fs.rmSync(indexFile);
  const banner = await until(() => page.locator('.ds-result-preview .ds-banner', { hasText: 'no longer here' }).isVisible(), 8000);
  await sleep(500);
  p = await placed();
  check('6. a deleted file shows the banner and the page stays', !!banner && (await typed()) === 'still here' && p.ok, `banner: ${!!banner}; ${p.detail}`);
  fs.writeFileSync(indexFile, hostilePage('Sign up for the opening'));
  // The card hears of it only while the result is open.
  await until(async () => !(await page.locator('.ds-result-preview .ds-banner', { hasText: 'no longer here' }).isVisible()), 8000);
  await closeResult();

  await openPageResult('Busy page');
  const stopped = await until(() => page.getByText('This page stopped responding').isVisible(), 15000);
  check('6. a page in an endless loop is closed with the stopped message', !!stopped && !(await view()), `message: ${!!stopped}; view left: ${!!(await view())}`);
  if (stopped) {
    await page.getByRole('button', { name: 'Open it again' }).click();
    const back = await shown();
    const q = back ? await placed() : { ok: false, detail: 'not shown' };
    check('6. "Open it again" opens it again', !!back && q.ok, q.detail);
  }
  await closeResult();
}

/** Page contents and page processes left in the main process. */
const leftovers = () =>
  app.evaluate(({ app, BrowserWindow, webContents }) => ({
    views: BrowserWindow.getAllWindows()[0]?.contentView.children.filter((c) => c.webContents?.getURL().startsWith('coa-preview:')).length ?? 0,
    contents: webContents.getAllWebContents().filter((c) => c.getURL().startsWith('coa-preview:')).length,
    pids: app.getAppMetrics().map((m) => m.pid),
  }));

const alivePid = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function teardownChecks() {
  await openPageResult();
  const before = await view();
  await window_((w) => w.webContents.reload());
  await sleep(3000);
  const left = await leftovers();
  check('7. reloading the app window leaves no view and no page process', left.views === 0 && left.contents === 0 && !left.pids.includes(before.pid) && !alivePid(before.pid), `views ${left.views}, page contents ${left.contents}, page process ${before.pid} ${alivePid(before.pid) ? 'ALIVE' : 'gone'}`);
  await page.waitForSelector('.ds-result-card__open', { timeout: 20000 });
  await sleep(1000);
  await openPageResult();
  const again = await view();
  const closed = app.waitForEvent('close', { timeout: 15000 }).then(() => true, () => false);
  await window_((w) => void setTimeout(() => w.close(), 50));
  const ended = await closed;
  await sleep(1000);
  check('7. closing the window ends the app and its page process', ended && !alivePid(again.pid), `app ended: ${ended}; page process ${again.pid} ${alivePid(again.pid) ? 'ALIVE' : 'gone'}`);
}

try {
  await instrument();
  await page.waitForSelector('.ds-result-card__open', { timeout: 30000 });
  await sleep(1500);
  const opened = await openPageResult();
  const p = opened ? await placed() : { ok: false, detail: 'not visible' };
  check('1. a press on the card opens the page inside the slot', !!opened && p.ok, p.detail);
  const only = process.env.ONLY?.split(',');
  for (const [key, run] of Object.entries({ sizes, overlays, floatingTimeline, animations, keyboard, menuShortcuts, floods, versions, teardownChecks })) {
    if (only && !only.includes(key)) continue;
    try {
      if (key !== 'versions' && !(await view())) await openPageResult();
      await run();
    } catch (e) {
      check(`${key}: the checks ran to the end`, false, String(e.message).split('\n').filter((l) => /Timeout|intercepts|waiting for|Error/.test(l)).slice(0, 4).join(' / '));
    }
    if (key === 'overlays' && delays.length) {
      const worst = delays.reduce((a, b) => (b.ms > a.ms ? b : a));
      console.log(`           longest delay from an overlay in the document to the view hidden: ${worst.ms.toFixed(1)} ms (${worst.name}), of ${delays.length} measured`);
    }
  }
  report('NOT PROVEN', "the system's own menus and file window over the page", 'a script cannot see the screen; the system draws them above every view');
  if (ctx.errors.length) check('no error in the window', false, ctx.errors.join('; '));
} finally {
  await teardown(ctx);
  const count = (s) => results.filter((r) => r.status === s).length;
  console.log(`\n${count('PASS')} PASS, ${count('FAIL')} FAIL, ${count('NOT PROVEN')} NOT PROVEN`);
  process.exitCode = count('FAIL') ? 1 : 0;
}
