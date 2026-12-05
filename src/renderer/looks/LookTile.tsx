import type { RenderIcon } from './icon-render';

const GLYPH: Record<number, number> = { 96: 56, 28: 16, 24: 14, 20: 12 };
const RADIUS: Record<number, number> = { 96: 20, 28: 6, 24: 6, 20: 4 };

/** Glyph px of a tile (about 0.57 of it). */
export const glyphSize = (size: number): number => GLYPH[size] ?? Math.round(size * 0.57);

/** The look at one size, for the modal's previews: a rounded square (department) or a circle (CEO, chief of staff). */
export function LookTile({
  size,
  circle,
  fill,
  glyphColour,
  icon,
  initials,
  pictureUrl,
  renderIcon,
}: {
  size: number;
  circle: boolean;
  fill: string;
  glyphColour: string;
  icon: string | null;
  initials: string;
  pictureUrl: string | null;
  renderIcon: RenderIcon;
}) {
  const radius = circle ? '50%' : `${RADIUS[size] ?? 6}px`;
  return (
    <span className={`look-tile${circle ? ' circle' : ''}`} style={{ width: size, height: size, borderRadius: radius, background: fill, color: glyphColour, fontSize: Math.max(9, Math.round(size * 0.4)) }} aria-hidden="true">
      {pictureUrl ? <img className="look-tile-img" src={pictureUrl} alt="" draggable={false} /> : icon ? renderIcon(icon, glyphSize(size), glyphColour) : initials}
    </span>
  );
}
