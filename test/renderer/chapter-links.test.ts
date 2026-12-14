import { describe, expect, it } from 'vitest';
import { coaUrlTransform, parseCoaHref } from '../../src/renderer/item-codes';

describe('chapter links', () => {
  it('accepts only the exact coa:chapter/<slug> form, with or without an org prefix', () => {
    expect(parseCoaHref('coa:chapter/launch-plan', 'ACME')).toEqual({ kind: 'chapter', slug: 'launch-plan' });
    expect(parseCoaHref('coa:chapter/launch-plan', '')).toEqual({ kind: 'chapter', slug: 'launch-plan' });
    for (const bad of ['coa:chapter/', 'coa:chapter/Launch', 'coa:chapter/-a', 'coa:chapter/a-', 'coa:chapter/a/b', 'coa:chapter/a?x=1', 'coa:chapter/a#x', ' coa:chapter/a', 'COA:chapter/a', 'coa:chapters/a', `coa:chapter/${'a'.repeat(61)}`, 'javascript:coa:chapter/a']) {
      expect(parseCoaHref(bad, 'ACME'), bad).toBeNull();
    }
  });
  it('keeps a valid chapter href through the url transform and drops the others', () => {
    const tr = coaUrlTransform('');
    expect(tr('coa:chapter/launch-plan', 'href')).toBe('coa:chapter/launch-plan');
    expect(tr('coa:chapter/Bad Slug', 'href')).toBe('');
    expect(tr('coa:chapter/launch-plan', 'src')).toBe('');
  });
});
