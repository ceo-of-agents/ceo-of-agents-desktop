import { describe, expect, it } from 'vitest';
import { tokens } from '@ceo-of-agents/design-system/tokens';
import { BACKING_DARK, BACKING_LIGHT, pictureBacking } from '../../src/shared/picture-backing';

/** A 10 x 10 sample: `count` pixels of one colour, the rest of another. */
function sample(rest: number[], count = 0, pixel: number[] = []) {
  const rgba = new Uint8Array(400);
  for (let i = 0; i < 100; i++) rgba.set(i < count ? pixel : rest, i * 4);
  return { width: 10, height: 10, rgba };
}
const CLEAR = [0, 0, 0, 0];

describe('pictureBacking', () => {
  it('is null for an opaque picture, also with 1% see-through', () => {
    expect(pictureBacking(sample([10, 10, 10, 255]))).toBeNull();
    expect(pictureBacking(sample([10, 10, 10, 250]))).toBeNull();
    expect(pictureBacking(sample([10, 10, 10, 255], 1, CLEAR))).toBeNull();
    expect(pictureBacking(sample([10, 10, 10, 255], 2, CLEAR))).not.toBeNull();
  });

  it('puts a dark drawing on light and a light one on dark', () => {
    expect(pictureBacking(sample(CLEAR, 30, [0, 0, 0, 255]))).toBe('light');
    expect(pictureBacking(sample(CLEAR, 30, [255, 255, 255, 255]))).toBe('dark');
  });

  it('takes dark on a tie, also for a picture with nothing visible', () => {
    expect(pictureBacking(sample(CLEAR))).toBe('dark');
    expect(pictureBacking(sample(CLEAR, 30, [0, 0, 0, 3]))).toBe('dark');
  });
});

describe('the two backings', () => {
  it('are the design system’s colours', () => {
    expect(BACKING_DARK).toBe(tokens.color.picture['backing-dark'].value);
    expect(BACKING_LIGHT).toBe(tokens.color.picture['backing-light'].value);
  });
});
