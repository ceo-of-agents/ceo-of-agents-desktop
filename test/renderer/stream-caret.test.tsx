import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../../src/renderer/Markdown';

const html = (text: string, caret = true): string => renderToStaticMarkup(<Markdown text={text} caret={caret} />);
const caret = /<span aria-hidden="true" class="ds-stream__caret stream-caret"><\/span>/;

describe('streaming caret in Markdown', () => {
  it('sits inside the last paragraph, right after the last word', () => {
    expect(html('First.\n\nLast words')).toMatch(/<p>Last words<span [^>]*stream-caret[^>]*><\/span><\/p>/);
    expect(html('First.\n\nLast words').match(/stream-caret/g)).toHaveLength(1);
  });
  it('sits inside the last list item', () => {
    expect(html('- one\n- two')).toMatch(/<li>two<span [^>]*stream-caret/);
  });
  it('is hidden from assistive technology', () => {
    expect(html('Text')).toMatch(caret);
  });
  it('a last block with no inline text (fenced code) gets a paragraph holding the caret', () => {
    expect(html('```\ncode\n```')).toMatch(/<\/div>\s*<p><span [^>]*stream-caret/);
  });
  it('is absent when the text is not streaming', () => {
    expect(html('Text', false)).not.toContain('stream-caret');
  });
});
