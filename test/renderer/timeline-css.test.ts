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

describe('the sticky topic line and the jump tint (thread.css)', () => {
  const thread = strip(readFileSync(join(__dirname, '../../src/renderer/styles/thread.css'), 'utf8'));
  const trule = (sel: string): string => new RegExp(`${sel.replace(/[.[\]()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(thread)?.[1] ?? '';
  const lineCss = ['.thread-topic', '.thread-topic-period', '.thread-topic-sep', '.thread-topic-title', '.thread-content.has-topic'].map(trule).join('\n');
  it('draws the line from tokens only, 36 px tall, with no transition', () => {
    expect(trule('.thread-topic')).toMatch(/height:\s*var\(--h-sticky-topic\)/);
    expect(trule('.thread-topic')).toMatch(/background:\s*var\(--bg\)/);
    expect(trule('.thread-topic')).toMatch(/border-bottom:\s*1px solid var\(--line\)/);
    expect(trule('.thread-topic')).toMatch(/font-size:\s*var\(--fs-ui\)/);
    expect(trule('.thread-topic')).toMatch(/gap:\s*var\(--sp-4\)/);
    expect(trule('.thread-topic-period')).toMatch(/color:\s*var\(--text-2\)/);
    expect(trule('.thread-topic-period')).toMatch(/white-space:\s*nowrap/);
    expect(trule('.thread-topic-sep')).toMatch(/color:\s*var\(--connector\)/);
    expect(trule('.thread-topic-title')).toMatch(/color:\s*var\(--text\)/);
    expect(trule('.thread-topic-title')).toMatch(/font-weight:\s*600/);
    expect(trule('.thread-topic-title')).toMatch(/text-overflow:\s*ellipsis/);
    expect(lineCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
    expect(lineCss).not.toMatch(/transition|animation/);
  });
  it('leaves 36 px at the top of the content for the line', () => {
    expect(trule('.thread-content.has-topic')).toMatch(/padding-top:\s*var\(--h-sticky-topic\)/);
  });
  it('tints the row of a message a jump led to, and keeps it static under reduced motion', () => {
    expect(trule('.row-wrap.flash')).toMatch(/animation:\s*row-flash/);
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(thread)?.[1] ?? '';
    expect(reduced).toMatch(/\.row-wrap\.flash\s*\{[^}]*animation:\s*none[^}]*background:\s*var\(--chip-violet\)/);
  });
  it('draws no outline on the row that takes focus after a jump', () => {
    expect(trule('.row-wrap[tabindex]:focus')).toMatch(/outline:\s*none/);
  });
});
