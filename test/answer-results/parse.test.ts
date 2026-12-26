import { describe, expect, it } from 'vitest';
import { MAX_RESULT_TEXT, MAX_RESULTS, parseResultHref, resultKind, resultRefs } from '../../src/shared/results';
import { resultPreviewEnabled } from '../../src/main/config';

const srcs = (text: string) => resultRefs(text).map((r) => r.src);

describe('parseResultHref', () => {
  it('takes the path of a result link and nothing else', () => {
    expect(parseResultHref('coa:result/notes/a.md')).toBe('notes/a.md');
    expect(parseResultHref('coa:result//abs/a.md')).toBe('/abs/a.md');
    expect(parseResultHref('coa:result/my%20file.md')).toBe('my%20file.md');
    for (const href of ['coa:result/', 'coa:item/a', 'https://x/coa:result/a', 'COA:RESULT/a', '']) expect(parseResultHref(href), href).toBeNull();
  });
});

describe('resultRefs', () => {
  it('numbers the links in order, with their words', () => {
    expect(resultRefs('Done: [The **plan**](coa:result/plan.md) and [chart](<coa:result/my chart.png> "x").')).toEqual([
      { n: 1, title: 'The plan', src: 'plan.md' },
      { n: 2, title: 'chart', src: 'my chart.png' },
    ]);
  });

  it('does not count code, images or reference-style links', () => {
    expect(srcs('`[a](coa:result/a.md)`\n\n```\n[b](coa:result/b.md)\n```\n\n    [c](coa:result/c.md)\n\n![d](coa:result/d.png)\n\n[e][r]\n\n[r]: coa:result/e.md')).toEqual([]);
  });

  it('takes a path once, also written percent-encoded, and keeps the first words', () => {
    expect(resultRefs('[one](<coa:result/my file.md>) [two](coa:result/my%20file.md) [three](coa:result/100%.md)')).toEqual([
      { n: 1, title: 'one', src: 'my file.md' },
      { n: 2, title: 'three', src: '100%.md' },
    ]);
  });

  it('gives no words to a bare link', () => {
    expect(resultRefs('<coa:result/a.md>')).toEqual([{ n: 1, title: '', src: 'a.md' }]);
  });

  it(`stops at ${MAX_RESULTS}`, () => {
    const text = Array.from({ length: MAX_RESULTS + 3 }, (_, i) => `[${i}](coa:result/${i}.md)`).join(' ');
    expect(resultRefs(text).map((r) => r.n)).toEqual(Array.from({ length: MAX_RESULTS }, (_, i) => i + 1));
  });

  it('reads only the start of a huge answer, up to a blank line', () => {
    const filler = 'word '.repeat(MAX_RESULT_TEXT / 5);
    expect(srcs(`[a](coa:result/a.md)\n\n${filler}\n\n[b](coa:result/b.md)`)).toEqual(['a.md']);
    // A cut never opens up what was code: the block that crosses the limit is dropped whole.
    expect(srcs(`x\n\n\`[c](coa:result/c.md) ${filler}\``)).toEqual([]);
    expect(srcs(`[d](coa:result/d.md) ${filler}`)).toEqual([]);
  });
});

describe('resultKind', () => {
  it('tells the kind by the name', () => {
    const kinds = ['a.md', 'a.MARKDOWN', 'a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp', 'a.svg', 'a.html', 'a.HTM', 'a.pdf', 'a.txt', 'md', 'a.constructor'].map(resultKind);
    expect(kinds).toEqual(['document', 'document', 'picture', 'picture', 'picture', 'picture', 'picture', 'picture', 'page', 'page', 'pdf', 'other', 'other', 'other']);
  });
});

describe('the preview flag', () => {
  it('is off, and the variable turns it on only in an unpackaged run', () => {
    expect(resultPreviewEnabled(false, {})).toBe(false);
    expect(resultPreviewEnabled(false, { COA_RESULT_PREVIEW: '0' })).toBe(false);
    expect(resultPreviewEnabled(false, { COA_RESULT_PREVIEW: '1' })).toBe(true);
    expect(resultPreviewEnabled(true, { COA_RESULT_PREVIEW: '1' })).toBe(false);
  });
});
