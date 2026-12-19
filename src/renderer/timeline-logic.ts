// Pure helpers of the chat timeline column and panel: the docked/overlay rule, the reference widths, the open chain of a topic,
// the default open rows. No React, no window: tested in test/renderer/timeline-logic.test.ts.
import type { TimelineNode } from '../shared/timeline';

/** Widths in px: the app rail, the side panel, the closed column, the open panel and the narrowest chat that may stay beside the docked panel and the column. */
export const APP_RAIL_W = 72;
export const SIDE_PANEL_W = 300;
export const TIMELINE_RAIL_W = 72;
export const TIMELINE_PANEL_W = 360;
export const CHAT_MIN_W = 560;

export type TimelineMode = 'docked' | 'overlay';

/** Docked when the chat keeps at least `CHAT_MIN_W` beside the open panel; else the panel floats over the chat. */
export function timelineMode(windowWidth: number, rightPanelOpen: boolean): TimelineMode {
  const available = windowWidth - APP_RAIL_W - (rightPanelOpen ? SIDE_PANEL_W : 0);
  return available - TIMELINE_RAIL_W - TIMELINE_PANEL_W >= CHAT_MIN_W ? 'docked' : 'overlay';
}

/** The width of the chat column. The column always takes its width and stays beside the panel; a docked open panel takes its own width on top. */
export function chatWidth(windowWidth: number, rightPanelOpen: boolean, panelOpen: boolean, mode: TimelineMode): number {
  const beside = windowWidth - APP_RAIL_W - (rightPanelOpen ? SIDE_PANEL_W : 0) - TIMELINE_RAIL_W;
  return beside - (panelOpen && mode === 'docked' ? TIMELINE_PANEL_W : 0);
}

/** What a press on the column means. Only a date button acts: the empty part of the column does nothing (the toggle has its own handler). */
export type RailPress = { kind: 'none' } | { kind: 'open'; periodId: string } | { kind: 'goto'; periodId: string };

/** A press on the column: `periodId` is the date button pressed, or undefined for a press on the empty column. A date opens the closed panel at that period, and takes the open panel to it. */
export function railPress(periodId: string | undefined, panelOpen: boolean): RailPress {
  if (!periodId) return { kind: 'none' };
  return panelOpen ? { kind: 'goto', periodId } : { kind: 'open', periodId };
}

/** `inert` for a React 18 element (its types do not know the attribute): spread the result on the element. */
export function inertProps(on: boolean): Record<string, string> {
  return on ? { inert: '' } : {};
}

/** The rows that hold a topic: node ids from the top level down, and whether the topic waits behind its week's "and N more" row. Empty when the topic is not in the tree. */
export function chainFor(nodes: readonly TimelineNode[], topicId: string | null): { ids: string[]; hidden: boolean } {
  if (!topicId) return { ids: [], hidden: false };
  for (const n of nodes) {
    const c = n.children;
    if (c.type === 'topics') {
      if (c.topics.some((t) => t.id === topicId)) return { ids: [n.id], hidden: false };
      if (c.hiddenTopics.some((t) => t.id === topicId)) return { ids: [n.id], hidden: true };
    } else {
      const inner = chainFor(c.nodes, topicId);
      if (inner.ids.length > 0) return { ids: [n.id, ...inner.ids], hidden: inner.hidden };
    }
  }
  return { ids: [], hidden: false };
}

/** The row opened together with a node: a month shown as weeks opens its newest week. */
export function autoOpenChild(node: TimelineNode): string | null {
  return node.kind === 'month' && node.children.type === 'periods' && node.children.nodes.length > 0 ? node.children.nodes[0].id : null;
}

/** The rows open before the reader touches anything: the top row with the newest topic, and its newest week when it is a month of weeks. */
export function defaultOpenIds(nodes: readonly TimelineNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (!n.openByDefault) continue;
    out.push(n.id);
    const child = autoOpenChild(n);
    if (child) out.push(child);
  }
  return out;
}

/** What the reader opened in the timeline of one org, kept for the app session (not saved). */
export interface TimelineOpenState {
  open: Set<string>;
  /** Weeks whose "and N more topics" row was clicked. */
  more: Set<string>;
  seeded: boolean;
}

const states = new Map<string, TimelineOpenState>();

export function openStateOf(orgId: string): TimelineOpenState {
  let s = states.get(orgId);
  if (!s) {
    s = { open: new Set(), more: new Set(), seeded: false };
    states.set(orgId, s);
  }
  return s;
}

/** Test helper: forget what was opened. */
export function resetOpenStates(): void {
  states.clear();
}

// ---------- the topic in view, and where a jump lands ----------

/** The height of the sticky topic line (the `--size-topicline` token), and the space left between it and a message a jump brought in. */
export const STICKY_TOPIC_H = 36;
export const JUMP_GAP = 24;
/** The reading line sits this far under the top of the scroll box: the line, the gap and one pixel. */
export const READING_OFFSET = STICKY_TOPIC_H + JUMP_GAP + 1;
/** A jump over more than this distance first moves instantly to a point `JUMP_NEAR_PX` from the target, then glides the rest. */
export const JUMP_LONG_PX = 1500;
export const JUMP_NEAR_PX = 700;

/** One rendered message row: its id and its bottom edge in scroll-content coordinates. */
export interface RowEdge {
  id: string;
  bottom: number;
}

/**
 * The topic the reader is looking at: the owner of the first message (rows are in document order) whose bottom edge is below the reading line.
 * A message with no owner takes the nearest earlier owned one, or the nearest later one when none comes before it. When every row ends above
 * the line (the end of the chat), the last row counts. Null when there are no rows or no owner at all.
 */
export function topicInView(rows: readonly RowEdge[], readingLine: number, ownerOf: (id: string) => string | undefined): string | null {
  if (rows.length === 0) return null;
  let at = rows.findIndex((r) => r.bottom > readingLine);
  if (at < 0) at = rows.length - 1;
  for (let i = at; i >= 0; i--) {
    const o = ownerOf(rows[i].id);
    if (o) return o;
  }
  for (let i = at + 1; i < rows.length; i++) {
    const o = ownerOf(rows[i].id);
    if (o) return o;
  }
  return null;
}

/** The scrollTop that puts a message whose top is at `targetOffset` (in scroll-content coordinates) 24 px under the sticky line, or 24 px under the top when there is no line. Never negative. */
export function jumpTop(targetOffset: number, lineShown: boolean): number {
  return Math.max(0, Math.round(targetOffset - (lineShown ? STICKY_TOPIC_H : 0) - JUMP_GAP));
}

export interface JumpPlan {
  /** An instant move made first (a long jump), or null. */
  first: number | null;
  /** Where the scroll ends. */
  top: number;
  behavior: 'auto' | 'smooth';
}

/** How to scroll from `current` to a message: smooth, preceded by an instant move to 700 px from the target when the distance is over 1500 px; one instant move under reduced motion. */
export function planJump(o: { current: number; targetOffset: number; lineShown: boolean; reducedMotion: boolean }): JumpPlan {
  const top = jumpTop(o.targetOffset, o.lineShown);
  if (o.reducedMotion) return { first: null, top, behavior: 'auto' };
  if (Math.abs(top - o.current) > JUMP_LONG_PX) return { first: Math.max(0, top + (o.current > top ? JUMP_NEAR_PX : -JUMP_NEAR_PX)), top, behavior: 'smooth' };
  return { first: null, top, behavior: 'smooth' };
}
