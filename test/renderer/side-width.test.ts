// The saved width of the side panel: one per computer, and nothing in storage can make reading or writing it throw.
import { describe, expect, it } from 'vitest';
import { loadSideWidth, saveSideWidth, SIDE_WIDTH_KEY } from '../../src/renderer/side-width';

const memory = (start: Record<string, string> = {}) => {
  const data = new Map(Object.entries(start));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};
const blocked = () => {
  const fail = (): never => {
    throw new Error('blocked');
  };
  return { getItem: fail, setItem: fail, removeItem: fail };
};

describe('side width', () => {
  it('is kept under one key, as whole px', () => {
    const s = memory();
    saveSideWidth(s, 412.6);
    expect(s.data.get('coa.sideWidth')).toBe('413');
    expect(loadSideWidth(s)).toBe(413);
  });
  it('is absent for the default, and null removes it', () => {
    const s = memory({ [SIDE_WIDTH_KEY]: '412' });
    saveSideWidth(s, null);
    expect(s.data.has(SIDE_WIDTH_KEY)).toBe(false);
    expect(loadSideWidth(s)).toBeNull();
  });
  it('ignores what is not a whole number of px', () => {
    for (const raw of ['', 'wide', '-300', '300.5', '3e2', ' 300', '0', 'NaN', '9'.repeat(30)]) expect(loadSideWidth(memory({ [SIDE_WIDTH_KEY]: raw })), raw).toBeNull();
  });
  it('leaves a number out of range to the shell, which brings it inside', () => {
    expect(loadSideWidth(memory({ [SIDE_WIDTH_KEY]: '5000' }))).toBe(5000);
  });
  it('never throws when storage is blocked', () => {
    expect(loadSideWidth(blocked())).toBeNull();
    expect(() => saveSideWidth(blocked(), 300)).not.toThrow();
    expect(() => saveSideWidth(blocked(), null)).not.toThrow();
  });
});
