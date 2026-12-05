// HSL <-> hex for the custom colour wheel (pure).
import { normaliseHex } from '../../shared/looks';

/** Hue 0-360, saturation and lightness 0-100. */
export interface Hsl {
  h: number;
  s: number;
  l: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** `#RRGGBB` uppercase. */
export function hslToHex({ h, s, l }: Hsl): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 100) / 100;
  const ll = clamp(l, 0, 100) / 100;
  const k = (n: number) => (n + hh / 30) % 12;
  const a = ss * Math.min(ll, 1 - ll);
  const f = (n: number) => ll - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`.toUpperCase();
}

/** HSL of a `#RGB` or `#RRGGBB`; black for anything else. */
export function hexToHsl(hex: string): Hsl {
  const n = parseInt((normaliseHex(hex) ?? '#000000').slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}

/** Hue and saturation from a point on the wheel: `dx`, `dy` from the centre in px (y down), `radius` of the wheel. Hue 0 is at the top, clockwise. */
export function wheelPoint(dx: number, dy: number, radius: number): { h: number; s: number } {
  const h = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  const s = clamp((Math.hypot(dx, dy) / Math.max(1, radius)) * 100, 0, 100);
  return { h, s };
}

/** Where the handle sits for a hue and saturation: offset from the centre as a fraction of the radius (-1..1). */
export function handleOffset(h: number, s: number): { x: number; y: number } {
  const a = (h * Math.PI) / 180;
  const r = clamp(s, 0, 100) / 100;
  return { x: Math.sin(a) * r, y: -Math.cos(a) * r };
}
