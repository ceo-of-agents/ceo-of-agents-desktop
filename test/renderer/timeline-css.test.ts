// The timeline styles that jsdom cannot show: tokens only, no uppercase, no violet, the widths from the tokens, motion off under reduced motion.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');
const css = strip(readFileSync(join(__dirname, '../../src/renderer/styles/timeline.css'), 'utf8'));
const tokens = strip(readFileSync(join(__dirname, '../../src/renderer/styles/tokens.css'), 'utf8'));
const rule = (sel: string): string => new RegExp(`${sel.replace(/[.[\]()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('timeline.css', () => {
  it('uses no raw colours, no uppercase labels and no violet', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?)\(/);
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
    expect(css).not.toMatch(/violet/i);
  });
  it('takes the widths from the tokens', () => {
    expect(rule('.tl-dock')).toMatch(/width:\s*var\(--w-timeline-rail\)/);
    expect(rule(".tl-dock[data-mode='docked'][data-open='true']")).toMatch(/width:\s*var\(--w-timeline-panel\)/);
    expect(rule('.tl-panel')).toMatch(/width:\s*var\(--w-timeline-panel\)/);
  });
  it('marks matches with the teal chip and styles the tooltip from the tokens', () => {
    expect(rule('.tl-hit mark')).toMatch(/background:\s*var\(--chip-teal\)/);
    expect(rule('.tl-hit mark')).toMatch(/color:\s*var\(--text\)/);
    expect(rule('.tl-tip')).toMatch(/position:\s*fixed/);
    expect(rule('.tl-tip')).toMatch(/background:\s*var\(--bg-raised\)/);
    expect(rule('.tl-tip')).toMatch(/box-shadow:\s*var\(--shadow-pop\)/);
    expect(rule('.tl-search')).toMatch(/background:\s*var\(--bg\)/);
    expect(rule('.tl-search:focus-within')).toMatch(/outline:\s*var\(--focus-ring\)/);
  });
  it('turns the transitions and the tint animation off under reduced motion', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css)?.[1] ?? '';
    expect(reduced).toMatch(/transition:\s*none/);
    expect(reduced).toMatch(/animation:\s*none/);
    expect(reduced).toMatch(/background:\s*var\(--bg-hover\)/);
  });
});

describe('tokens.css', () => {
  it('defines the timeline tokens', () => {
    expect(tokens).toMatch(/--w-timeline-rail:\s*56px;/);
    expect(tokens).toMatch(/--w-timeline-panel:\s*360px;/);
    expect(tokens).toMatch(/--w-chat-min:\s*560px;/);
    expect(tokens).toMatch(/--h-sticky-topic:\s*36px;/);
  });
});
