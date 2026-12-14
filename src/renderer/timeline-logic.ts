// Pure helpers of the chat timeline column and panel: the docked/overlay rule, the reference widths, the open chain of a topic,
// the default open rows. No React, no window: tested in test/renderer/timeline-logic.test.ts.
import type { TimelineNode } from '../shared/timeline';

/** Widths in px: the app rail, the side panel, the closed column, the open panel and the narrowest chat that may stay beside the docked panel. */
export const APP_RAIL_W = 72;
export const SIDE_PANEL_W = 300;
export const TIMELINE_RAIL_W = 56;
export const TIMELINE_PANEL_W = 360;
export const CHAT_MIN_W = 560;

export type TimelineMode = 'docked' | 'overlay';

/** Docked when the chat keeps at least `CHAT_MIN_W` beside the open panel; else the panel floats over the chat. */
export function timelineMode(windowWidth: number, rightPanelOpen: boolean): TimelineMode {
  const available = windowWidth - APP_RAIL_W - (rightPanelOpen ? SIDE_PANEL_W : 0);
  return available - TIMELINE_PANEL_W >= CHAT_MIN_W ? 'docked' : 'overlay';
}

/** The width of the chat column. The closed column always takes its 56 px; only a docked open panel takes more. */
export function chatWidth(windowWidth: number, rightPanelOpen: boolean, panelOpen: boolean, mode: TimelineMode): number {
  const beside = windowWidth - APP_RAIL_W - (rightPanelOpen ? SIDE_PANEL_W : 0) - TIMELINE_RAIL_W;
  return beside - (panelOpen && mode === 'docked' ? TIMELINE_PANEL_W - TIMELINE_RAIL_W : 0);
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
