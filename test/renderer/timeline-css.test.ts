// The timeline styles that jsdom cannot show: tokens only, no uppercase, no violet, the widths from the tokens, motion off under reduced motion.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOUND_MS } from '../../src/renderer/Timeline';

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
    expect(tokens).toMatch(/--w-timeline-rail:\s*var\(--size-timeline-rail\);/);
    expect(tokens).toMatch(/--w-timeline-panel:\s*var\(--size-timeline-panel\);/);
    expect(tokens).toMatch(/--w-chat-min:\s*var\(--size-chat-min\);/);
    expect(tokens).toMatch(/--h-sticky-topic:\s*var\(--size-topicline\);/);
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

describe('reduced motion', () => {
  const reducedOf = (text: string): string => /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(text)?.[1] ?? '';
  const reduced = reducedOf(css);
  const block = (sel: string): string => new RegExp(`${sel.replace(/[.[\]()']/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(reduced)?.[1] ?? '';
  const selectorsOf = (text: string): string[] => Array.from(text.matchAll(/([^{}]+)\{[^}]*\}/g), (m) => m[1]).flatMap((s) => s.split(',').map((x) => x.trim()));
  it('switches off the fold, the chevron, the dock width and the panel and column fades', () => {
    const transitionSelectors = selectorsOf(reduced.replace(/[^{}]*\{[^}]*animation[^}]*\}/g, ''));
    for (const sel of ['.tl-dock', ".tl-dock[data-mode='docked']:not([data-instant='true'])", '.tl-dock[data-open] .tl-rail', '.tl-dock[data-open] .tl-panel', '.tl-fold', '.tl-fold[data-open]', '.tl-chev']) {
      expect(transitionSelectors).toContain(sel);
    }
    expect(reduced).toMatch(/\{\s*transition:\s*none;\s*\}/);
  });
  it('has no transition left that the reduced block does not cover', () => {
    const outside = css.replace(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\}\s*$/, '');
    const animated = Array.from(outside.matchAll(/([^{}]+)\{[^}]*\btransition:\s*(?!none)[^}]*\}/g), (m) => m[1].trim());
    // Each animated element has a rule in the reduced block that targets the same class.
    for (const sel of animated) {
      const cls = /\.tl-[a-z-]+/.exec(sel.split(',')[0].split(' ').pop() ?? '')?.[0];
      expect(cls && reduced.includes(cls), sel).toBe(true);
    }
  });
  it('makes the found tint static and removes it after the same time as the fade took', () => {
    expect(block(".tl-item[data-found='true'] > .tl-topic")).toMatch(/animation:\s*none/);
    expect(block(".tl-item[data-found='true'] > .tl-topic")).toMatch(/background:\s*var\(--bg-hover\)/);
    expect(rule(".tl-item[data-found='true'] > .tl-topic")).toMatch(/animation:\s*tl-found 1\.4s/);
    expect(FOUND_MS).toBe(1400);
  });
  it('makes the jump tint of the chat static and uses no smooth scrolling in the timeline', () => {
    const thread = strip(readFileSync(join(__dirname, '../../src/renderer/styles/thread.css'), 'utf8'));
    expect(thread).toMatch(/\.row-wrap\.flash\s*\{[^}]*animation:\s*row-flash 1\.8s/);
    expect(thread.slice(thread.indexOf('.row-wrap.flash', thread.indexOf('prefers-reduced-motion')))).toMatch(/\.row-wrap\.flash\s*\{\s*animation:\s*none;\s*background:\s*var\(--chip-violet\)/);
    expect(css).not.toMatch(/scroll-behavior:\s*smooth/);
  });
});
