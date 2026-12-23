import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Stylesheet contract for Electron window dragging. `-webkit-app-region` is inherited, so a floating surface placed in
 * the DOM inside a drag area is itself a drag area, and an open one can stop all mouse input to the page.
 * jsdom does not compute the property, so this reads the source CSS. The package tests its own surfaces.
 */
const stylesDir = join(__dirname, '../../src/renderer/styles');

/** The strips that drag the window on purpose. Nothing else may set `drag`. */
const dragStrips = ['.window-drag', '.skills-frame-strip'];
/** Panels that float without `position: fixed`: placed over the content, or inside a full-window layer. */
const floating = ['.popover', '.modal'];
/** Full-window layers: they reset the inherited value and make no region of their own. */
const layers = ['.modal-backdrop', '.settings-view', '.co-view'];
/** Also `initial`: the usage chip's bare wrapper keeps dragging the window around its button, which is no-drag by the `button` rule. */
const passThrough = ['.topbar-solo'];
const initialSurfaces = [...layers, ...passThrough];

interface Rule {
  file: string;
  selector: string;
  body: string;
}

const rules: Rule[] = readdirSync(stylesDir)
  .filter((file) => file.endsWith('.css'))
  .flatMap((file) => {
    const css = readFileSync(join(stylesDir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((match) =>
      (match[1] ?? '').split(',').map((selector) => ({ file, selector: selector.trim().replace(/\s+/g, ' '), body: match[2] ?? '' })),
    );
  });

const appRegion = (body: string) => /-webkit-app-region:\s*([a-z-]+)/.exec(body)?.[1];
/** The first class of the last compound selector (the element the rule styles), or the whole selector without one. */
const subject = (selector: string) => /^\.[\w-]+/.exec(selector.split(/[\s>+~]+/).pop() ?? '')?.[0] ?? selector;
const own = (selector: string) => rules.filter((r) => r.selector === selector).flatMap((r) => appRegion(r.body) ?? []);
const where = (selector: string) => `${selector} (${rules.find((r) => subject(r.selector) === selector)?.file ?? 'no rule'})`;

const fixed = rules.filter((r) => /position:\s*fixed/.test(r.body)).map((r) => subject(r.selector));
const surfaces = [...new Set([...fixed, ...floating, ...initialSurfaces])].filter((name) => !dragStrips.includes(name));

describe('floating surfaces never inherit a window drag area (stylesheet contract)', () => {
  it('every `position: fixed` or floating class sets its own app-region', () => {
    expect(surfaces.filter((name) => own(name).length === 0).map(where)).toEqual([]);
  });

  it('small surfaces are no-drag, full-window layers and pass-through wrappers reset to initial', () => {
    for (const name of surfaces) {
      // `none` computes to `no-drag` in Chromium, so it would cut the window's drag strip under a full-window layer.
      for (const value of own(name)) expect(value, where(name)).toBe(initialSurfaces.includes(name) ? 'initial' : 'no-drag');
    }
  });

  it('only the deliberate drag strips set drag, so nothing floating or under it does', () => {
    const offending = rules.filter((r) => appRegion(r.body) === 'drag' && !dragStrips.includes(r.selector));
    expect(offending.map((r) => `${r.selector} (${r.file})`)).toEqual([]);
  });
});
