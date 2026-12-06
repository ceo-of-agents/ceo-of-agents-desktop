import { describe, expect, it } from 'vitest';
import { hasMoreBelow } from '../../src/renderer/rail-scroll';

describe('hasMoreBelow (the org rail fade)', () => {
  it('is false when the list fits', () => {
    expect(hasMoreBelow(0, 400, 400)).toBe(false);
    expect(hasMoreBelow(0, 400, 300)).toBe(false);
  });
  it('is true at the top of an overflowing list', () => {
    expect(hasMoreBelow(0, 400, 1000)).toBe(true);
  });
  it('is true in the middle', () => {
    expect(hasMoreBelow(300, 400, 1000)).toBe(true);
  });
  it('is false at the end, with 1 px of rounding tolerated', () => {
    expect(hasMoreBelow(600, 400, 1000)).toBe(false);
    expect(hasMoreBelow(599, 400, 1000)).toBe(false);
    expect(hasMoreBelow(598, 400, 1000)).toBe(true);
    expect(hasMoreBelow(599.5, 400, 1000)).toBe(false);
  });
});
