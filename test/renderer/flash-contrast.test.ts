// The tint a jump leaves on a message row: text stays readable at the peak (WCAG 2 contrast, computed from the token values).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');
// The app tokens alias the design-system tokens, so both files are searched.
const tokens = strip(readFileSync(join(__dirname, '../../src/renderer/styles/tokens.css'), 'utf8')) + strip(readFileSync(join(__dirname, '../../node_modules/@ceo-of-agents/design-system/dist/tokens.css'), 'utf8'));
const thread = strip(readFileSync(join(__dirname, '../../src/renderer/styles/thread.css'), 'utf8'));

type Rgba = [number, number, number, number];
/** The value of a custom property in tokens.css, following `var(--other)` references. */
function token(name: string): string {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(tokens);
  if (!m) throw new Error(`no token ${name}`);
  const v = m[1].trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  return ref ? token(ref[1]) : v;
}
function color(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba;
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  throw new Error(`cannot read ${value}`);
}
const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
const lum = ([r, g, b]: Rgba): number => {
  const f = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgba, b: Rgba): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('the jump tint on a message row', () => {
  // The peak is the first keyframe of row-flash: the tint token over the page background.
  const peakToken = /@keyframes row-flash\s*\{\s*0%\s*\{\s*background:\s*var\((--[\w-]+)\)/.exec(thread)?.[1];
  it('starts from a token and fades to nothing', () => {
    expect(peakToken).toBeDefined();
    expect(thread).toMatch(/@keyframes row-flash\s*\{[^@]*100%\s*\{\s*background:\s*transparent/);
    expect(thread).toMatch(/\.row-wrap\.flash\s*\{[^}]*animation:\s*row-flash var\(--motion-duration-loop\)/);
  });
  const peak = over(color(token(peakToken ?? '--chip-violet')), color(token('--bg')));
  it('keeps --text and --text-2 at 4.5:1 or more on the peak', () => {
    const body = ratio(color(token('--text')), peak);
    const secondary = ratio(color(token('--text-2')), peak);
    expect(body).toBeGreaterThanOrEqual(4.5);
    expect(secondary).toBeGreaterThanOrEqual(4.5);
  });
});
