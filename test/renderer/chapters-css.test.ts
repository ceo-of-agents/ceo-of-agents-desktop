// The chapter styles that jsdom cannot show: the sticky headers, the snapping, hover and focus reveal, reduced motion, and no uppercase labels.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../../src/renderer/styles/chapters.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel: string): string => new RegExp(`${sel.replace(/[.[\]()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('chapters.css', () => {
  it('gives each index section a sticky opaque header and snaps rows under it', () => {
    expect(rule('.ch-sec-head')).toMatch(/position:\s*sticky/);
    expect(rule('.ch-sec-head')).toMatch(/background:\s*var\(--bg-raised\)/);
    expect(rule('.ch-scroll')).toMatch(/scroll-snap-type:\s*y mandatory/);
    expect(rule('.ch-scroll')).toMatch(/scroll-padding-top:\s*32px/);
    expect(rule('.ch-row')).toMatch(/scroll-snap-align:\s*start/);
  });
  it('shows Copy and Reply of an old message on hover and on keyboard focus', () => {
    expect(rule('.old-actions')).toMatch(/opacity:\s*0/);
    expect(css).toMatch(/\.msg:hover > \.old-actions,\s*\.old-actions:focus-within\s*\{\s*opacity:\s*1/);
  });
  it('turns the motion off under reduced motion and keeps the tint static', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css)?.[1] ?? '';
    expect(reduced).toMatch(/\.ch-panel[^{]*\{[^}]*animation:\s*none/);
    expect(reduced).toMatch(/\.row-wrap\.flash \.ch-marker\s*\{[^}]*animation:\s*none/);
  });
  it('uses no uppercase labels and no raw colours', () => {
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
