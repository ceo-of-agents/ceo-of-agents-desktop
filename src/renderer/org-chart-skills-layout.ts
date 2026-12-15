// The skills layer of the org chart (spec 11.2 and 11.3), as one pure function: where each skill pill goes (a band under the
// lowest department row, the chief of staff's own skills in a short block right of its node), how they fold when there are many,
// and the dashed links from each pill up to a shared bus and then to every role that uses it. The component only draws what this
// returns. All numbers are px, relative to the top-left of the chart, like `layoutChart`.
import { COS_SKILLS_GAP, GAP, NODE_H, NODE_W, type ChartLayout } from './org-chart-layout';

/** Pill height (the hit area is taller, see the CSS). */
export const PILL_H = 24;
export const PILL_MAX_W = 168;
export const PILL_MIN_W = 40;
/** Between two pills of a row. */
export const PILL_GAP = 8;
/** Between two band rows. */
export const BAND_ROW_GAP = 12;
/** The band starts this far under the lowest node row (its count labels and chips included). */
export const BAND_GAP = 32;
/** The shared bus runs this far above the band. */
export const BUS_ABOVE_BAND = 16;
/** Density limits (spec 11.3). */
export const MAX_BAND_ROWS = 3;
export const MAX_PILLS = 24;
/** A role with more than this many skills of its own shows `OWN_SHOWN` of them and a "+N" pill. */
export const MAX_OWN_SKILLS = 5;
export const OWN_SHOWN = 4;
/** The chief of staff's own skills block: at most this wide, rows 8 px apart. */
export const COS_BLOCK_MAX_W = 360;
export const COS_ROW_GAP = 8;
/** Clearance kept between a link and a pill beside it. */
const LANE_CLEAR = 4;
/** How far right of a node the link in the gutter runs (the gutter between columns is 16 px). */
const GUTTER_X = GAP / 2;

const PILL_CHAR_W = 6.4;
const PILL_PAD_W = 18;
const MARKER_W = 16;
/** The chief of staff badge: a 16 px circle (the same on a pill and in the legend), its icon, and the 4 px gap before it. */
export const BADGE_SIZE = 16;
export const BADGE_ICON = 10;
export const BADGE_W = BADGE_SIZE + 4;

/** Estimated pill width: border and padding, markers (12 px and 4 px gap), text (12 px sans, estimated per character) and the chief of staff badge. */
export function pillWidth(text: string, markers: number, badge: boolean): number {
  return Math.min(PILL_MAX_W, Math.max(PILL_MIN_W, Math.ceil(PILL_PAD_W + markers * MARKER_W + text.length * PILL_CHAR_W + (badge ? BADGE_W : 0))));
}

export interface SkillPillInput {
  /** The skill's reference (`org/<name>`, `plugin/<plugin>/<name>`), unique. */
  id: string;
  /** The visible text with the plugin prefix, for the width estimate. */
  text: string;
  /** Role ids that use it: `cos` and department ids. */
  roles: string[];
  /** How many markers are drawn left of the name. */
  markerCount: number;
}

export type PillKind = 'skill' | 'plus' | 'more';

export interface PlacedPill {
  id: string;
  kind: PillKind;
  /** `skill`: the roles using it. `plus`: the role it belongs to. `more`: none. */
  roles: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0 is the first band row. The chief of staff's own block has its own rows (`zone`). */
  row: number;
  zone: 'band' | 'cos';
  /** Used by the chief of staff and by departments: a 12 px avatar badge at the right end. */
  badge: boolean;
  /** `plus`: the number of skills it stands for. `more`: the number folded. */
  count: number;
  text: string;
  markerCount: number;
}

export interface SkillLink {
  id: string;
  pillId: string;
  roleId: string;
  /** SVG path data. */
  d: string;
  /** The corners of the path (the tests check them against the nodes and the pills). */
  points: Array<[number, number]>;
}

export interface SkillsLayout {
  pills: PlacedPill[];
  links: SkillLink[];
  /** Where the band starts; null when the band is empty. */
  bandTop: number | null;
  busY: number;
  /** The chart's height with the band (the node layout's own when nothing is drawn under it). */
  height: number;
  bandRows: number;
  /** Skills folded into the "+N more skills" pill. */
  folded: number;
  /** The chief of staff's own block, null when there is none. */
  cosBlock: { x: number; y: number; w: number; h: number } | null;
}

const f = (n: number): string => String(Math.round(n * 100) / 100);

/** A path through the given corners. */
export function pathOf(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${f(x)} ${f(y)}`).join('');
}

/** Pills as rows, left to right, wrapping when the next one does not fit: the rows as index lists and each row's width. */
export function flowRows(widths: readonly number[], maxW: number, gap = PILL_GAP): Array<{ at: number[]; width: number }> {
  const rows: Array<{ at: number[]; width: number }> = [];
  widths.forEach((w, i) => {
    const row = rows[rows.length - 1];
    if (row && row.width + gap + w <= maxW) {
      row.at.push(i);
      row.width += gap + w;
    } else rows.push({ at: [i], width: w });
  });
  return rows;
}

/** How wide the chief of staff's own block is for these pill widths (0 for none): the widest row of the wrapped block. */
export function cosBlockWidth(widths: readonly number[]): number {
  if (widths.length === 0) return 0;
  return Math.max(...flowRows(widths.map((w) => Math.min(w, COS_BLOCK_MAX_W)), COS_BLOCK_MAX_W).map((r) => r.width));
}

/**
 * Splits the skills the way the chart draws them: the chief of staff's own ones (first 4 and a "+N" when there are more than 5),
 * each department's own ones (the same rule) and the shared ones. Pure and shared by the layout and the component's width request.
 */
export function splitSkills(skills: readonly SkillPillInput[], departments: readonly string[]): { cosOwn: SkillPillInput[]; cosMore: number; band: SkillPillInput[]; plus: Array<{ roleId: string; count: number }> } {
  const known = new Set(['cos', ...departments]);
  const cosOwn: SkillPillInput[] = [];
  const band: SkillPillInput[] = [];
  const ownBy = new Map<string, SkillPillInput[]>();
  for (const s of skills) {
    const roles = s.roles.filter((r) => known.has(r));
    if (roles.length === 1 && roles[0] === 'cos') cosOwn.push(s);
    else if (roles.length === 1) ownBy.set(roles[0], [...(ownBy.get(roles[0]) ?? []), s]);
    else band.push(s);
  }
  const plus: Array<{ roleId: string; count: number }> = [];
  const keep = (list: SkillPillInput[], roleId: string): SkillPillInput[] => {
    if (list.length <= MAX_OWN_SKILLS) return list;
    plus.push({ roleId, count: list.length - OWN_SHOWN });
    return list.slice(0, OWN_SHOWN);
  };
  const cosShown = keep(cosOwn, 'cos');
  const cosMore = cosOwn.length - cosShown.length;
  // Keep the chart's department order for the own skills of each department.
  for (const d of departments) band.push(...keep(ownBy.get(d) ?? [], d));
  return { cosOwn: cosShown, cosMore, band, plus };
}

/** The width the chief of staff's own skills block needs (to make room for it right of the node): 0 when there is none. */
export function cosBlockWidthFor(skills: readonly SkillPillInput[], departments: readonly string[]): number {
  const split = splitSkills(skills, departments);
  const widths = split.cosOwn.map((s) => pillWidth(s.text, s.markerCount, false));
  if (split.cosMore > 0) widths.push(pillWidth(`+${split.cosMore}`, 0, false));
  return cosBlockWidth(widths);
}

interface Draft {
  id: string;
  kind: PillKind;
  roles: string[];
  w: number;
  badge: boolean;
  count: number;
  text: string;
  markerCount: number;
  /** The x the pill would like to sit at (centre), Infinity for the "more" pill. */
  want: number;
  used: number;
  order: number;
}

/** Merged `[from, to]` intervals. */
function merge(list: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The x nearest to `want` that no interval of `blocked` covers, within `[lo, hi]`. */
function freeX(blocked: Array<[number, number]>, want: number, lo: number, hi: number): number {
  const merged = merge(blocked);
  let best = Infinity;
  let cursor = lo;
  const consider = (a: number, b: number): void => {
    if (b < a) return;
    const x = Math.min(b, Math.max(a, want));
    if (Math.abs(x - want) < Math.abs(best - want)) best = x;
  };
  for (const [a, b] of merged) {
    consider(cursor, a - 0.5);
    cursor = Math.max(cursor, b + 0.5);
  }
  consider(cursor, hi);
  return best === Infinity ? hi : best;
}

export interface SkillsLayoutInput {
  layout: ChartLayout;
  /** Department ids in node order (the order of `layout.cells`). */
  departments: readonly string[];
  /** Whether the department's node has a chip row under it (its link then enters from the side). */
  hasChips: readonly boolean[];
  skills: readonly SkillPillInput[];
}

/** Places the pills and routes the links (spec 11.2, 11.3). */
export function layoutSkills(input: SkillsLayoutInput): SkillsLayout {
  const { layout, departments } = input;
  const W = layout.width;
  const centreOf = (roleId: string): number => {
    const i = departments.indexOf(roleId);
    const cell = layout.cells[i];
    return cell ? cell.x + NODE_W / 2 : layout.spineX;
  };
  const split = splitSkills(input.skills, departments);

  // ---- the chief of staff's own block (right of its node) ----
  const blockX = layout.cosSkillsX;
  const blockMax = Math.min(COS_BLOCK_MAX_W, W - blockX);
  const blockFits = split.cosOwn.length + split.cosMore > 0 && blockMax >= PILL_MIN_W * 2;
  const cosPills: PlacedPill[] = [];
  const links: SkillLink[] = [];
  let cosBlock: SkillsLayout['cosBlock'] = null;
  const draftOf = (s: SkillPillInput, order: number): Draft => {
    const badge = s.roles.includes('cos') && s.roles.some((r) => r !== 'cos' && departments.includes(r));
    const deptRoles = s.roles.filter((r) => departments.includes(r));
    const want = deptRoles.length > 0 ? deptRoles.reduce((n, r) => n + centreOf(r), 0) / deptRoles.length : layout.spineX;
    return { id: s.id, kind: 'skill', roles: s.roles.filter((r) => r === 'cos' || departments.includes(r)), w: pillWidth(s.text, s.markerCount, badge), badge, count: 0, text: s.text, markerCount: s.markerCount, want, used: s.roles.length, order };
  };
  const plusDraft = (roleId: string, count: number, order: number): Draft => ({
    id: `plus:${roleId}`, kind: 'plus', roles: [roleId], w: pillWidth(`+${count}`, 0, false), badge: false, count, text: `+${count}`, markerCount: 0, want: centreOf(roleId), used: 1, order,
  });

  let band: Draft[] = split.band.map((s, i) => draftOf(s, i));
  split.plus.filter((p) => p.roleId !== 'cos').forEach((p, i) => band.push(plusDraft(p.roleId, p.count, split.band.length + i)));

  if (blockFits) {
    const drafts: Draft[] = split.cosOwn.map((s, i) => draftOf(s, i));
    if (split.cosMore > 0) drafts.push(plusDraft('cos', split.cosMore, drafts.length));
    const widths = drafts.map((d) => Math.min(d.w, blockMax));
    const rows = flowRows(widths, blockMax);
    const h = rows.length * PILL_H + (rows.length - 1) * COS_ROW_GAP;
    const cy = layout.cos.y + NODE_H / 2;
    const top = cy - h / 2;
    const busX = blockX - COS_SKILLS_GAP / 3;
    const startX = blockX - COS_SKILLS_GAP;
    let x = 0;
    rows.forEach((row, r) => {
      x = blockX;
      for (const i of row.at) {
        const d = drafts[i];
        const w = widths[i];
        const y = top + r * (PILL_H + COS_ROW_GAP);
        cosPills.push({ id: d.id, kind: d.kind, roles: d.roles, x, y, w, h: PILL_H, row: r, zone: 'cos', badge: false, count: d.count, text: d.text, markerCount: d.markerCount });
        const py = y + PILL_H / 2;
        const pts: Array<[number, number]> = [[startX, cy]];
        if (py !== cy || x > busX) pts.push([busX, cy]);
        if (py !== cy) pts.push([busX, py]);
        pts.push([x, py]);
        links.push({ id: `link:${d.id}:cos`, pillId: d.id, roleId: 'cos', d: pathOf(pts), points: pts });
        x += w + PILL_GAP;
      }
    });
    cosBlock = { x: blockX, y: top, w: Math.max(...rows.map((r) => r.width)), h };
  } else {
    // No room right of the chief of staff: its own skills join the band (no line, the badge says who uses them).
    split.cosOwn.forEach((s, i) => band.push(draftOf(s, split.band.length + 100 + i)));
    if (split.cosMore > 0) band.push(plusDraft('cos', split.cosMore, split.band.length + 200));
  }

  // ---- density: at most 24 pills and 3 band rows; the least used skills fold into one "+N more skills" pill ----
  const foldable = (): Draft[] => band.filter((d) => d.kind === 'skill').sort((a, b) => a.used - b.used || b.order - a.order);
  const place = (list: Draft[]): { rows: Draft[][]; xs: Map<string, { x: number; row: number }> } => {
    const sorted = [...list].sort((a, b) => a.want - b.want || a.order - b.order);
    const rows: Array<Array<{ d: Draft; x: number }>> = [[]];
    const xs = new Map<string, { x: number; row: number }>();
    for (const d of sorted) {
      let row = rows[rows.length - 1];
      let cursor = row.length > 0 ? row[row.length - 1].x + row[row.length - 1].d.w + PILL_GAP : 0;
      const wanted = Number.isFinite(d.want) ? d.want - d.w / 2 : W;
      if (cursor + d.w > W && row.length > 0) {
        row = [];
        rows.push(row);
        cursor = 0;
      }
      const x = Math.max(0, Math.min(Math.max(wanted, cursor), W - d.w));
      row.push({ d, x });
      xs.set(d.id, { x, row: rows.length - 1 });
    }
    return { rows: rows.map((r) => r.map((e) => e.d)), xs };
  };
  let folded = 0;
  const moreDraft = (): Draft => ({ id: 'more', kind: 'more', roles: [], w: pillWidth(`+${folded} more skills`, 0, false), badge: false, count: folded, text: `+${folded} more skills`, markerCount: 0, want: Infinity, used: 0, order: 1e6 });
  const fold = (): boolean => {
    const victim = foldable()[0];
    if (!victim) return false;
    band = band.filter((d) => d !== victim);
    folded++;
    return true;
  };
  const total = (): number => cosPills.length + band.length + (folded > 0 ? 1 : 0);
  // The pill count first (the "more" pill counts too, so the first fold frees no room).
  while (total() > MAX_PILLS && fold()) {
    // keep folding
  }
  let placed = place(folded > 0 ? [...band, moreDraft()] : band);
  while (placed.rows.length > MAX_BAND_ROWS && fold()) placed = place([...band, moreDraft()]);

  // ---- the band's rows and positions ----
  const bandPills: PlacedPill[] = [];
  const baseY = layout.height;
  const bandTop = baseY + BAND_GAP;
  const busY = bandTop - BUS_ABOVE_BAND;
  const all = placed.rows.flat();
  const pos = placed.xs;
  for (const d of all) {
    const p = pos.get(d.id);
    if (!p) continue;
    bandPills.push({ id: d.id, kind: d.kind, roles: d.roles, x: p.x, y: bandTop + p.row * (PILL_H + BAND_ROW_GAP), w: d.w, h: PILL_H, row: p.row, zone: 'band', badge: d.badge, count: d.count, text: d.text, markerCount: d.markerCount });
  }
  const bandRows = all.length === 0 ? 0 : placed.rows.length;

  // ---- links from the band to the departments ----
  const lastRow = layout.rows.length - 1;
  for (const p of bandPills) {
    if (p.kind === 'more') continue;
    // Which pills sit above this one: their intervals block the vertical run.
    const above: Array<[number, number]> = bandPills.filter((q) => q.row < p.row).map((q) => [q.x - LANE_CLEAR, q.x + q.w + LANE_CLEAR]);
    const centre = p.x + p.w / 2;
    const laneX = p.row === 0 ? centre : freeX(above, centre, -GAP / 2, W + GAP);
    for (const roleId of p.roles) {
      const i = departments.indexOf(roleId);
      const cell = layout.cells[i];
      if (!cell) continue;
      const pts: Array<[number, number]> = [[centre, p.y]];
      if (laneX !== centre) {
        // A pill of a lower row climbs through a gap of the rows above it.
        pts.push([centre, p.y - BAND_ROW_GAP / 2], [laneX, p.y - BAND_ROW_GAP / 2]);
      }
      pts.push([laneX, busY]);
      const cx = cell.x + NODE_W / 2;
      const bottomEntry = cell.row === lastRow && !input.hasChips[i];
      if (bottomEntry) {
        pts.push([cx, busY]);
        pts.push([cx, cell.y + NODE_H]);
      } else {
        // Through the gutter right of the node, then into its right edge: nothing under the node is crossed.
        const gx = cell.x + NODE_W + GUTTER_X;
        const gy = cell.y + NODE_H / 2;
        pts.push([gx, busY]);
        pts.push([gx, gy]);
        pts.push([cell.x + NODE_W, gy]);
      }
      links.push({ id: `link:${p.id}:${roleId}`, pillId: p.id, roleId, d: pathOf(dedupe(pts)), points: dedupe(pts) });
    }
  }
  const bottom = bandPills.length > 0 ? Math.max(...bandPills.map((p) => p.y + p.h)) : layout.height;
  return { pills: [...cosPills, ...bandPills], links, bandTop: bandPills.length > 0 ? bandTop : null, busY, height: Math.max(layout.height, bottom), bandRows, folded, cosBlock };
}

/** Drops repeated corners (a run that does not turn). */
function dedupe(points: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}

/** The segments of a link as rectangles (zero thickness), for the crossing checks of the tests. */
export function segmentsOf(points: ReadonlyArray<readonly [number, number]>): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const out: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 1; i < points.length; i++) out.push({ x1: points[i - 1][0], y1: points[i - 1][1], x2: points[i][0], y2: points[i][1] });
  return out;
}

/** Does an orthogonal segment pass through the inside of a rectangle (touching the edge does not count)? */
export function segmentCrosses(s: { x1: number; y1: number; x2: number; y2: number }, r: { x: number; y: number; w: number; h: number }): boolean {
  const x1 = Math.min(s.x1, s.x2);
  const x2 = Math.max(s.x1, s.x2);
  const y1 = Math.min(s.y1, s.y2);
  const y2 = Math.max(s.y1, s.y2);
  return x2 > r.x && x1 < r.x + r.w && y2 > r.y && y1 < r.y + r.h;
}

/**
 * Where an arrow key moves between the pills (spec 11.5): left and right in reading order (the chief of staff's block first,
 * then the band), up and down between rows to the pill nearest in x, Home and End to the ends. `null`: not a key of the group.
 */
export function nextPill(key: string, current: string, pills: ReadonlyArray<Pick<PlacedPill, 'id' | 'x' | 'y' | 'w' | 'zone'>>): string | null {
  if (pills.length === 0) return null;
  const order = [...pills].sort((a, b) => (a.zone === b.zone ? 0 : a.zone === 'cos' ? -1 : 1) || a.y - b.y || a.x - b.x);
  const i = Math.max(0, order.findIndex((p) => p.id === current));
  switch (key) {
    case 'ArrowRight':
      return order[Math.min(order.length - 1, i + 1)].id;
    case 'ArrowLeft':
      return order[Math.max(0, i - 1)].id;
    case 'Home':
      return order[0].id;
    case 'End':
      return order[order.length - 1].id;
    case 'ArrowDown':
    case 'ArrowUp': {
      const me = order[i];
      const ys = [...new Set(order.map((p) => p.y))].sort((a, b) => a - b);
      const at = ys.indexOf(me.y) + (key === 'ArrowDown' ? 1 : -1);
      if (at < 0 || at >= ys.length) return me.id;
      const centre = me.x + me.w / 2;
      const row = order.filter((p) => p.y === ys[at]);
      return row.reduce((best, p) => (Math.abs(p.x + p.w / 2 - centre) < Math.abs(best.x + best.w / 2 - centre) ? p : best)).id;
    }
    default:
      return null;
  }
}
