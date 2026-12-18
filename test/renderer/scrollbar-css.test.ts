import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../../src/renderer');
const stylesDir = join(root, 'styles');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const base = read(join(stylesDir, 'base.css'));
const tokens = read(join(stylesDir, 'tokens.css'));
const thread = read(join(stylesDir, 'thread.css'));

describe('app-drawn scrollbars', () => {
  it('base.css draws the scrollbar and thumb with the token colour', () => {
    expect(base).toMatch(/::-webkit-scrollbar\s*\{[^}]*width:\s*10px/);
    expect(base).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*background-color:\s*var\(--scrollbar-thumb\)/);
    expect(base).toMatch(/::-webkit-scrollbar-thumb:hover\s*\{[^}]*var\(--scrollbar-thumb-hover\)/);
  });
  it('tokens.css defines both thumb tokens', () => {
    expect(tokens).toMatch(/--scrollbar-thumb:\s*var\(--color-scrollbar-thumb\)/);
    expect(tokens).toMatch(/--scrollbar-thumb-hover:\s*var\(--color-scrollbar-thumb-hover\)/);
  });
  it('no stylesheet sets scrollbar-width or scrollbar-color (they turn the custom scrollbars off)', () => {
    for (const f of readdirSync(stylesDir).filter((n) => n.endsWith('.css'))) {
      expect(read(join(stylesDir, f)), f).not.toMatch(/scrollbar-(width|color)\s*:/);
    }
  });
  it('styles.css imports base.css', () => {
    expect(read(join(root, 'styles.css'))).toMatch(/@import\s+'\.\/styles\/base\.css'/);
  });
  it('the chat scroller .thread-body still scrolls with overflow-y: auto', () => {
    expect(thread).toMatch(/\.thread-body\s*\{[^}]*overflow-y:\s*auto/);
  });
});
