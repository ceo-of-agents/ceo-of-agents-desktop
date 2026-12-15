import { describe, expect, it } from 'vitest';
import { LABEL_H, NODE_H, NODE_W, layoutChart, type ChartLayout } from '../../src/renderer/org-chart-layout';
import {
  BAND_GAP,
  BAND_ROW_GAP,
  MAX_BAND_ROWS,
  MAX_PILLS,
  BADGE_SIZE,
  BADGE_W,
  PILL_GAP,
  PILL_H,
  PILL_MAX_W,
  cosBlockWidthFor,
  layoutSkills,
  nextPill,
  pillWidth,
  segmentCrosses,
  segmentsOf,
  splitSkills,
  type PlacedPill,
  type SkillPillInput,
  type SkillsLayout,
} from '../../src/renderer/org-chart-skills-layout';

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `d${i}`);
const skill = (id: string, roles: string[], markers = 0): SkillPillInput => ({ id, text: id, roles, markerCount: markers });

interface Scene {
  layout: ChartLayout;
  departments: string[];
  chips: boolean[];
  out: SkillsLayout;
}

/** A chart of `n` departments (labels reserved, chips on those listed) with these skills. */
function scene(n: number, skills: SkillPillInput[], opts: { width?: number; chips?: number[]; cosWidth?: number } = {}): Scene {
  const departments = ids(n);
  const chips = departments.map((_, i) => (opts.chips ?? []).includes(i));
  const cosSkillsWidth = opts.cosWidth ?? cosBlockWidthFor(skills, departments);
  const layout = layoutChart({ width: opts.width ?? 858, departments: n, labelHeight: LABEL_H, chipHeights: chips.map((c) => (c ? 18 : 0)), cosSkillsWidth });
  return { layout, departments, chips, out: layoutSkills({ layout, departments, hasChips: chips, skills }) };
}

const rect = (p: PlacedPill) => ({ x: p.x, y: p.y, w: p.w, h: p.h });
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Everything a link must stay out of: the nodes, the chip rows and every pill but its own. */
function obstacles(s: Scene, ownPill: string): Array<{ x: number; y: number; w: number; h: number }> {
  const out = [
    { x: s.layout.ceo.x, y: s.layout.ceo.y, w: NODE_W, h: NODE_H },
    { x: s.layout.cos.x, y: s.layout.cos.y, w: NODE_W, h: NODE_H },
    ...s.layout.cells.map((c) => ({ x: c.x, y: c.y, w: NODE_W, h: NODE_H })),
    ...s.layout.cells.filter((_c, i) => s.chips[i]).map((c) => ({ x: c.chipX, y: c.chipY, w: c.chipMaxWidth, h: 18 })),
  ];
  for (const p of s.out.pills) if (p.id !== ownPill) out.push(rect(p));
  return out;
}

describe('the label room in the node layout', () => {
  it('reserves 20 px under every node row and under the chief of staff, and moves the chips down by it', () => {
    const plain = layoutChart({ width: 858, departments: 4, chipHeights: [18, 0, 0, 0] });
    const room = layoutChart({ width: 858, departments: 4, chipHeights: [18, 0, 0, 0], labelHeight: LABEL_H });
    expect(room.cells[0].y - plain.cells[0].y).toBe(LABEL_H);
    expect(room.height - plain.height).toBe(LABEL_H * 2);
    expect(room.cells[0].chipY - room.cells[0].y).toBe(NODE_H + LABEL_H + 8);
  });
  it('adds one room per row in the grid', () => {
    const plain = layoutChart({ width: 858, departments: 7 });
    const room = layoutChart({ width: 858, departments: 7, labelHeight: LABEL_H });
    expect(room.height - plain.height).toBe(LABEL_H * 3);
  });
  it('without labels the layout is the one it always was', () => {
    expect(layoutChart({ width: 858, departments: 4 }).labelHeight).toBe(0);
  });
  it('the chief of staff skills block pushes the spine left until it fits', () => {
    const none = layoutChart({ width: 858, departments: 2 });
    const some = layoutChart({ width: 858, departments: 2, cosSkillsWidth: 360 });
    expect(some.spineX).toBeLessThan(none.spineX);
    expect(some.cosSkillsX + 360).toBeLessThanOrEqual(858);
  });
});

describe('pill width', () => {
  it('grows with the text and the markers, up to 168 px, never below 40', () => {
    expect(pillWidth('a', 0, false)).toBe(40);
    expect(pillWidth('brand-review', 0, false)).toBeLessThan(pillWidth('brand-review', 2, false));
    expect(pillWidth('a'.repeat(80), 0, false)).toBe(PILL_MAX_W);
  });

  it('a badged pill is wider by the 16 px badge and its 4 px gap, so the label keeps its room', () => {
    expect(BADGE_SIZE).toBe(16);
    expect(BADGE_W).toBe(BADGE_SIZE + 4);
    expect(pillWidth('release-notes', 0, true) - pillWidth('release-notes', 0, false)).toBe(BADGE_W);
  });
});

describe('the band under the lowest row', () => {
  it('draws each skill once, 32 px under the node layout, centred under the average x of its departments', () => {
    const s = scene(4, [skill('org/shared', ['d0', 'd2']), skill('org/solo', ['d3'])]);
    expect(s.out.pills.filter((p) => p.id === 'org/shared')).toHaveLength(1);
    const shared = s.out.pills.find((p) => p.id === 'org/shared')!;
    const want = (s.layout.cells[0].x + s.layout.cells[2].x + NODE_W) / 2;
    expect(shared.x + shared.w / 2).toBeCloseTo(want, 0);
    expect(shared.y).toBe(s.layout.height + BAND_GAP);
    expect(shared.h).toBe(PILL_H);
    expect(s.out.bandTop).toBe(s.layout.height + BAND_GAP);
    expect(s.out.height).toBe(shared.y + PILL_H);
  });

  it('pushes pills apart left to right with 8 px gaps and never overlaps or leaves the chart', () => {
    const skills = Array.from({ length: 10 }, (_, i) => skill(`org/skill-number-${i}`, ['d0', 'd1']));
    const s = scene(4, skills);
    const band = s.out.pills.filter((p) => p.zone === 'band' && p.row === 0).sort((a, b) => a.x - b.x);
    for (let i = 1; i < band.length; i++) expect(band[i].x - (band[i - 1].x + band[i - 1].w)).toBeGreaterThanOrEqual(PILL_GAP);
    for (const p of s.out.pills) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(s.layout.width);
    }
    for (let i = 0; i < s.out.pills.length; i++) for (let j = i + 1; j < s.out.pills.length; j++) expect(overlap(rect(s.out.pills[i]), rect(s.out.pills[j]))).toBe(false);
  });

  it('wraps to more rows, 12 px apart, when the band is wider than the chart', () => {
    const skills = Array.from({ length: 12 }, (_, i) => skill(`org/a-long-skill-name-${i}`, [`d${i % 4}`, `d${(i + 1) % 4}`]));
    const s = scene(4, skills);
    expect(s.out.bandRows).toBeGreaterThan(1);
    expect(s.out.bandRows).toBeLessThanOrEqual(MAX_BAND_ROWS);
    const rows = [...new Set(s.out.pills.filter((p) => p.zone === 'band').map((p) => p.y))].sort((a, b) => a - b);
    for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1]).toBe(PILL_H + BAND_ROW_GAP);
    for (const p of s.out.pills) expect(p.x + p.w).toBeLessThanOrEqual(s.layout.width);
  });
});

describe('density limits', () => {
  it('at most 24 pills and 3 rows: the least used skills fold into one "+N more skills" pill', () => {
    const skills = Array.from({ length: 60 }, (_, i) => skill(`org/s${i}`, i < 10 ? ['d0', 'd1', 'd2'] : ['d0', 'd1']));
    const s = scene(4, skills);
    expect(s.out.pills.length).toBe(MAX_PILLS);
    expect(s.out.bandRows).toBeLessThanOrEqual(MAX_BAND_ROWS);
    const more = s.out.pills.filter((p) => p.kind === 'more');
    expect(more).toHaveLength(1);
    expect(more[0].count).toBe(s.out.folded);
    expect(s.out.folded + s.out.pills.filter((p) => p.kind === 'skill').length).toBe(60);
    // the most used ones stay
    for (let i = 0; i < 10; i++) expect(s.out.pills.some((p) => p.id === `org/s${i}`)).toBe(true);
    // the "more" pill has no links
    expect(s.out.links.some((l) => l.pillId === 'more')).toBe(false);
  });

  it('the rows limit folds even when there are fewer than 24 pills', () => {
    const skills = Array.from({ length: 22 }, (_, i) => skill(`org/very-long-skill-name-here-${i}`, ['d0', 'd1', 'd2', 'd3'], 3));
    const s = scene(4, skills, { width: 640 });
    expect(s.out.bandRows).toBeLessThanOrEqual(MAX_BAND_ROWS);
    expect(s.out.pills.length).toBeLessThanOrEqual(MAX_PILLS);
  });

  it('a department with more than 5 skills of its own shows 4 and a "+N" pill linked to it', () => {
    const own = Array.from({ length: 7 }, (_, i) => skill(`org/own-${i}`, ['d1']));
    const s = scene(3, own);
    expect(s.out.pills.filter((p) => p.kind === 'skill')).toHaveLength(4);
    const plus = s.out.pills.find((p) => p.kind === 'plus')!;
    expect(plus.count).toBe(3);
    expect(plus.roles).toEqual(['d1']);
    expect(s.out.links.some((l) => l.pillId === plus.id && l.roleId === 'd1')).toBe(true);
  });

  it('exactly 5 skills of its own are all shown', () => {
    const own = Array.from({ length: 5 }, (_, i) => skill(`org/own-${i}`, ['d1']));
    const s = scene(3, own);
    expect(s.out.pills.filter((p) => p.kind === 'skill')).toHaveLength(5);
    expect(s.out.pills.some((p) => p.kind === 'plus')).toBe(false);
  });

  it('a skill used by more than 6 roles keeps one line per role', () => {
    const s = scene(8, [skill('org/everywhere', ids(8))], { width: 1300 });
    expect(s.out.links.filter((l) => l.pillId === 'org/everywhere')).toHaveLength(8);
  });
});

describe('the chief of staff', () => {
  it('skills only it uses sit in a short block right of its node (past its chips), linked by a dashed line', () => {
    const s = scene(3, [skill('org/notes', ['cos']), skill('org/triage', ['cos'])]);
    expect(s.out.cosBlock).not.toBeNull();
    const cosPills = s.out.pills.filter((p) => p.zone === 'cos');
    expect(cosPills).toHaveLength(2);
    for (const p of cosPills) {
      expect(p.x).toBeGreaterThanOrEqual(s.layout.cosSkillsX);
      expect(p.x + p.w).toBeLessThanOrEqual(s.layout.width);
      expect(s.out.links.some((l) => l.pillId === p.id && l.roleId === 'cos')).toBe(true);
    }
    // not in the band
    expect(s.out.bandTop).toBeNull();
    expect(s.out.height).toBe(s.layout.height);
  });

  it('a skill shared with departments is in the band with the badge and no long line to the chief of staff', () => {
    const s = scene(3, [skill('org/both', ['cos', 'd0', 'd1'])]);
    const p = s.out.pills.find((x) => x.id === 'org/both')!;
    expect(p.zone).toBe('band');
    expect(p.badge).toBe(true);
    expect(s.out.links.filter((l) => l.pillId === 'org/both').map((l) => l.roleId).sort()).toEqual(['d0', 'd1']);
  });

  it('more than 5 of its own: 4 and a "+N" pill for the chief of staff', () => {
    const own = Array.from({ length: 8 }, (_, i) => skill(`org/c-${i}`, ['cos']));
    const s = scene(3, own);
    expect(s.out.pills.filter((p) => p.zone === 'cos' && p.kind === 'skill')).toHaveLength(4);
    const plus = s.out.pills.find((p) => p.zone === 'cos' && p.kind === 'plus')!;
    expect(plus.count).toBe(4);
    expect(plus.roles).toEqual(['cos']);
  });

  it('with no room beside the node, its own skills join the band without a line', () => {
    const s = scene(1, [skill('org/notes', ['cos'])], { width: 300, cosWidth: 0 });
    const p = s.out.pills.find((x) => x.id === 'org/notes')!;
    expect(p.zone).toBe('band');
    expect(s.out.links.filter((l) => l.pillId === 'org/notes')).toHaveLength(0);
  });

  it('splitSkills keeps the rules in one place', () => {
    const r = splitSkills([skill('a', ['cos']), skill('b', ['d0']), skill('c', ['d0', 'd1']), skill('x', ['ghost'])], ['d0', 'd1']);
    expect(r.cosOwn.map((s) => s.id)).toEqual(['a']);
    expect(r.band.map((s) => s.id).sort()).toEqual(['b', 'c', 'x']);
  });
});

describe('links never cross a node, a chip row or another pill', () => {
  const cases: Array<[string, () => Scene]> = [
    ['a tree of 4, no chips', () => scene(4, [skill('s1', ['d0', 'd3']), skill('s2', ['d1']), skill('s3', ['d0', 'd1', 'd2', 'd3']), skill('s4', ['d2', 'd3'])])],
    ['a tree of 4 with chips on two', () => scene(4, [skill('s1', ['d0', 'd3']), skill('s2', ['d1']), skill('s3', ['d0', 'd1', 'd2', 'd3'])], { chips: [0, 2] })],
    ['a grid of 7 (rows of 4 and 3) with chips', () => scene(7, [skill('s1', ['d0', 'd5']), skill('s2', ['d1', 'd6']), skill('s3', ids(7)), skill('s4', ['d4'])], { chips: [0, 1, 5] })],
    ['a grid of 9 at 640 px', () => scene(9, Array.from({ length: 14 }, (_, i) => skill(`org/skill-${i}`, [`d${i % 9}`, `d${(i * 4) % 9}`])), { width: 640, chips: [3] })],
    ['wrapped band rows', () => scene(4, Array.from({ length: 16 }, (_, i) => skill(`org/a-long-skill-name-${i}`, [`d${i % 4}`, `d${(i + 2) % 4}`])), { chips: [1] })],
  ];
  for (const [name, make] of cases) {
    it(name, () => {
      const s = make();
      expect(s.out.links.length).toBeGreaterThan(0);
      for (const l of s.out.links) {
        for (const seg of segmentsOf(l.points)) {
          for (const o of obstacles(s, l.pillId)) expect(segmentCrosses(seg, o), `${l.id} crosses ${JSON.stringify(o)}`).toBe(false);
        }
        // every segment is horizontal or vertical
        for (const seg of segmentsOf(l.points)) expect(seg.x1 === seg.x2 || seg.y1 === seg.y2).toBe(true);
      }
    });
  }

  it('a link ends at the node bottom centre when nothing hangs under the node, and at its right edge otherwise', () => {
    const s = scene(4, [skill('s1', ['d0', 'd1'])], { chips: [0] });
    const end = (role: string) => s.out.links.find((l) => l.roleId === role)!.points.at(-1)!;
    const c1 = s.layout.cells[1];
    expect(end('d1')).toEqual([c1.x + NODE_W / 2, c1.y + NODE_H]);
    const c0 = s.layout.cells[0];
    expect(end('d0')).toEqual([c0.x + NODE_W, c0.y + NODE_H / 2]);
  });

  it('links of the upper rows of a grid run through the gutter, not through the nodes below', () => {
    const s = scene(7, [skill('s1', ['d0'])]);
    const link = s.out.links.find((l) => l.roleId === 'd0')!;
    const c = s.layout.cells[0];
    expect(link.points.at(-1)).toEqual([c.x + NODE_W, c.y + NODE_H / 2]);
    expect(link.points.some(([x]) => x === c.x + NODE_W + 8)).toBe(true);
  });

  it('every link starts at the top of its pill and goes up to the shared bus', () => {
    const s = scene(4, [skill('s1', ['d0', 'd3'])]);
    for (const l of s.out.links) {
      const pill = s.out.pills.find((p) => p.id === l.pillId)!;
      expect(l.points[0][1]).toBe(pill.y);
      expect(l.points.some(([, y]) => y === s.out.busY)).toBe(true);
    }
    expect(s.out.busY).toBe(s.out.bandTop! - 16);
  });
});

describe('keyboard order between pills', () => {
  const pills = [
    { id: 'c1', x: 400, y: 100, w: 80, zone: 'cos' as const },
    { id: 'a', x: 0, y: 300, w: 80, zone: 'band' as const },
    { id: 'b', x: 100, y: 300, w: 80, zone: 'band' as const },
    { id: 'c', x: 200, y: 300, w: 80, zone: 'band' as const },
    { id: 'd', x: 120, y: 336, w: 80, zone: 'band' as const },
  ];
  it('left and right follow reading order, the chief of staff block first', () => {
    expect(nextPill('ArrowRight', 'c1', pills)).toBe('a');
    expect(nextPill('ArrowRight', 'a', pills)).toBe('b');
    expect(nextPill('ArrowLeft', 'a', pills)).toBe('c1');
    expect(nextPill('ArrowLeft', 'c1', pills)).toBe('c1');
    expect(nextPill('ArrowRight', 'd', pills)).toBe('d');
  });
  it('up and down go to the nearest pill of the next row; Home and End to the ends', () => {
    expect(nextPill('ArrowDown', 'b', pills)).toBe('d');
    expect(nextPill('ArrowUp', 'd', pills)).toBe('b');
    expect(nextPill('ArrowUp', 'a', pills)).toBe('c1');
    expect(nextPill('Home', 'c', pills)).toBe('c1');
    expect(nextPill('End', 'a', pills)).toBe('d');
  });
  it('other keys are not the group\'s', () => {
    expect(nextPill('Enter', 'a', pills)).toBeNull();
    expect(nextPill('ArrowRight', 'a', [])).toBeNull();
  });
});
