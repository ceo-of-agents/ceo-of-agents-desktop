// The composition of the Scheduled announcement: `render(t)` draws the frame at t ms and is a function of t only.
// App pixels are the captured stills (canvas); what is drawn on top is DOM. Colours, radius, easings and durations
// are read from the design system's CSS variables. Coordinates named x/y below are CSS px of the captured window.
(() => {
  const OUT = 1200;
  const WINDOW = { w: 960, h: 880 };
  /** The top-right crops: their origin and size in window px, and their device px per window px. */
  const CROP = { x: 672, y: 0, w: 288, h: 192, scale: 25 / 3 };
  const BUTTON = { x: 858, y: 11.5, w: 28, h: 28, cx: 872, cy: 25.5 }; // the clock button, with a margin
  /** The clock icon's centre as the app draws it: it snaps the icon's top (17.5) to a whole pixel, half a px under the button's centre. */
  const ICON_CY = 26;
  /** The bar's words: where the cover starts, and the left edge of the first word, from the stills' measurements. */
  const WORDS = { from: 120, left: 144 };
  /** Beat times in ms. */
  const AT = { zoomIn: 1500, clock: 2650, pointer: 3350, press: 3800, open: 3900, pull: 3920, glide: 4600, rows: 5000, card: 7300, linesOut: 8500 };
  const GLIDE_MS = 800;

  const css = (name) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (!v) throw new Error(`no token ${name}`);
    return v;
  };
  const ms = (name) => {
    const v = css(name);
    return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
  };
  const bezier = (name) => {
    const [x1, y1, x2, y2] = css(name).match(/-?[\d.]+/g).map(Number);
    const at = (a, b, u) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (at(x1, x2, mid) < x) lo = mid;
        else hi = mid;
      }
      return at(y1, y2, (lo + hi) / 2);
    };
  };

  const clamp = (v) => Math.min(1, Math.max(0, v));
  /** Progress 0..1 of the span that starts at `from` and lasts `dur`. */
  const span = (t, from, dur) => clamp((t - from) / dur);

  let T; // tokens
  const images = {}; // name -> mip levels, sharpest first
  let ctx;
  let other; // second canvas, for the crossfade

  const WIDE = { cx: 520, cy: 440, s: 880 };
  const ICONS = { cx: 904, cy: 25.5, s: 144 };
  const ROWS = { cx: 315, cy: 535, s: 406 };

  /** One straight zoom: the size is geometric and the centre moves linearly with the size. */
  const zoom = (a, b, e) => {
    const s = a.s * (b.s / a.s) ** e;
    const p = a.s === b.s ? e : (a.s - s) / (a.s - b.s);
    return { cx: a.cx + (b.cx - a.cx) * p, cy: a.cy + (b.cy - a.cy) * p, s };
  };
  // From the landing on the icons to the pull back the camera does not move.
  function camera(t) {
    if (t < AT.zoomIn) return WIDE;
    if (t < AT.pull) return zoom(WIDE, ICONS, T.move(span(t, AT.zoomIn, T.spin)));
    if (t < AT.rows) return zoom(ICONS, WIDE, T.move(span(t, AT.pull, T.spin)));
    return zoom(WIDE, ROWS, T.move(span(t, AT.rows, T.spin)));
  }

  /** When, during the pull back, the frame holds the bar's first word whole: from then on all the words come back together. */
  let revealAt;
  function wordCover(t) {
    if (t < AT.zoomIn) return 0;
    if (t < revealAt) return T.exit(span(t, AT.zoomIn, T.fast));
    return 1 - T.appear(span(t, revealAt, T.fast));
  }

  const toOut = (cam) => {
    const k = OUT / cam.s;
    const x0 = cam.cx - cam.s / 2;
    const y0 = cam.cy - cam.s / 2;
    return { k, x0, y0, x: (x) => (x - x0) * k, y: (y) => (y - y0) * k };
  };

  /** The smallest level at or above the scale the frame needs; the sharpest when none is. */
  const level = (name, need) => {
    const list = images[name];
    for (let i = list.length - 1; i >= 0; i--) if (list[i].scale >= need - 1e-6) return list[i];
    return list[0];
  };

  /** One state of the app on a canvas: the window, its crop when the frame is tight, the clock button and the bar's cover. */
  function compose(c, view, state, t) {
    const { k, x, y } = view;
    const full = level(state.full, k);
    c.drawImage(full.bitmap, x(0), y(0), WINDOW.w * k, WINDOW.h * k);
    const crop = clamp((k - 4) / 2);
    if (crop > 0) {
      c.globalAlpha = crop;
      c.drawImage(level(state.crop, k).bitmap, x(CROP.x), y(CROP.y), CROP.w * k, CROP.h * k);
      c.globalAlpha = 1;
    }
    // The button: the captured hover or pressed look, scaled while pressed.
    const look = state.look;
    if (look && (look.alpha > 0 || state.press !== 1)) {
      const patch = (name, alpha, scale) => {
        const src = images[name][0];
        const s = src.scale;
        const w = BUTTON.w * scale;
        const h = BUTTON.h * scale;
        c.globalAlpha = alpha;
        c.drawImage(src.bitmap, (BUTTON.x - CROP.x) * s, (BUTTON.y - CROP.y) * s, BUTTON.w * s, BUTTON.h * s,
          x(BUTTON.cx - w / 2), y(BUTTON.cy - h / 2), w * k, h * k);
        c.globalAlpha = 1;
      };
      c.fillStyle = T.page;
      c.fillRect(x(BUTTON.x), y(BUTTON.y), BUTTON.w * k, BUTTON.h * k);
      if (look.alpha < 1) patch(state.crop, 1, state.press);
      if (look.alpha > 0) patch(look.name, look.alpha, state.press);
    }
    // The bar's text, covered with the page colour; the bar's hairline (at its bottom) is not touched.
    const alpha = state.covered ? wordCover(t) : 0;
    if (alpha > 0) {
      c.globalAlpha = alpha;
      c.fillStyle = T.page;
      c.fillRect(x(WORDS.from), y(4), (state.textEnd - WORDS.from) * k, 44 * k);
      c.globalAlpha = 1;
    }
  }

  const pressScale = (t) => {
    const down = T.move(span(t, AT.press, T.press));
    const up = T.move(span(t, AT.press + T.press, T.press));
    return 1 + (T.scalePress - 1) * (down - up);
  };

  /** The pointer: an object in window coordinates, so it follows the camera. Its tip on the clock, and where it rests in the list. */
  const TIP = { x: 876.6, y: 30.6 };
  const REST = { x: 420, y: 690 };
  /** The bend of the glide from the clock to the rest (a quadratic curve). */
  const BEND = { x: 780, y: 500 };
  function pointerAt(t) {
    const alpha = t < AT.pointer ? 0 : span(t, AT.pointer, T.fast) * (1 - T.exit(span(t, AT.card, T.fast)));
    if (t < AT.glide) {
      const p = T.appear(span(t, AT.pointer, T.panel));
      return { x: TIP.x - 30 * (1 - p), y: TIP.y + 46 * (1 - p), alpha };
    }
    const e = T.move(span(t, AT.glide, GLIDE_MS));
    const q = (a, b, c) => (1 - e) ** 2 * a + 2 * e * (1 - e) * b + e ** 2 * c;
    return { x: q(TIP.x, BEND.x, REST.x), y: q(TIP.y, BEND.y, REST.y), alpha };
  }

  /** When the hover look starts: the pointer is on the button and the captured clock is there. */
  let hoverAt;
  function drawApp(t) {
    const cam = camera(t);
    const view = toOut(cam);
    ctx.globalAlpha = 1;
    ctx.fillStyle = T.page;
    ctx.fillRect(0, 0, OUT, OUT);
    if (t >= AT.card + T.fast) return view;

    // The window is an object on the page colour. Its corner and edge show only when the frame looks past it.
    const past = Math.max(view.x0 + cam.s - WINDOW.w, -view.y0, view.y0 + cam.s - WINDOW.h);
    const edge = clamp(past / 12);
    const rect = () => {
      ctx.beginPath();
      ctx.roundRect(view.x(0), view.y(0), WINDOW.w * view.k, WINDOW.h * view.k, T.radius * edge * view.k);
    };

    const landed = t >= AT.clock + T.spin;
    const hover = landed ? T.appear(span(t, hoverAt, T.fast)) : 0;
    const press = pressScale(t);
    const pressed = t >= AT.press && t < AT.open;
    const chat = {
      full: landed ? 'chat' : 'before', crop: landed ? 'chatCrop' : 'beforeCrop',
      look: landed ? { name: pressed ? 'pressedCrop' : 'hoverCrop', alpha: pressed ? 1 : hover } : null,
      press: landed ? press : 1, covered: true, textEnd: landed ? 858 : 890,
    };
    const list = { full: 'list', crop: 'listCrop', look: { name: 'listCrop', alpha: 0 }, press, covered: true, textEnd: 858 };

    const fade = T.move(span(t, AT.open, T.base));
    ctx.save();
    rect();
    ctx.clip();
    if (fade < 1) compose(ctx, view, chat, t);
    if (fade > 0) {
      const o = other.getContext('2d');
      o.imageSmoothingEnabled = true;
      o.imageSmoothingQuality = 'high';
      o.clearRect(0, 0, OUT, OUT);
      o.fillStyle = T.page;
      o.fillRect(0, 0, OUT, OUT);
      compose(o, view, list, t);
      ctx.globalAlpha = fade;
      ctx.drawImage(other, 0, 0);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (edge > 0) {
      ctx.globalAlpha = edge;
      ctx.strokeStyle = T.edge;
      ctx.lineWidth = view.k;
      rect();
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Out to the plain card.
    const out = T.exit(span(t, AT.card, T.fast));
    if (out > 0) {
      ctx.globalAlpha = out;
      ctx.fillStyle = T.page;
      ctx.fillRect(0, 0, OUT, OUT);
      ctx.globalAlpha = 1;
    }
    return view;
  }

  function drawClock(t, view) {
    const el = document.getElementById('clock');
    // Drawn until the hands land; from then on the captured clock is shown.
    const on = t >= AT.clock && t < AT.clock + T.spin;
    el.style.display = on ? 'block' : 'none';
    if (!on) return;
    const p = span(t, AT.clock, T.base);
    const scale = T.scalePop + (1 - T.scalePop) * T.pop(p);
    el.setAttribute('opacity', String(clamp(T.pop(p))));
    el.setAttribute('transform', `translate(${view.x(BUTTON.cx)} ${view.y(ICON_CY)}) scale(${view.k * scale}) translate(-8 -8)`);
    el.querySelector('path').setAttribute('transform', `rotate(${360 * T.move(span(t, AT.clock, T.spin))} 10 10)`);
  }

  function drawPointer(t, view) {
    const el = document.getElementById('pointer');
    const p = pointerAt(t);
    el.style.display = p.alpha > 0 ? 'block' : 'none';
    el.setAttribute('opacity', String(p.alpha));
    // The icon's tip is at (4.2, 4.2) of its 24 px grid.
    el.setAttribute('transform', `translate(${view.x(p.x)} ${view.y(p.y)}) scale(${view.k * pressScale(t)}) translate(-4.2 -4.2)`);
  }

  function drawCard(t) {
    const start = AT.card + T.fast;
    const gone = T.exit(span(t, AT.linesOut, T.fast));
    const card = document.getElementById('card');
    card.style.display = t >= start && gone < 1 ? 'flex' : 'none';
    card.style.opacity = String(1 - gone);
    card.querySelectorAll('.rise').forEach((el, i) => {
      const e = T.appear(span(t, start + i * 2 * T.stagger, T.fold));
      el.style.opacity = String(e);
      el.style.transform = `translateY(${T.distance * 2.5 * 2 * (1 - e)}px)`;
    });
    const lockup = document.getElementById('lockup');
    const from = AT.linesOut + T.fast;
    lockup.style.visibility = t >= from ? 'visible' : 'hidden';
    lockup.style.opacity = String(T.appear(span(t, from, T.fold)));
  }

  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  /** `bare`: without the pointer, for the check that finds it in the pixels. */
  window.render = async (t, bare = false) => {
    const view = drawApp(t);
    drawClock(t, view);
    drawPointer(t, view);
    if (bare) document.getElementById('pointer').style.display = 'none';
    drawCard(t);
    document.body.dataset.frame = String(t);
    await nextFrame();
    await nextFrame();
    return document.body.dataset.frame;
  };

  async function load(url, scales, base) {
    const img = new Image();
    img.src = url;
    await img.decode();
    const list = [];
    for (const scale of scales) {
      const f = scale / base;
      const bitmap = await createImageBitmap(img, { resizeWidth: Math.round(img.naturalWidth * f), resizeHeight: Math.round(img.naturalHeight * f), resizeQuality: 'high' });
      list.push({ scale, bitmap });
    }
    return list;
  }

  window.setup = async ({ stills, markup }) => {
    T = {
      page: css('--color-bg-page'), edge: css('--color-border-edge'), radius: parseFloat(css('--radius-md')),
      move: bezier('--motion-easing-move'), appear: bezier('--motion-easing-appear'), exit: bezier('--motion-easing-exit'), pop: bezier('--motion-easing-pop'),
      press: ms('--motion-duration-press'), fast: ms('--motion-duration-fast'), base: ms('--motion-duration-base'), fold: ms('--motion-duration-fold'),
      panel: ms('--motion-duration-panel'), spin: ms('--motion-duration-spin'), stagger: ms('--motion-duration-stagger'),
      distance: parseFloat(css('--motion-distance-md')), scalePress: Number(css('--motion-scale-press')), scalePop: Number(css('--motion-scale-pop')),
    };
    revealAt = AT.pull;
    while (revealAt < AT.pull + T.spin && toOut(camera(revealAt)).x0 > WORDS.left - 4) revealAt += 1;
    hoverAt = AT.clock + T.spin;
    while (Math.hypot(pointerAt(hoverAt).x - BUTTON.cx, pointerAt(hoverAt).y - BUTTON.cy) >= 9) hoverAt += 1;
    document.getElementById('clock').innerHTML = markup.clock;
    document.getElementById('pointer').innerHTML = markup.pointer;
    // Inside the stage SVG an icon needs its size as attributes too: 16 px for the clock, 24 px for the pointer.
    for (const [id, side] of [['clock', 16], ['pointer', 24]]) {
      const icon = document.querySelector(`#${id} svg`);
      icon.setAttribute('width', side);
      icon.setAttribute('height', side);
    }
    document.querySelector('#lockup .mark').innerHTML = markup.logo;
    ctx = document.getElementById('app').getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    other = Object.assign(document.createElement('canvas'), { width: OUT, height: OUT });

    // Levels at the exact scale of the two held framings, so their pixels are resampled once.
    const full = [6, 4.243, OUT / ROWS.s, 2.121, 1.5, OUT / WIDE.s];
    const crop = [CROP.scale, CROP.scale / Math.SQRT2];
    const file = (name) => `file://${stills}/media-scheduled-${name}.png`;
    for (const [key, name] of [['before', 'chat-before'], ['chat', 'chat'], ['list', 'list']]) images[key] = await load(file(name), full, 6);
    for (const [key, name] of [['beforeCrop', 'chat-before-tr'], ['chatCrop', 'chat-tr'], ['hoverCrop', 'chat-tr-hover'], ['pressedCrop', 'chat-tr-pressed'], ['listCrop', 'list-tr']]) {
      images[key] = await load(file(name), crop, CROP.scale);
    }
    await Promise.all([css('--font-title-l'), css('--font-wordmark')].map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    // The wordmark sits where the lockup file puts it: baseline at 78 of 120 units below the mark's top.
    const word = document.querySelector('#lockup .wordmark');
    const probe = word.appendChild(Object.assign(document.createElement('span'), { style: 'display:inline-block;width:0;height:0' }));
    const lockup = document.getElementById('lockup');
    lockup.style.display = 'flex';
    const mark = document.querySelector('#lockup .mark').getBoundingClientRect();
    const baseline = probe.getBoundingClientRect().bottom;
    probe.remove();
    word.style.transform = `translateY(${(mark.top + mark.height * 0.65 - baseline) / 6}px)`;
    const rects = Object.fromEntries([1500, 2400, 3900, AT.open + T.base, 4820, 5900].map((t) => [t, camera(t)]));
    return { revealAt, hoverAt, crossfadeEnd: AT.open + T.base, rects, tokens: { fast: T.fast, base: T.base, panel: T.panel, spin: T.spin, press: T.press }, baselineShift: mark.top + mark.height * 0.65 - baseline, fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family) };
  };
})();
