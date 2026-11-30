import { describe, expect, it } from 'vitest';
import { findItemCodes, ITEM_CODE_ELEMENT, remarkItemCodes, resolveItemCode } from '../../src/renderer/item-codes';
import type { WaitingItem } from '../../src/shared/types';

const codes = (text: string, prefix = 'ACME') => findItemCodes(text, prefix).map((m) => m.code);
const item = (code: string): WaitingItem => ({ code, kind: 'A', urgency: null, text: 't', since: null, escalate: false, action: 'ok' });

describe('findItemCodes', () => {
  it('finds A, D and T codes with their positions', () => {
    const text = 'See ACME-A12, ACME-D3 and ACME-T4.';
    expect(codes(text)).toEqual(['ACME-A12', 'ACME-D3', 'ACME-T4']);
    const [first] = findItemCodes(text, 'ACME');
    expect(text.slice(first.start, first.end)).toBe('ACME-A12');
  });
  it('finds codes in lists and tables', () => {
    expect(codes('- ACME-A1 is waiting\n- ACME-D2 too')).toEqual(['ACME-A1', 'ACME-D2']);
    expect(codes('| code | what |\n|---|---|\n| ACME-A5 | x |')).toEqual(['ACME-A5']);
  });
  it('ignores the prefix of another org, other letters, lower case and a glued word', () => {
    expect(codes('OTHER-A1 and ACME-X1 and acme-A1')).toEqual([]);
    expect(codes('ACME-A12x ACME-A ACME-A1_ XACME-A1 ACME-ACME-A1 1ACME-A1')).toEqual([]);
  });
  it('does not take a code followed by a hyphen and more characters, but keeps normal endings', () => {
    expect(codes('XYZ-A1-2', 'XYZ')).toEqual([]);
    expect(codes('XYZ-A1-b', 'XYZ')).toEqual([]);
    expect(codes('XYZ-A1, XYZ-A2. (XYZ-A3) XYZ-A4: XYZ-A5 - ok XYZ-A6-', 'XYZ')).toEqual(['XYZ-A1', 'XYZ-A2', 'XYZ-A3', 'XYZ-A4', 'XYZ-A5', 'XYZ-A6']);
    expect(codes('end XYZ-D7', 'XYZ')).toEqual(['XYZ-D7']);
  });
  it('matches next to punctuation', () => {
    expect(codes('In lista restano XYZ-A1 (foo) e XYZ-A51.', 'XYZ')).toEqual(['XYZ-A1', 'XYZ-A51']);
    for (const s of ['XYZ-A1(', 'XYZ-A1)', 'XYZ-A1;', 'XYZ-A1!', 'XYZ-A1?']) expect(codes(s, 'XYZ')).toEqual(['XYZ-A1']);
  });
  it('takes the prefix literally', () => {
    expect(codes('A.B-A1 and AXB-A1', 'A.B')).toEqual(['A.B-A1']);
    expect(codes('ACME-A1', '')).toEqual([]);
  });
});

describe('remarkItemCodes', () => {
  type N = { type: string; value?: string; children?: N[]; data?: { hName?: string; hProperties?: Record<string, string> } };
  const run = (inner: N, wrap?: string) => {
    const para: N = { type: 'paragraph', children: [{ type: 'text', value: 'Left ' }, inner, { type: 'text', value: '.' }] };
    const tree: N = { type: 'root', children: [wrap ? { type: 'paragraph', children: [{ type: wrap, children: [inner] }] } : para] };
    remarkItemCodes({ prefix: 'ACME' })(tree);
    return tree;
  };
  const kids = (t: N) => t.children![0].children!;
  it('turns an inline code that is exactly one code into an item-code node', () => {
    const k = kids(run({ type: 'inlineCode', value: 'ACME-A1' }));
    expect(k[1]).toEqual({ type: 'text', value: 'ACME-A1', data: { hName: ITEM_CODE_ELEMENT, hProperties: { code: 'ACME-A1' } } });
  });
  it('trims the inline code value', () => {
    const k = kids(run({ type: 'inlineCode', value: ' ACME-A1 ' }));
    expect(k[1].data?.hProperties?.code).toBe('ACME-A1');
    expect(k[1].value).toBe('ACME-A1');
  });
  it.each(['ACME-A1 and more', 'see ACME-A1', 'OTHER-A1', 'ACME-A1-2', 'ACME-A1x'])('leaves inline code %j unchanged', (v) => {
    const k = kids(run({ type: 'inlineCode', value: v }));
    expect(k[1]).toEqual({ type: 'inlineCode', value: v });
  });
  it('leaves a fenced code node unchanged', () => {
    const tree: N = { type: 'root', children: [{ type: 'code', value: 'ACME-A1' }] };
    remarkItemCodes({ prefix: 'ACME' })(tree);
    expect(tree.children![0]).toEqual({ type: 'code', value: 'ACME-A1' });
  });
  it('leaves inline code inside a link unchanged', () => {
    const tree = run({ type: 'inlineCode', value: 'ACME-A1' }, 'link');
    expect(tree.children![0].children![0].children![0]).toEqual({ type: 'inlineCode', value: 'ACME-A1' });
  });
});

describe('resolveItemCode', () => {
  it('returns the item or missing', () => {
    const a = item('ACME-A1');
    expect(resolveItemCode('ACME-A1', [a])).toEqual({ kind: 'item', item: a });
    expect(resolveItemCode('ACME-A2', [a])).toEqual({ kind: 'missing', code: 'ACME-A2' });
  });
});
