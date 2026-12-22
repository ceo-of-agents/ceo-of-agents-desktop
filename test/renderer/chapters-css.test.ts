// The chapter styles that jsdom cannot show: no uppercase labels, and nothing left of the old index.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../../src/renderer/styles/chapters.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('chapters.css', () => {
  it('has no chip, tick or strip styles left', () => {
    for (const sel of ['.ch-chip', '.ch-tick', '.ch-strip']) expect(css, sel).not.toContain(sel);
  });
  it('leaves the jump tint of a message row to thread.css', () => {
    expect(css).not.toContain('.row-wrap.flash');
  });
  it('uses no uppercase labels and no raw colours', () => {
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
