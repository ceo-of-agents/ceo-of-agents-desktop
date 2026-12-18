// The timeline and topic-line styles that jsdom cannot show: tokens only, no violet in the timeline, the jump tint of the chat and the room for the topic line.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');
const css = strip(readFileSync(join(__dirname, '../../src/renderer/styles/timeline.css'), 'utf8'));

describe('timeline.css', () => {
  it('uses no raw colours, no uppercase labels and no violet', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?)\(/);
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
    expect(css).not.toMatch(/violet/i);
  });
  it('keeps no styles of its own for the rail, the panel or the rows: they are the design system', () => {
    expect(css).not.toMatch(/\.tl-(rail|panel|fold|item|topic|hit|search|tip)\b/);
  });
});

describe('the topic line and the jump tint (thread.css)', () => {
  const thread = strip(readFileSync(join(__dirname, '../../src/renderer/styles/thread.css'), 'utf8'));
  const trule = (sel: string): string => new RegExp(`${sel.replace(/[.[\]()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(thread)?.[1] ?? '';
  it('leaves room at the top of the content for the line, with no transition', () => {
    expect(trule('.thread-content.has-topic')).toMatch(/padding-top:\s*var\(--size-topicline\)/);
    expect(trule('.thread-topic')).not.toMatch(/transition|animation/);
    expect(trule('.thread-topic')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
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
