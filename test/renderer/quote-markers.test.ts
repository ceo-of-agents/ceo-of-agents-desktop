import { describe, expect, it } from 'vitest';
import { copyTextWithQuotes, placeQuotes, splitQuoteMarkers } from '../../src/renderer/quote-markers';
import type { AnsweredMessage } from '../../src/renderer/thread-logic';

const q = (id: string, line: string, n: number): AnsweredMessage => ({ id, n, line, full: `${line} (full)` });
const quotes = [q('u1', 'Plan the launch', 1), q('u2', 'Check the budget', 2)];

describe('splitQuoteMarkers', () => {
  it('finds no sections without a marker', () => {
    expect(splitQuoteMarkers('Just text.\n\nMore.')).toEqual({ lead: 'Just text.\n\nMore.', sections: [] });
  });

  it('splits a lead and sections, keeping the text after the marker on its line', () => {
    const r = splitQuoteMarkers('Intro line.\n[the plan](coa:quote/1) Here is the plan.\nSecond line.\n\n[the budget](coa:quote/2)\nBudget is fine.');
    expect(r.lead).toBe('Intro line.');
    expect(r.sections).toEqual([
      { n: 1, label: 'the plan', text: 'Here is the plan.\nSecond line.' },
      { n: 2, label: 'the budget', text: 'Budget is fine.' },
    ]);
  });

  it('allows up to 3 leading spaces', () => {
    expect(splitQuoteMarkers('   [a](coa:quote/1) x').sections).toHaveLength(1);
    expect(splitQuoteMarkers('    [a](coa:quote/1) x').sections).toHaveLength(0);
  });

  it('ignores a marker inside a fenced code block', () => {
    expect(splitQuoteMarkers('```\n[a](coa:quote/1)\n```').sections).toHaveLength(0);
    expect(splitQuoteMarkers('~~~~\n[a](coa:quote/1)\n~~~\n[b](coa:quote/2)\n~~~~\nafter').sections).toHaveLength(0);
    const r = splitQuoteMarkers('```\ncode\n```\n[a](coa:quote/1) ok');
    expect(r.sections).toEqual([{ n: 1, label: 'a', text: 'ok' }]);
  });

  it('ignores a link in the middle of a line', () => {
    expect(splitQuoteMarkers('See [a](coa:quote/1) here.').sections).toHaveLength(0);
  });

  it('rejects a number out of range or with a leading zero, and a bad label', () => {
    for (const bad of ['[a](coa:quote/0)', '[a](coa:quote/01)', '[a](coa:quote/100)', '[](coa:quote/1)', `[${'x'.repeat(161)}](coa:quote/1)`, '[a [b]](coa:quote/1)']) {
      expect(splitQuoteMarkers(bad).sections).toHaveLength(0);
    }
    expect(splitQuoteMarkers('[a](coa:quote/99)').sections[0].n).toBe(99);
    expect(splitQuoteMarkers(`[${'x'.repeat(160)}](coa:quote/9)`).sections).toHaveLength(1);
  });
});

describe('placeQuotes', () => {
  it('resolves a known n and removes it from the top', () => {
    const r = placeQuotes(splitQuoteMarkers('[x](coa:quote/2) B'), quotes);
    expect(r.sections[0].quote).toBe(quotes[1]);
    expect(r.top).toEqual([quotes[0]]);
  });

  it('keeps an unknown n as a labelled section and the top as it is', () => {
    const r = placeQuotes(splitQuoteMarkers('[ghost](coa:quote/5) B'), quotes);
    expect(r.sections[0]).toEqual({ quote: null, label: 'ghost', text: 'B' });
    expect(r.top).toEqual(quotes);
  });

  it('treats a repeated n as unknown the second time', () => {
    const r = placeQuotes(splitQuoteMarkers('[a](coa:quote/1) A\n[b](coa:quote/1) B'), quotes);
    expect(r.sections.map((s) => s.quote)).toEqual([quotes[0], null]);
    expect(r.top).toEqual([quotes[1]]);
  });

  it('resolves by the quote\'s n when a handoff took a number', () => {
    const gap = [{ ...quotes[0], n: 1 }, { ...quotes[1], n: 3 }];
    const r = placeQuotes(splitQuoteMarkers('[b](coa:quote/3) B\n[h](coa:quote/2) H'), gap);
    expect(r.sections[0].quote).toBe(gap[1]);
    expect(r.sections[1]).toEqual({ quote: null, label: 'h', text: 'H' });
    expect(r.top).toEqual([gap[0]]);
  });

  it('gives only labelled sections without quotes', () => {
    const r = placeQuotes(splitQuoteMarkers('[a](coa:quote/1) A'), undefined);
    expect(r.sections[0].quote).toBeNull();
    expect(r.top).toEqual([]);
  });
});

describe('copyTextWithQuotes', () => {
  it('returns text without markers unchanged', () => {
    expect(copyTextWithQuotes('Hello', quotes)).toBe('Hello');
  });

  it('turns each marker into a quote line, using the label when no quote matches', () => {
    expect(copyTextWithQuotes('Intro\n[x](coa:quote/1) One.\n[ghost](coa:quote/7)\nTwo.', quotes)).toBe('Intro\n\n> Plan the launch\n\nOne.\n\n> ghost\n\nTwo.');
  });
});

describe('splitQuoteMarkers decorated markers', () => {
  it.each([
    ['bullet -', '- [a](coa:quote/1) A'],
    ['bullet *', '* [a](coa:quote/1) A'],
    ['bullet +', '+ [a](coa:quote/1) A'],
    ['ordered 1.', '1. [a](coa:quote/1) A'],
    ['ordered 1)', '2) [a](coa:quote/1) A'],
    ['heading', '### [a](coa:quote/1) A'],
    ['bold **', '**[a](coa:quote/1)** A'],
    ['bold __', '__[a](coa:quote/1)__ A'],
    ['italic *', '*[a](coa:quote/1)* A'],
    ['italic _', '_[a](coa:quote/1)_ A'],
    ['bullet and bold', '- **[a](coa:quote/1)** A'],
  ])('accepts %s', (_name, line) => {
    const r = splitQuoteMarkers(`intro\n${line}`);
    expect(r.lead).toBe('intro');
    expect(r.sections).toEqual([{ n: 1, label: 'a', text: 'A' }]);
  });

  it('leaves no closing wrapper in the section text', () => {
    expect(splitQuoteMarkers('**[a](coa:quote/1)**\nBody').sections[0].text).toBe('Body');
  });

  it('keeps a mid-line link inside a list item as plain text', () => {
    expect(splitQuoteMarkers('- see [x](coa:quote/1)').sections).toHaveLength(0);
  });

  it('still refuses a decorated marker in code or past 3 spaces of indent', () => {
    expect(splitQuoteMarkers('```\n- [a](coa:quote/1)\n```').sections).toHaveLength(0);
    expect(splitQuoteMarkers('    - [a](coa:quote/1)').sections).toHaveLength(0);
  });
});
