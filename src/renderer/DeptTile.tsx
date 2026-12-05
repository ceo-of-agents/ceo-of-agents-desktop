import type { ResolvedLook } from '../shared/looks';
import { DEPARTMENT_ICON_COMPONENTS } from './icons';
import { initials } from './logic';

/**
 * A department's tile: its icon (or its initials) in the glyph colour on the look's fill (`company/looks.yaml`, resolved in
 * main). The same tile in the chart (28 px) and in the side panel (24 px). With no look the tile is neutral with initials.
 * A picture look is drawn as its icon or initials for now.
 */
export function DeptTile({ name, look, size }: { name: string; look: ResolvedLook | null | undefined; size: 'chart' | 'panel' }) {
  const Icon = look?.icon ? DEPARTMENT_ICON_COMPONENTS[look.icon] : undefined;
  return (
    <span className={`dept-tile ${size}`} style={look ? { background: look.fill, color: look.glyphColour } : undefined} aria-hidden="true">
      {Icon ? <Icon /> : initials(name)}
    </span>
  );
}
