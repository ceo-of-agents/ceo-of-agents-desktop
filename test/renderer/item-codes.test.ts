import { describe, expect, it } from 'vitest';
import { findItemCodes, resolveItemCode } from '../../src/renderer/item-codes';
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
  it('takes the prefix literally', () => {
    expect(codes('A.B-A1 and AXB-A1', 'A.B')).toEqual(['A.B-A1']);
    expect(codes('ACME-A1', '')).toEqual([]);
  });
});

describe('resolveItemCode', () => {
  it('returns the item or missing', () => {
    const a = item('ACME-A1');
    expect(resolveItemCode('ACME-A1', [a])).toEqual({ kind: 'item', item: a });
    expect(resolveItemCode('ACME-A2', [a])).toEqual({ kind: 'missing', code: 'ACME-A2' });
  });
});
