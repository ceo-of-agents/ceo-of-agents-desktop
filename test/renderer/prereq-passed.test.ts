import { describe, expect, it } from 'vitest';
import { loadPrereqPassed, savePrereqPassed, showGetReady, showPrereqBanner } from '../../src/renderer/prereq-passed';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('prerequisite checks passed once', () => {
  it('is remembered per org', () => {
    const s = memory();
    expect(loadPrereqPassed(s, 'A')).toBe(false);
    savePrereqPassed(s, 'A');
    expect(loadPrereqPassed(s, 'A')).toBe(true);
    expect(loadPrereqPassed(s, 'B')).toBe(false);
  });
  it('a broken storage means never', () => {
    expect(loadPrereqPassed({ getItem: () => { throw new Error('x'); }, setItem: () => undefined }, 'A')).toBe(false);
  });
  it('Get ready only for an org whose checks never passed; a banner otherwise', () => {
    expect(showGetReady(true, false)).toBe(true);
    expect(showGetReady(true, true)).toBe(false);
    expect(showGetReady(false, false)).toBe(false);
    expect(showPrereqBanner(true, true)).toBe(true);
    expect(showPrereqBanner(true, false)).toBe(false);
    expect(showPrereqBanner(false, true)).toBe(false);
  });
});
