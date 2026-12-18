// The chapter styles that jsdom cannot show: hover and focus reveal, reduced motion, no uppercase labels, and nothing left of the old index.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../../src/renderer/styles/chapters.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel: string): string => new RegExp(`${sel.replace(/[.[\]()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('chapters.css', () => {
  it('has no chip, tick or strip styles left', () => {
    for (const sel of ['.ch-chip', '.ch-tick', '.ch-strip']) expect(css, sel).not.toContain(sel);
  });
  it('shows Copy and Reply of an old message on hover and on keyboard focus', () => {
    expect(rule('.old-actions')).toMatch(/opacity:\s*0/);
    expect(css).toMatch(/\.row-wrap:hover > \.old-actions,\s*\.old-actions:focus-within\s*\{\s*opacity:\s*1/);
  });
  it('turns the motion off under reduced motion', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css)?.[1] ?? '';
    expect(reduced).toMatch(/\.old-actions\s*\{[^}]*transition:\s*none/);
  });
  it('leaves the jump tint of a message row to thread.css', () => {
    expect(css).not.toContain('.row-wrap.flash');
  });
  it('uses no uppercase labels and no raw colours', () => {
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
