// What a transparent picture is drawn on (#272). Pure.

/** The two backings, equal to the design system's `color.picture.backing-dark` and `color.picture.backing-light`. */
export const BACKING_DARK = '#0E121A';
export const BACKING_LIGHT = '#EDF0F5';
/** A pixel is see-through when its alpha (0 to 255) is under this. */
export const SEE_THROUGH_ALPHA = 250;
/** A picture is transparent when more than this share of its pixels is see-through. */
export const TRANSPARENT_SHARE = 0.01;
/** The contrast a pixel needs against a backing to count for it. */
export const BACKING_CONTRAST = 3;

export interface PictureSample {
  width: number;
  height: number;
  /** 4 bytes per pixel, not premultiplied. */
  rgba: Uint8Array;
}

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

const linear = (v: number): number => (v <= 10.31475 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (r: number, g: number, b: number): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Null for an opaque picture, else the backing on which more of its visible pixels reach the contrast (a tie is dark). */
export function pictureBacking({ width, height, rgba }: PictureSample): 'dark' | 'light' | null {
  const pixels = Math.min(width * height, Math.floor(rgba.length / 4));
  const backings = [rgb(BACKING_DARK), rgb(BACKING_LIGHT)].map((c) => ({ c, lum: luminance(...c), count: 0 }));
  let seeThrough = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    const alpha = rgba[i + 3];
    if (alpha < SEE_THROUGH_ALPHA) seeThrough++;
    if (alpha === 0) continue;
    const a = alpha / 255;
    for (const b of backings) {
      const mix = (channel: number) => rgba[i + channel] * a + b.c[channel] * (1 - a);
      if (contrast(luminance(mix(0), mix(1), mix(2)), b.lum) >= BACKING_CONTRAST) b.count++;
    }
  }
  if (seeThrough <= pixels * TRANSPARENT_SHARE) return null;
  return backings[1].count > backings[0].count ? 'light' : 'dark';
}
